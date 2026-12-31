# REST API connector

kind `rest-api`, registered through `registerKind` from `server/services/connector-kind-rest.ts`, implemented in `server/lib/connector-rest.ts`. it pulls json records from an http api and materializes them as a dataset through the normal connector sync, so it works with the existing `/fossantir/api/connectors` routes.

## config

- `url`, `method` (GET or POST), `headers`, `query` (objects of strings), `body` (POST only, object or string)
- `authType`: `none`, `bearer`, `basic` or `api-key`. `authSecret` is the token, password or key and must be a secret reference like `env:NAME`. basic auth also takes `authUser`. api keys use `apiKeyName` and `apiKeyIn` (`header` or `query`).
- `recordPath`: dot path into the json to the record array. a single object counts as one record.
- `pagination.type`: `offset`, `page`, `cursor`, `link-header` or `none`. `limit` and `limitParam` set the page size. offset and page types stop on an empty or short page. cursor reads the next cursor from `cursorPath` and sends it as `cursorParam`. link-header follows `rel="next"`.
- `maxPages` (default 100, hard cap 1000), `maxRows`, `timeoutMs` (15000), `maxRetries` (3), `backoffMs` (250, doubled per retry, `retry-after` honored up to 30s). 429, 5xx and network errors are retried.
- `incremental`: `{ param, field, initial }`. the largest `field` value seen in a sync is sent as `param` on the next sync of the same url and query. the cursor is stored on the connector as `state.since`. the first sync is a SNAPSHOT, and every later sync commits only the new records as an APPEND transaction with its own `part-<id>.csv` file, so earlier rows stay readable. a sync that finds nothing new commits no transaction and returns `appended: true` with `rowCount: 0`.

records are flattened: nested objects become `a_b_c` columns (`separator` changes the joiner), arrays are stored as json strings.

## network safety

targets that resolve to loopback, private, link-local or other reserved addresses are blocked, and redirects are not followed. set `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1` to allow private targets.

## extra routes

admin only, body `{ config }`, secrets resolved like at sync time:

- `POST /fossantir/api/connectors/rest-api/test` fetches one record and returns `{ ok, sampleRecords, ms }` or `{ ok: false, error }`
- `POST /fossantir/api/connectors/rest-api/preview` fetches the first page, returns `{ columns, rows, pages }` with inferred column types

## left

- the kind id is not in the `ConnectorKindId` union in `server/lib/connectors.ts`, so it is cast
- connectors and their incremental state live in process memory, so a restart starts again from `initial`
- no oauth flows and no xml or csv responses
