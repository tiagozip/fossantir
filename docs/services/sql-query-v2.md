# SQL query service v2

`/ai-fde/api/v2/queries` (with the same handler mounted on `/foundry-sql-server/api/v2/queries` and the shared-query read on `/activity/api/v2/queries/shares/{id}`) wraps the existing `executeSqlQuery` engine in `server/services/foundry-sql-server.ts`.

- `POST /execute` takes `{querySpec: {query}, applicationId?, executionParams?: {rowLimit}}`, runs the query and answers `{type: "ready", queryId, ready: {queryId, columns, rowCount, tickets}}`. History is appended per user and `applicationId` in kv namespace `sql-query-v2-history`.
- `GET /status?queryId` and `PUT /cancel?queryId` read and change the in-process execution; cancel answers 204 and a canceled query reports `{type: "canceled"}`.
- `POST /stream?rowOffset&rowLimit` takes a ticket `{queryId}` and returns an Arrow IPC stream of the requested row slice, or 409 for a canceled query.
- `GET /history?applicationId&limit&pageToken` pages the stored history.
- `POST /shares {sharedQuery}` stores the shared query in kv `sql-query-v2-shares` and returns its id string; `GET /shares/{id}` returns `{sharedQuery}`.
- `POST /generate {datasetRid, columns?, limit?}` builds a `SELECT` from the dataset schema and validates the column names. The real request body could not be recovered from the bundles, so this shape is ours.

Execution results live in memory and do not survive a restart.
