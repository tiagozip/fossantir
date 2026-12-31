# ai api (fossantir value-add)

a flat rest surface for ai agents and tools over fossantir's datasets. not a foundry port, no conjure envelopes, plain json in and out. lives under `/fossantir/api/ai` in `server/services/ai-api.ts` and reads the shared store at runtime (`resources`, `byRid`, `schemaOf`, `filesOf`), so it stays in sync with everything else.

## endpoints

### GET /fossantir/api/ai/schema

self-describing tool manifest. returns `{ name, description, baseUrl, endpoints: [{ method, path, summary, body?, returns? }] }`. an agent can read this once and know the whole api.

### GET /fossantir/api/ai/datasets

`{ datasets: [{ rid, name, description, createdAt, updatedAt, rowCount, columns: [{ name, type, nullable }] }] }`. row count is the csv line count minus the header.

### GET /fossantir/api/ai/datasets/{rid}

one dataset. same fields as the list entry plus `sampleRows`, up to 20 rows as `{ column: value }` objects. unknown rid returns `404 { error }`.

### POST /fossantir/api/ai/query

body `{ sql }` (also accepts `{ query }`). runs a read-only SELECT over the datasets with bun:sqlite, same loader as foundry-sql-server: it finds dataset names and rids referenced in the query, loads each dataset's csv into an in-memory table, rewrites the reference to the temp table, and runs the statement. reference a dataset by its plain name (`flights`), a backtick name (`` `flights` ``), or its rid.

returns `{ columns: [{ name, type }], rows: [{ column: value }], rowCount, datasets }`. rows are objects keyed by column name, friendlier for an llm than positional arrays. non-SELECT statements (anything not starting with `select` or `with`) are rejected with `400 { error }`. a sqlite error also comes back as `400 { error }`.

### POST /fossantir/api/ai/search

body `{ q }`. case-insensitive substring match on resource names across the whole tree (folders, projects, datasets). returns `{ query, results: [{ rid, name, type, parent }] }`. empty `q` returns no results.

## shapes inferred

column `type` is the foundry schema type (`INTEGER`, `STRING`, `DOUBLE`, ...) when the column maps to a schema field, otherwise inferred from the first row value. sample rows from the dataset detail endpoint are raw csv strings (untyped); query results are coerced to numbers per the schema affinity. nothing here is a captured foundry shape, this is fossantir's own api, so the shapes are picked to be clean for tool use rather than backwards-compatible.
