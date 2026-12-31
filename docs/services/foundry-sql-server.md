# foundry-sql-server

`SqlQueryService` runs under `/foundry-sql-server/api` in `server/services/foundry-sql-server.ts`.

## operations

- `POST /queries/explain` compiles Spark SQL, resolves dataset references, enforces read access, runs `EXPLAIN` on the target connection or DuckDB view set without mutating query history or stored results, and returns `{ dialect, plan, inputs }` or a `SqlSyntaxError` envelope on invalid SQL.
- `GET /sql-endpoint/v1/queries/info` reports `{ dialects, defaultDialect, supportsAsync, queryCount, activeQueryCount, resultRowCount }` from the live query handle table and cancellation set.
- `POST /sql-endpoint/v1/queries/multi-stream` accepts an array of tickets (or `{ tickets }`), verifies each handle exists, is not canceled, and shares the same column schema, then returns a concatenated Arrow IPC stream (`application/octet-stream`).
