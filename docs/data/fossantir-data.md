# fossantir data api

a fossantir-native ingestion API under `/fossantir/api/data`. drop a csv or json payload and get a real foundry dataset that shows up in compass, resolves in foundry-catalog, reads through foundry-data-proxy, and is queryable in foundry-sql-server. requests are rate-limited per caller (`FOSSANTIR_RATE_LIMIT_DATA_RPM`, default 120 requests per minute, returning `429` with `Retry-After` when exceeded).

this is separate from `/fossantir/api/ingest` (that one creates a dataset and its full content in a single call). the data api splits creation from row appends, so you can create an empty dataset and stream rows into it incrementally, and it accepts a raw csv or json-array body instead of a json envelope with a `content` field.

state lives in the shared store (`server/lib/store.ts` arrays): a created dataset becomes a `dataset` resource under a compass folder, with a `master` branch, a committed transaction, a single `data.csv` file, and a schema. every append rewrites `data.csv`, adds a new committed transaction, and re-infers the schema. the service keeps its own module-level map of the dataset rids it created, so the list endpoint only returns fossantir-created datasets, not the seed ones.

## endpoints

### `POST /fossantir/api/data/datasets`
create an empty dataset. json body:

- `name` (required) dataset name.
- `folderRid` (optional) parent compass folder or project rid. defaults to `ri.compass.main.folder.datasets` (the seed `datasets` folder under Demo Project).

returns `201` with `{ rid, name, parentRid, rowCount, createdAt, schema }`. `400` if name is missing or the parent is not a folder/project, `409` if a dataset with that name already exists in the parent.

```bash
curl -s -X POST localhost:5173/fossantir/api/data/datasets \
  -H 'content-type: application/json' \
  -d '{"name":"sales"}'
```

### `POST /fossantir/api/data/datasets/{rid}/rows`
append rows. the body is raw data, not a json envelope:

- csv: `content-type: text/csv` (or any non-json type), first line is the header.
- json: `content-type: application/json`, a single object or an array of objects. the body is also treated as json when it starts with `[` or `{` regardless of content-type.

columns new to the dataset are added to the schema and backfilled with empty values on existing rows. types are re-inferred over all rows (INTEGER, DOUBLE, STRING) and `nullable` is set when any value in the column is empty. returns `{ rid, rowCount, appended, schema }`. `404` if the rid is not a fossantir-created dataset, `400` on an empty body, a header with no columns, or duplicate column names, `413` over 20MB.

```bash
# csv
curl -s -X POST "localhost:5173/fossantir/api/data/datasets/$RID/rows" \
  -H 'content-type: text/csv' \
  --data-binary $'region,units,price\nEMEA,10,9.99\nAPAC,5,12.50\n'

# json, adds a new column on later rows
curl -s -X POST "localhost:5173/fossantir/api/data/datasets/$RID/rows" \
  -H 'content-type: application/json' \
  -d '[{"region":"AMER","units":7,"price":8,"note":"hot"}]'
```

### `GET /fossantir/api/data/datasets`
list the datasets this api created: `{ datasets: [{ rid, name, parentRid, rowCount, createdAt, schema }] }`.

### `GET /fossantir/api/data/datasets/{rid}`
one dataset summary, same shape as a list entry. `404` if it was not created here.

## how it connects to the rest of fossantir

after a create plus one rows append you can:

- see it in compass under its parent folder: `POST /compass/api/batch/resources` with `["<rid>"]` returns it with the right path.
- resolve it in the catalog: `GET /foundry-catalog/api/catalog/datasets/<rid>`.
- read the csv: `GET /foundry-data-proxy/api/dataproxy/datasets/<rid>/branches/master/csv`.
- query it: `POST /foundry-sql-server/api/queries/query` with `{"query":"SELECT * FROM \`<rid>\`"}`. the sql server reads the dataset's `data.csv` and schema, so the uploaded rows come back typed.

## shapes inferred

- `data.csv` is the single source file (path `data.csv`), header line plus rows, which is exactly what foundry-sql-server, foundry-data-proxy, and foundry-schema-inference read. keeping one file per dataset (rather than one per append) means `filesOf(rid)[0]` stays the full table.
- each append repoints that file at a fresh committed transaction (`APPEND`, or `SNAPSHOT` for the first one), so the catalog's latest-transaction views stay consistent.
- schema fields are `{ name, type, nullable }` with type in `INTEGER | DOUBLE | STRING`, matching the seed datasets.
