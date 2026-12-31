# discovered-connections

Connection discovery for OQL database setup (`server/services/discovered-connections.ts`).

- `GET /ai-fde/api/discovered-connections` and `GET /foundry-oql/api/discovered-connections`: read persisted connections from the `connections` table in PostgreSQL, filter each RID through `connectionAllowed`, and return `{ [connectionRid]: name }` without exposing connection credentials or config.
