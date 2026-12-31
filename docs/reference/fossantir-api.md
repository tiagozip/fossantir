# fossantir API reference

these endpoints are fossantir's own additions. they read and update the same store as the Foundry-compatible services, which is persisted to postgres. the handlers do not call an AI provider. uploaded data survives a server restart.

this reference follows `server/services/fossantir-*.ts`, `ai-api.ts`, and `mcp.ts`. examples assume a local server and use `jq` to inspect JSON or capture a generated dataset identifier.

```sh
bun run server/index.ts
```

in a separate shell:

```sh
base=http://localhost:5173
flights=ri.foundry.main.dataset.flights
```

JSON responses use `application/json; charset=utf-8`. ordinary handler errors have an `error` string. MCP uses JSON-RPC errors or tool errors instead. unsupported routes in handlers that return nothing can reach the server's fallback and return HTTP 200 with `{}`. that response does not establish that an endpoint exists.

## data ingestion

base path: `/fossantir/api/data`.

| method | path | request | response |
| --- | --- | --- | --- |
| GET | `/datasets` | none | `{datasets: [...]}` containing only datasets created through this ingestion service |
| POST | `/datasets` | JSON with required `name` and optional `folderRid` | HTTP 201 with the new dataset summary |
| GET | `/datasets/{rid}` | dataset identifier | one ingestion dataset summary |
| POST | `/datasets/{rid}/rows` | raw CSV, a JSON object, or a JSON array of objects | `{rid, rowCount, appended, schema}` |

a summary contains `rid`, `name`, `parentRid`, `rowCount`, `createdAt`, and `schema`. each schema field contains `name`, `type`, and `nullable`. new datasets start with zero rows and an empty schema on branch `master`.

`name` is trimmed and must be nonempty. `folderRid` defaults to `ri.compass.main.folder.datasets` and must identify an existing folder or project. a duplicate dataset name in the same parent returns HTTP 409. an invalid name or parent returns HTTP 400.

create a dataset, append JSON rows, and inspect it:

```sh
rid=$(curl -fsS "$base/fossantir/api/data/datasets" \
	-H 'Content-Type: application/json' \
	-d '{"name":"api_example","folderRid":"ri.compass.main.folder.datasets"}' | jq -er '.rid')

curl -fsS "$base/fossantir/api/data/datasets/$rid/rows" \
	-H 'Content-Type: application/json' \
	-d '[{"city":"Lisbon","visits":12},{"city":"Porto","visits":7}]' | jq

curl -fsS "$base/fossantir/api/data/datasets/$rid" | jq
curl -fsS "$base/fossantir/api/data/datasets" | jq
```

the append response for those rows has this shape:

```json
{
	"rid": "ri.foundry.main.dataset.<generated-uuid>",
	"rowCount": 2,
	"appended": 2,
	"schema": [
		{"name": "city", "type": "STRING", "nullable": false},
		{"name": "visits", "type": "INTEGER", "nullable": false}
	]
}
```

append a CSV with a header row to the same dataset:

```sh
printf 'city,visits\nCoimbra,4\n' | curl -fsS \
	"$base/fossantir/api/data/datasets/$rid/rows" \
	-H 'Content-Type: text/csv' \
	--data-binary @- | jq
```

for an existing local CSV file, use `--data-binary @./data.csv`. the request is the file body, not multipart form data. repeating an append adds the rows again.

the handler detects JSON from a content type containing `json` or a body starting with `[` or `{`. otherwise it parses CSV. JSON objects contribute the union of their keys as columns. nested objects and arrays become JSON strings, and null or missing values become empty cells. new columns extend the stored CSV, with empty cells in older rows. inference runs over all stored rows after every append and produces `INTEGER`, `DOUBLE`, or `STRING`. a field is nullable if any cell is empty or whitespace.

the service stores the combined table in `data.csv`, updates the `master` schema, and adds a committed transaction. it replaces the current file contents rather than keeping a separate file for every historical transaction.

| status | ingestion error |
| --- | --- |
| 400 | empty body, invalid JSON, invalid JSON row shape, no columns, or duplicate CSV column names |
| 404 | the identifier is not a dataset created by this ingestion service, including the seed datasets |
| 413 | the append body exceeds 20 × 1024 × 1024 bytes |

the size check runs after reading the body. the limit applies per append request, not to the accumulated dataset.

## dataset discovery and SQL

base path: `/fossantir/api/ai`. `ai-api.ts` and `fossantir-ai.ts` share this prefix and handle different paths.

| method | path | response |
| --- | --- | --- |
| GET | `/` or `/schema` | a custom endpoint manifest from `ai-api.ts` |
| GET | `/datasets` | `{datasets: [...]}` with all store datasets |
| GET | `/datasets/{rid}` | a dataset summary plus up to 20 `sampleRows` |
| POST | `/search` | `{query, results}` for resource name matches |
| POST | `/query` | SQL results with typed column descriptors |
| GET | `/catalog` | `{datasets: [...]}` with SQL table names and schemas |
| POST | `/sql` | SQL results with column names and a truncation flag |
| GET | `/openapi.json` | an OpenAPI 3.0.3 document for `/catalog`, `/sql`, `/tools`, and `/openapi.json` |
| GET | `/tools` | a REST tool manifest for `fossantir_catalog` and `fossantir_sql` |

`/datasets` summaries contain `rid`, `name`, `description`, `createdAt`, `updatedAt`, `rowCount`, and `columns`. column descriptors contain `name`, `type`, and `nullable`. `sampleRows` contain CSV strings rather than SQL-coerced numeric values. the row count and samples use the dataset's first stored file. an unknown identifier returns HTTP 404.

`/catalog` entries contain `rid`, `name`, `description`, `updatedAt`, `branches`, `transactions`, `table`, and `schema`. `branches` is an array of branch identifiers, `transactions` is a count, and `table` is the dataset name. `schema` contains field descriptors.

```sh
curl -fsS "$base/fossantir/api/ai/datasets" | jq
curl -fsS "$base/fossantir/api/ai/datasets/$flights" | jq
curl -fsS "$base/fossantir/api/ai/catalog" | jq
curl -fsS "$base/fossantir/api/ai/schema" | jq
curl -fsS "$base/fossantir/api/ai/openapi.json" | jq
curl -fsS "$base/fossantir/api/ai/tools" | jq

curl -fsS "$base/fossantir/api/ai/search" \
	-H 'Content-Type: application/json' \
	-d '{"q":"flight"}' | jq
```

`/search` trims and lowercases `q`, then matches it against resource names without regard to case. it searches folders, projects, datasets, and other resource types. each result has `rid`, `name`, `type`, and `parent`. an empty query returns no results.

### SQL response formats

both SQL endpoints execute SQLite queries against temporary in-memory tables built from the store's CSV data and default `master` schemas. they do not accept a branch selector. empty cells become SQL nulls, and numeric schema fields control numeric coercion. use SQLite syntax.

| behavior | `POST /sql` | `POST /query` |
| --- | --- | --- |
| request field | `query`, with `sql` as a fallback | `sql`, with `query` as a fallback |
| dataset references | table names from `/catalog` | dataset names or identifiers through token rewriting |
| columns | array of names | array of `{name, type}` |
| rows | array of objects | array of objects |
| extra response fields | `rowCount`, `truncated` | `rowCount`, `datasets` containing internal SQLite table names |
| result limit | first 1,000 rows | no explicit row limit |
| validation | one `SELECT` or `WITH` statement, with SQLite query-only mode | requires a `SELECT` or `WITH` prefix |

`/sql` removes trailing semicolons and rejects remaining semicolons. it loads every dataset by name before querying, so duplicate dataset names can cause a table creation error even when the query does not use that name. both endpoints read the first stored file of each dataset they load. `/sql` collects the full query result before truncating its response, so 1,000 rows is not a query execution or memory limit. `/query` uses textual name replacement rather than a SQL parser. prefer `/sql` for new integrations.

```sh
curl -fsS "$base/fossantir/api/ai/sql" \
	-H 'Content-Type: application/json' \
	-d '{"query":"SELECT origin, SUM(delay_min) AS delay FROM flights GROUP BY origin ORDER BY origin"}' | jq

curl -fsS "$base/fossantir/api/ai/query" \
	-H 'Content-Type: application/json' \
	-d '{"sql":"SELECT COUNT(*) AS total FROM flights"}' | jq
```

for the seed dataset, `/sql` returns:

```json
{
	"columns": ["origin", "delay"],
	"rows": [
		{"origin": "BOS", "delay": 45},
		{"origin": "JFK", "delay": 12},
		{"origin": "SFO", "delay": 0}
	],
	"rowCount": 3,
	"truncated": false
}
```

empty, rejected, or invalid SQL returns HTTP 400 with `{error: "..."}`. the two discovery manifests describe their respective handlers, not the full combined API.

## MCP

`POST /fossantir/mcp` accepts JSON-RPC 2.0 requests over HTTP. it handles `initialize`, `ping`, `tools/list`, and `tools/call`. there is no event stream or session identifier. `initialize` echoes a supplied protocol version, or defaults to `2025-03-26`, and returns tool capabilities plus `serverInfo` with name `fossantir` and version `0.1.0`.

```sh
curl -fsS "$base/fossantir/mcp" \
	-H 'Content-Type: application/json' \
	-d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}' | jq

curl -fsS "$base/fossantir/mcp" \
	-H 'Content-Type: application/json' \
	-d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | jq

curl -fsS "$base/fossantir/mcp" \
	-H 'Content-Type: application/json' \
	-d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"query_sql","arguments":{"query":"SELECT * FROM flights LIMIT 2"}}}' | jq
```

| tool | arguments | result inside the text content |
| --- | --- | --- |
| `list_datasets` | `{}` | an array with `rid`, `name`, `parent`, `description`, `updatedAt`, branch identifiers, transaction count, and files with `path` and `sizeBytes` |
| `get_dataset_schema` | required `dataset` name or identifier, optional `branch` defaulting to `master` | `{rid, name, branch, fields}` |
| `query_sql` | required `query` | `{columns, rows, rowCount, truncated}` with column names and rows as positional arrays |
| `search_resources` | required `query`, optional exact resource `type` | an array with `rid`, `name`, `type`, `parent`, and `description` |

`query_sql` uses the same single-statement check, query-only mode, dataset-name tables, and 1,000-row response limit as `/api/ai/sql`, but its rows are arrays rather than objects. `search_resources` matches names and descriptions without regard to case. unlike REST `/search`, an empty MCP search query matches every resource allowed by the type filter.

a successful tool call returns a JSON-RPC `result` containing `content: [{type: "text", text: "..."}]`. the `text` is a JSON-encoded result for successful data operations. parse it separately when needed:

```sh
curl -fsS "$base/fossantir/mcp" \
	-H 'Content-Type: application/json' \
	-d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_dataset_schema","arguments":{"dataset":"flights"}}}' \
	| jq '.result.content[0].text | fromjson'
```

tool failures return `result.isError: true` with a text message. JSON-RPC errors use `-32700` for malformed JSON, `-32600` for invalid requests, `-32601` for unknown methods, and `-32602` for unknown tools. these errors use HTTP 200. notifications without an `id` receive HTTP 202 with no body. batch requests return replies for entries with identifiers, or HTTP 202 if none have identifiers. GET and DELETE return HTTP 405 with `Allow: POST`.

## exports

`GET /fossantir/api/export/{rid}?format=csv` downloads a dataset's CSV. `format=json` returns an array of objects, and omitting `format` selects CSV. this works for seed datasets and uploaded datasets.

```sh
curl -fsS "$base/fossantir/api/export/$flights?format=csv"
curl -fsS "$base/fossantir/api/export/$flights?format=json" | jq
```

both formats set an attachment filename based on the dataset name and `Cache-Control: no-store`. CSV returns the stored content unchanged. JSON preserves CSV values as strings and fills missing cells with empty strings.

exports require exactly one file whose path ends in `.csv`. an unknown dataset returns HTTP 404, an unsupported format returns HTTP 400, and an incompatible file layout returns HTTP 422. JSON export also returns HTTP 422 for unterminated quotes, duplicate column names, or rows with more cells than columns. methods other than GET return HTTP 405.

## console, health, and metrics

| method | path | response |
| --- | --- | --- |
| GET | `/fossantir/console` | an HTML console for browsing schemas, querying SQL, uploading CSV, and downloading datasets |
| GET | `/fossantir/metrics` | an HTML page with store counts and a manual refresh button |
| GET | `/fossantir/api/metrics` | current store counts as JSON |
| GET | `/fossantir/api/health` | `{status: "ok", datasets, services, uptimeSeconds}` |

these routes accept a trailing slash. other nested paths return HTTP 404, and methods other than GET return HTTP 405 with `Allow: GET`. all four responses use `Cache-Control: no-store`.

```sh
curl -fsS "$base/fossantir/console"
curl -fsS "$base/fossantir/metrics"
curl -fsS "$base/fossantir/api/health" | jq
curl -fsS "$base/fossantir/api/metrics" | jq
```

open `http://localhost:5173/fossantir/console` in a browser to use the console. it reads `/api/ai/catalog`, executes `/api/ai/sql`, and uploads through the two ingestion requests. creating a dataset and appending rows are separate operations. if the append fails, the empty dataset remains; the console retains its identifier for a retry with the same name and file.

metrics contain `datasets`, `resources`, `branches`, `transactions`, `files`, `schemas`, `fileBytes`, and `uptimeSeconds`. `fileBytes` sums the current file content lengths in bytes. these are store counts, not HTTP traffic metrics.

health reports dataset count and process uptime. its `services` array lists eligible service filenames without `.ts`, excluding underscore-prefixed files and test files. it does not confirm that each service loaded successfully or that external dependencies are healthy.
