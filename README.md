# HealthPlan Demo API

This is a Node.js demo that exposes a REST API for managing health plan data in **Google Firestore**.  
It supports CRUD operations, conditional reads/writes, schema validation, and OAuth2 Bearer token authentication.

---

## Requirements

- Node.js >= 18
- Firebase Admin SDK
- Google Service Account JSON key
- Postman (optional, for testing)

---

## Setup

1. Clone the repository:

```bash
git clone <repo_url>
cd demo2
````

2. Install dependencies:

```bash
npm install
```

3. Set your Google credentials:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="/path/to/demo2_key.json"
```

4. (Optional) Set other environment variables:

```bash
export PORT=8081
export SCHEMA_PATH="./schema.json"
export ACCEPT_ARBITRARY_JSON=false
export GOOGLE_CLIENT_ID="<your_client_id>"
```

---

## Run

```bash
node index.js
```

The server will start on the specified port (default 8081).

Health check:

```http
GET /health
```

---

## API Endpoints

| Method | URL           | Description                                               |
| ------ | ------------- | --------------------------------------------------------- |
| POST   | /v1/items     | Create a document (`objectId` required)                   |
| GET    | /v1/items/:id | Read a document                                           |
| PUT    | /v1/items/:id | Replace a document (requires `If-Match` header with ETag) |
| PATCH  | /v1/items/:id | Merge/update a document                                   |
| DELETE | /v1/items/:id | Delete a document                                         |

**Notes:**

* All `/v1` routes require a **Bearer token**.
* ETag headers are used for conditional updates.
* JSON schema validation ensures required fields are present.

---

## Firestore Setup

* Collection name: `healthplan_kv`
* Document IDs are specified via `objectId` in the JSON body.
* Document structure follows `schema.json`.

---

## Notes

* The API supports **arbitrary JSON** if `ACCEPT_ARBITRARY_JSON=true`.
* Ensure that Firestore and OAuth2 are configured correctly before testing.

```



