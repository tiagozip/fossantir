# tables

prefix `/tables/api`, service key `tablesApi`. the client's `TableService` conjure client (bundle `0c042721...js`, also `0fcf29b2...js`) reads from this base path. tables are virtual views over the store datasets, so every table maps to one dataset in `server/lib/store.ts`.

## id mapping

a table rid is the dataset rid with the prefix swapped: `ri.foundry.main.dataset.flights` becomes `ri.tables.main.table.flights`. `datasetOf` reverses the swap and only resolves rids of real datasets. the default branch is `master`.

## endpoints covered

- `GET /tables/api/tables` getTables. `{ tables: Table[], nextPageToken: null }`. lists every dataset as a table. a non-empty `connectionRid` query returns an empty list, since no seeded table has a connection. `limit` and `pageToken` are supported.
- `POST /tables/api/tables/batch` batchGetTables. body is an array of table rids, response is a map of `rid -> Table`. unknown rids are omitted.
- `POST /tables/api/tables` registerTable. creates a dataset-backed table from `tableRid` or `datasetRid`, ensures a master branch, optionally stores the submitted `fieldSchemaList`, and returns the `Table`.
- `POST /tables/api/tables/batch/schema` batchResolveSchema. An array of table rids returns a map of `rid -> TableSchema`; `{ requests: { [rid]: { branches: [branchName] } } }` returns `{ schemas: { [rid]: TableSchema } }` for resolved branches.
- `GET|PUT|POST /tables/api/tables/{tableRid}/schema` getSchema and resolveSchema. returns the `TableSchema` of the selected branch from `schemaOf`; `PUT` also replaces the selected branch schema when `fieldSchemaList` is supplied.
- `POST /tables/api/tables/{tableRid}/branches` resolveBranches. returns `{ branches }`, a map of the requested names that exist on the backing dataset.
- `GET /tables/api/tables/{tableRid}/versions` and `GET /tables/api/tables/v2/{tableRid}/versions` list committed transactions across branches newest first with `limit` and `pageToken`. `POST` on either path resolves `{ branches: [...] }` to the latest committed transaction on the selected branch, or null if absent. `POST /tables/batch/version` resolves the same entries from `{ requests: { [rid]: { branches: [...] } } }` into `{ versions: { [rid]: { version, securityRid } } }`.
- `PUT|POST /tables/api/tables/{tableRid}/connection`, plus `PUT /tables/api/tables/v2/{tableRid}/connection` and `PUT /tables/api/tables/v3/{tableRid}/connection`. returns a foundry connection variant pointing at the backing dataset and resolved branch.
- `GET /tables/api/tables/{tableRid}/capabilities` getCapabilities and `POST /tables/api/tables/batch/capabilities` batchGetCapabilities. returns local capability objects for requested names; `VERSIONING` is `discretePointsInTime`, while branching/external-link/incremental/security are minimal unsupported or master-only markers.
- `PUT|POST /tables/api/tables/{tableRid}/statistics/summary` get/resolve summary statistics. reads committed CSV files on the resolved branch and returns row count plus per-column count, null count, distinct count, and numeric min/max/mean when possible.

an unknown table rid on the schema or versions routes returns a Conjure 404.

## inferred shapes

table: `{ rid, name, description, datasetRid, connectionRid, branchId, createdBy, createdAt, updatedAt }`. the client reads `tableRid` and passes it around, so `rid` and `datasetRid` are both set.

schema: `{ tableRid, datasetRid, branchId, fieldSchemaList, customMetadata }`. `fieldSchemaList` entries are `{ name, type, nullable, customMetadata }`, the same shape `foundry-metadata` returns for dataset schemas, so both services agree.

version: `{ type: "foundry", foundry: { transactionRid, branchId } }`. the client discriminates versions on `type` (the bundle's `Zp` helper switches on `type` with keys `bigquery`, `delta`, `files`, `foundry`, `iceberg`, `jdbc`, `snowflake`). the foundry variant carries no timestamp, which matches the client's `Zh` date helper returning `undefined` for `foundry`.

connection: `{ type: "foundry", foundry: { datasetRid, branchId: "master" } }`.

capabilities: `{ versioning: { type: "discretePointsInTime", discretePointsInTime: {} } }` for `VERSIONING`. the client's helper checks only `versioning.type === "discretePointsInTime"` before listing versions.

summary statistics: `{ tableRid, datasetRid, branchId, rowCount, columns }`, where `columns` is keyed by field name.

## not covered

capabilities describe the local dataset backend. statistics currently summarize the latest committed CSV transaction, not an external table backend.

## verification

run on port 5296: the list, connectionRid filter, batch, batch schema, PUT and POST schema, and both version routes returned the seeded data. biome lint is clean on `server/services/tables.ts`.

`POST /tables/batch` returns `{tables: {[rid]: table}}`. Each table has an `upstream` union, and `{type: "foundry", foundry: {}}` is the only variant this server produces.
