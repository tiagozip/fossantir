# OQL databases

The `/ai-fde/api/databases` operations register and manage local database descriptors in PostgreSQL, referencing an existing entry in the shared connection store. This is registration, not physical database provisioning. The client reads a `{database}` wrapper and supplies `enrollmentRid`, `limit`, `pageToken` and `sortOrder` for listing. No matching captured responses were available. Local connection updates accept `connectionRid`; permissions accept `readers` (principal IDs) and control descriptor visibility. Administrative writes are required. No connection configuration or credentials are returned.

`server/test/oql-databases.test.ts` covers the seven operations, including permission changes, connection validation and deletion.
