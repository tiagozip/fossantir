# mcp server runtime

`/mcp/api` is a Model Context Protocol server over streamable HTTP. The code is in `server/lib/mcp-runtime.ts`, the auth and routing wrapper is `server/services/mcp-service-api.ts`. `server/services/mcp.ts` and `mcp-hub.ts` are separate and untouched.

## endpoint

`POST /mcp/api` (also `/mcp/api/` and `/mcp/api/mcp`). Every other path under the prefix still answers `endpointNotFound`. `GET` answers 405, so there is no server-initiated stream. `DELETE` ends the session.

Auth is `Authorization: Bearer <token>` through `authenticate` in `server/lib/auth.ts`. A missing or bad token is a 401 with `WWW-Authenticate: Bearer`. A request whose `Origin` host differs from the request host is a 403.

## protocol

- `initialize` negotiates the version from `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`, echoing the client's version when supported and answering `2025-11-25` otherwise. The reply carries an `Mcp-Session-Id` header.
- Every other call needs that header. Missing is a 400 with code -32600, unknown, expired or owned by another user is a 404 with code -32001. A bad `MCP-Protocol-Version` header is a 400.
- Sessions live in memory, idle out after an hour and are capped at 1000.
- `notifications/*` and client responses answer 202. Batches are supported, except for `initialize`.
- The reply is JSON unless `Accept` names only `text/event-stream`, then it is one SSE `message` event.
- Errors: -32700 parse, -32600 invalid request, -32601 unknown method, -32602 unknown tool or bad params, -32002 unknown resource.

## tools

Tools come from the same ontology the actions service uses: every dataset with a schema is an object type, the first column is the primary key.

- `query_<type>`: `where` (equality per property, typed from the schema), `orderBy`, `direction`, `limit` (default 50, max 1000), `offset`.
- `get_<type>`: `primaryKey`.
- `action_<apiName>`: one per action type from `allActionTypes()`, with the action's parameters as arguments. It calls the `/actions/api/actionsV2` handler, so validation and edit history are the same as the client's.
- `run_sql`: `dataset` (rid or name) and `query`. One `SELECT` or `WITH` statement over the table `dataset`, run in an in-memory SQLite with `query_only`, at most 1000 rows.

A failing tool returns `isError: true` inside a normal result. Only an unknown tool name or malformed arguments is a JSON-RPC error.

## resources

`resources/list` returns `fossantir://objects/<type>` and `fossantir://datasets/<name>`. `resources/read` returns the schema and the first 50 rows as JSON. `resources/templates/list` returns the two URI templates.

## not done

Link traversal tools, object set filters beyond equality, server-initiated SSE, resource subscriptions, prompts, tool listChanged and per-token scopes.

## rate limit

every authenticated request counts against the `mcp` bucket in `server/lib/rate-limit.ts`, keyed by user. the default is 120 requests per minute, set with `FOSSANTIR_RATE_LIMIT_MCP_RPM` and `FOSSANTIR_RATE_LIMIT_MCP_WINDOW_MS`. over the limit the server answers 429 with `Default:RateLimitExceeded` and a `retry-after` header.
