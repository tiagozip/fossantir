# foundry-sql-server

runs sql over seed datasets and returns rows. prefix `/foundry-sql-server/api`, file `server/services/foundry-sql-server.ts`.

## how it works

the client's `SqlQueryService` (found in the bundles, e.g. `12e85c47...js`) calls the backend with `bridge.call("SqlQueryService", <method>, ...)`. the request body is `{querySpec:{query, dialect, tableProviders, options}, executionParams:{resultMode, resultFormat, dryRun, rowLimit, defaultBranchIds}}`. a query references datasets by backtick-quoted rid, for example ``SELECT * FROM `ri.foundry.main.dataset.flights` ``.

the service:
1. pulls the sql text out of `querySpec.query` (also accepts a bare `{query}` / `{sql}` for direct curl testing).
2. tokenizes the query while skipping string literals and comments, then resolves backticked identifiers, double-quoted identifiers, bracket identifiers, bare table names and bare `ri...dataset...` rids to datasets in `store` by rid, name or slash-separated resource path.
3. materializes each referenced local dataset as a DuckDB temp view, rewrites references to one external connection to the configured table/query, or stages mixed-engine references into JSON temp files under `server/data/cache` before the final DuckDB query.
4. rewrites only the original identifier tokens to SQL-safe quoted table names, so a backticked name is not rewritten a second time inside the new quotes.
5. runs the query with a bounded `LIMIT` and maps result column types back to foundry type names from the source schema (STRING / INTEGER / DOUBLE / BOOLEAN), falling back to value inference for computed columns.

joins across datasets work for local datasets, one shared external connection, and mixed local/external queries. mixed queries execute each nonlocal table on its source connection first and join the staged rowsets in DuckDB, so they are intended for UI-scale previews rather than unbounded federation.

## endpoints covered

matched to the method->path table in the bundles (`bridge.call("SqlQueryService", ...)`):

- `POST /queries` and `POST /sql-endpoint/v1/queries/query` — execute. honors `executionParams.resultMode`: `ASYNC`/`PAGINATED` return a handle, anything else (SYNC/AUTO/unset) returns rows inline.
- `POST /sql-endpoint/v1/queries/status` — body is the query handle; returns the `{status:{type:"ready"|"failed"|"canceled", ...}}` union the client's poller walks (`pollForValidationResult` visits `ready`/`failed`/`canceled`/`finalized`/`running`).
- `POST /sql-endpoint/v1/queries/stream`, `/multi-stream`, `/results` — returns the stored rows for a handle, or executes inline if the body carries a query.
- `POST /queries/explain` — validates the query by running it; returns `{dialect}` on success or a `SqlSyntaxError` shape on failure.
- `GET /sql-endpoint/v1/queries/info` — static capabilities (`dialects`, `supportsAsync`).
- `POST /sql-endpoint/v1/queries/cancel` — marks a known handle canceled, returns the same canceled status union as the status endpoint, and makes later stream reads fail with 409.

a module-level `Map<queryId, result>` backs the submit -> status -> results async pattern. query ids are `ri.foundry-sql-server.main.query.<uuid>`.

## response envelope

SQL Studio expects Arrow IPC. sync query responses therefore include `sync.resultFormat: "ARROW"`, a base64 Arrow IPC stream in `sync.result`, and `sync.queryStructure.inputs`. async stream and multi-stream endpoints return the same Arrow IPC bytes as `application/octet-stream`. the JSON rowset remains in the response for direct callers and tests:

```json
{
  "status": "SUCCEEDED",
  "queryId": "ri.foundry-sql-server.main.query.<uuid>",
  "columns": [{ "name": "flight_id", "type": "INTEGER" }, ...],
  "rows": [[1, "JFK", "LAX", 12], ...],
  "rowCount": 3
}
```

the sync path nests that object under a `{type:"sync", sync:{...}}` union wrapper to match the discriminated union the client visits (`sync`/`paginated`/`async`/`multiAsync`/`unknown`), and the async path returns `{type:"async", async:{queryHandle:{queryId}, queryStructure}}`. failures return the Conjure-style `SqlQueryService:SqlSyntaxError` shape with `parameters.userFriendlyMessage`, plus the older flat fields for direct callers.

## verified

on port 5205:
- direct `SELECT * FROM \`ri.foundry.main.dataset.flights\`` returns the 3 seed flight rows with the 4 columns.
- a `WHERE delay_min > 10` filter returns 2 rows.
- async submit -> status (`ready`) -> stream returns the stored rows.
- a join `flights JOIN airports ON origin = code` resolves both datasets and returns `flight_id, city`.
