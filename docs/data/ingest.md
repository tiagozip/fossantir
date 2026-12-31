# ingest

fossantir's own layer for plugging in your own data. prefix `/fossantir/api/ingest`, file `server/services/ingest.ts`. it pushes into the store arrays at runtime (`resources`, `branches`, `transactions`, `files`, `schemas`), so compass, foundry-catalog, foundry-metadata, foundry-data-proxy and foundry-sql-server see the new dataset with no changes on their side. state goes through the store to postgres and survives a restart. uploads are recognised by the resource description `ingested from <format>`.

## endpoints

`POST /datasets` with `{ name, parentRid?, format: "csv" | "json", content }`, returns 201 with `{ rid, name, parentRid, format, rowCount, createdAt, schema }`.
- `parentRid` defaults to `ri.compass.main.folder.datasets` and must be a folder or project.
- csv: first row is the header, quoted fields and doubled quotes are handled.
- json: an array of objects, or `{ rows: [...] }`. columns are the union of keys, missing keys become empty cells, nested values are stored as json strings.
- errors: 400 for a bad name, format, content, parent or duplicate columns, 409 when the parent already has a dataset with that name, 413 above 20MB.

`GET /datasets` returns `{ datasets: [...] }` of ingested datasets only. `GET /datasets/{rid}` returns one. `DELETE /datasets/{rid}` removes the resource, branch, transaction, files and schema and returns `{ deleted: rid }`. both return 404 for datasets that were not ingested, so the seed data cannot be deleted through here.

## what gets created

- resource: type `dataset`, rid `ri.foundry.main.dataset.<uuid>`
- branch `master`, rid `ri.foundry-catalog.main.branch.<uuid>-master`
- one COMMITTED SNAPSHOT transaction, rid `ri.foundry-catalog.main.transaction.<uuid>-1`
- file `data.csv` (always, normalized csv, which is what data-proxy and sql-server read). json uploads also keep the original as `data.json` after it
- schema on `master`, per column the type is INTEGER when every non-empty value is an integer, DOUBLE when every one is numeric, otherwise STRING. `nullable` is true when any value is empty

## example

```
curl -XPOST localhost:5173/fossantir/api/ingest/datasets -H 'content-type: application/json' \
  -d '{"name":"people","format":"csv","content":"id,name\n1,ann\n"}'
```

query it with `SELECT * FROM \`<rid>\`` or by dataset name through `/foundry-sql-server/api/queries/query`.
