// index.jsno
const express = require('express');
const bodyParser = require('body-parser');
const Ajv = require('ajv').default;
const crypto = require('crypto');
const fs = require('fs');
const { OAuth2Client } = require('google-auth-library');
const admin = require('firebase-admin');

const app = express();
app.use(bodyParser.json());

// ---------- CONFIG - edit or set as env vars ----------
const PORT = process.env.PORT || 8081;
const SCHEMA_PATH = process.env.SCHEMA_PATH || './schema.json';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '709757581283-lstcre39hdgqs6faf1d05sns05e41ah2.apps.googleusercontent.com';
const ACCEPT_ARBITRARY_JSON = process.env.ACCEPT_ARBITRARY_JSON === 'true';
// -----------------------------------------------------

// Initialize Firestore admin SDK
try {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault()
    });
  } else {
    admin.initializeApp(); // Cloud Run/ADC will work if service account is attached
  }
} catch (e) {
  console.error('Firebase admin init error (continuing):', e.message || e);
}
const db = admin.firestore();
const collection = db.collection('healthplan_kv');

// Load JSON schema
let schema = {};
try {
  schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  console.log('Loaded schema from', SCHEMA_PATH);
} catch (e) {
  console.warn('No schema.json loaded — proceeding with empty schema (accept arbitrary).');
  schema = {};
}

// AJV validator
const ajv = new Ajv({ allErrors: true, strict: false });
let validate;
if (ACCEPT_ARBITRARY_JSON || !schema || Object.keys(schema).length === 0) {
  validate = () => true;
} else {
  validate = ajv.compile(schema);
}

// Helper: compute ETag as sha256 of stable JSON
function computeETag(obj) {
  const json = JSON.stringify(obj);
  return crypto.createHash('sha256').update(json).digest('hex');
}

// Google OAuth2Client
const oauthClient = new OAuth2Client('709757581283-lstcre39hdgqs6faf1d05sns05e41ah2.apps.googleusercontent.com');

// Verify Google ID token (throws on failure)
async function verifyGoogleIdToken(token) {
  const ticket = await oauthClient.verifyIdToken({
    idToken: token,
    audience: GOOGLE_CLIENT_ID
  });
  return ticket.getPayload();
}

// Auth middleware (protects /v1 routes)
async function authMiddleware(req, res, next) {
  const auth = req.headers['authorization'] || '';
  if (!auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing Bearer token' });
  }
  const token = auth.substring('Bearer '.length);
  try {
    const payload = await verifyGoogleIdToken(token);
    req.user = { sub: payload.sub, email: payload.email, name: payload.name, iss: payload.iss };
    next();
  } catch (err) {
    console.error('Token verify failed:', err.message || err);
    return res.status(401).json({ error: 'Invalid ID token', details: err.message || String(err) });
  }
}

// Apply to /v1/*
app.use('/v1', authMiddleware);

// POST create
app.post('/v1/items', async (req, res) => {
  const data = req.body || {};
  if (!ACCEPT_ARBITRARY_JSON && Object.keys(schema || {}).length > 0) {
    const ok = validate(data);
    if (!ok) return res.status(400).json({ errors: validate.errors });
  }
  if (!data.objectId) return res.status(400).json({ error: 'Missing required "objectId" field (used as key)' });

  const docRef = collection.doc(data.objectId);
  const snap = await docRef.get();
  if (snap.exists) return res.status(409).json({ error: 'Resource already exists' });

  const now = new Date().toISOString();
  const toStore = { ...data, _createdAt: now, _updatedAt: now };
  await docRef.set(toStore);
  const etag = computeETag(toStore);
  res.set('ETag', etag);
  return res.status(201).json({ id: data.objectId, etag });
});

// GET read (If-None-Match support)
app.get('/v1/items/:id', async (req, res) => {
  const id = req.params.id;
  const docRef = collection.doc(id);
  const snap = await docRef.get();
  if (!snap.exists) return res.status(404).json({ error: 'Not found' });
  const data = snap.data();
  const etag = computeETag(data);
  const ifNone = req.headers['if-none-match'];
  if (ifNone && ifNone === etag) {
    return res.status(304).end();
  }
  res.set('ETag', etag);
  return res.json({ data });
});

// PUT replace (requires If-Match header)
app.put('/v1/items/:id', async (req, res) => {
  const id = req.params.id;
  const ifMatch = req.headers['if-match'];
  const docRef = collection.doc(id);
  const snap = await docRef.get();
  if (!snap.exists) return res.status(404).json({ error: 'Not found' });

  const current = snap.data();
  const currentEtag = computeETag(current);
  if (!ifMatch) return res.status(428).json({ error: 'Provide If-Match header with current ETag' });
  if (ifMatch !== currentEtag) return res.status(412).json({ error: 'ETag mismatch' });

  const data = req.body || {};
  if (!ACCEPT_ARBITRARY_JSON && Object.keys(schema || {}).length > 0) {
    const ok = validate(data);
    if (!ok) return res.status(400).json({ errors: validate.errors });
  }
  const now = new Date().toISOString();
  const toStore = { ...data, _updatedAt: now };
  await docRef.set(toStore, { merge: false });
  const newEtag = computeETag(toStore);
  res.set('ETag', newEtag);
  return res.json({ id, etag: newEtag });
});

// PATCH merge
// PATCH merge with conditional write
app.patch('/v1/items/:id', async (req, res) => {
  const id = req.params.id;
  const docRef = collection.doc(id);
  const snap = await docRef.get();
  if (!snap.exists) return res.status(404).json({ error: 'Not found' });

  const current = snap.data();
  const currentEtag = computeETag(current);

  const ifMatch = req.headers['if-match'];
  if (!ifMatch) return res.status(428).json({ error: 'Provide If-Match header with current ETag' });
  if (ifMatch !== currentEtag) return res.status(412).json({ error: 'ETag mismatch' });

  const merged = { ...current, ...req.body, _updatedAt: new Date().toISOString() };

  if (!ACCEPT_ARBITRARY_JSON && Object.keys(schema || {}).length > 0) {
    const ok = validate(merged);
    if (!ok) return res.status(400).json({ errors: validate.errors });
  }

  await docRef.set(merged, { merge: false });
  const newEtag = computeETag(merged);
  res.set('ETag', newEtag);
  return res.json({ id, etag: newEtag });
});


// DELETE
app.delete('/v1/items/:id', async (req, res) => {
  const id = req.params.id;
  const docRef = collection.doc(id);
  const snap = await docRef.get();
  if (!snap.exists) return res.status(404).json({ error: 'Not found' });
  await docRef.delete();
  return res.status(204).end();
});

// health
app.get('/health', (req, res) => res.send('ok'));

app.listen(PORT, () => {
  console.log(`healthplan-demo listening on port ${PORT}`);
});
