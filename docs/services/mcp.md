# mcp

fossantir's model context protocol server. json-rpc 2.0 over http post at `/fossantir/mcp`, in `server/services/mcp.ts`. it reads the store at call time, so datasets added by other services show up without a restart.

## protocol

- `initialize` returns `protocolVersion` (echoes the client's, default `2025-03-26`), `capabilities: { tools: { listChanged: false } }` and `serverInfo: { name: "fossantir", version: "0.1.0" }`.
- `notifications/*` and any message without an `id` get an empty 202.
- `ping` returns `{}`.
- `tools/list` returns `{ tools: [{ name, description, inputSchema }] }`.
- `tools/call` takes `{ name, arguments }` and returns `{ content: [{ type: "text", text }], isError? }`. tool failures are results with `isError: true`, not rpc errors.
- rpc errors use the standard codes: -32700 parse error, -32600 invalid request, -32601 unknown method, -32602 unknown tool.
- batch arrays are accepted. GET and DELETE return 405.

## tools

- `list_datasets`: rid, name, parent, branches, transaction count and files of every dataset.
- `get_dataset_schema { dataset, branch? }`: fields of a dataset by rid or name. branch defaults to master.
- `query_sql { query }`: one read-only SELECT or WITH statement. each dataset is a table named after the dataset (`select * from flights`). the database is built in memory per call, set to `query_only`, and capped at 1000 rows.
- `search_resources { query, type? }`: case-insensitive substring match on name and description across all resources.

## example

```
curl -s localhost:5173/fossantir/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query_sql","arguments":{"query":"select * from flights"}}}'
```
