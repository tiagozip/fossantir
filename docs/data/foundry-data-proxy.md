# foundry-data-proxy

prefix `/foundry-data-proxy/api`. paths come from the `dataProxyService` client in the bundles. every `/dataproxy/...` path also answers under `/web/dataproxy/...`.

| method | path | response |
| --- | --- | --- |
| GET | `/dataproxy/ping` | text `pong` |
| GET | `/dataproxy/tables` | array of dataset tables (`{ rid, datasetRid, name, tableName, path, branchId, foundrySchema, schema }`), filtered by optional `branchId`, `tableNamePattern`, and `includeSchema` |
| POST | `/dataproxy/query` (and `/dataproxy/queryWithFallbacks`) | `{ foundrySchema, isTruncated, columns, rows }` for `{ query }` (SQL executed against datasets) or `{ datasetRid, branchId }` |
| GET | `/dataproxy/datasets/{rid}/branches/{branch}/csv` (and `/web/dataproxy/datasets/{rid}/branches/{branch}/csvs`) | raw `text/csv`, latest file per path concatenated, header kept once unless `includeColumnNames=false`, UTF-8 BOM prepended when `includeBom=true`, and `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...` added on `/web/...` or `/csvs` or `download=true`. `endTransactionRid` and `startTransactionRid` narrow the range |
| GET | `/dataproxy/datasets/{rid}/branches/{branch}/preview` | `{ foundrySchema, isTruncated, columns, rows, schema }` (`foundrySchema.fieldSchemaList` and `rows` match `WorkspaceResourceSelector`) |
| POST | `/dataproxy/datasets/{rid}/branches/{branch}/html` | html table |
| GET | `/dataproxy/datasets/{rid}/branches/{branch}/iqy` | text iqy file |
| GET | `/dataproxy/datasets/{rid}/transactions/{txn}/{logicalPath}` | raw file content, `text/csv` for `.csv` |
| GET | `/dataproxy/datasets/{rid}/views/{endRef}/{logicalPath}` | same, `endRef` is a branch id or transaction rid |
| GET | `/dataproxy/datasets/{rid}/branches/{branch}/{logicalPath}` | same, extension for convenience |
| GET | `/dataproxy/datasets/{rid}/(branches\|views)/{ref}/files` | json list `{ logicalPath, fileMetadata: { length }, transactionRid }`, extension for convenience |
| POST | `/dataproxy/datasets/{rid}/transactions/{txn}/putFile?logicalPath=` | 204, stores the raw body in `store.files` (`overwrite=false` rejects existing paths with 400) |
| POST | `/dataproxy/datasets/{rid}/transactions/{txn}` | 204, multipart `putFiles` upload (`multipart/form-data`, optional `overwrite=true\|false`) |
| POST | `/concatenation-tasks/datasets/{rid}/transactions/{txn}/start` | concatenates chunk `sourcePaths` into `destinationPath` and returns `{ concatenationTaskId }` |
| GET | `/concatenation-tasks/tasks/{taskId}/status-report` | `{ reportedAt, status: { type: "success", success: {} } }` |

file content is never wrapped in json. unknown files return a 404 json error. `?download=true` adds a content-disposition header. the file list screen reads `foundry-data-proxy:get-files` as an authz operation, and the listing itself comes from foundry-catalog.
