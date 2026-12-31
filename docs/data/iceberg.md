# iceberg

`docs/reference/endpoints.json` maps this service to `/iceberg/api`. searches of the JavaScript bundles for service names and Conjure call tuples found no direct contract for this prefix. no captured responses exist for it. the REST routes below are local inferred behavior, not verified pltcorp contracts. the on-disk table format is the real Apache Iceberg v2 spec, so the files are readable by any Iceberg client.

## local endpoints

- `GET /tables` lists table records (`{values, nextPageToken: null}`).
- `POST /tables` creates a record with a generated rid, timestamps and the current user as creator. if the body has a `datasetRid` naming a dataset, the table is materialized immediately.
- `GET /tables/{rid}` returns a record.
- `PUT /tables/{rid}` merges editable fields. changing `datasetRid` drops the old files and materializes the new dataset.
- `POST /tables/{rid}/refresh` re-materializes from the current dataset contents and returns the record.
- `GET /tables/{rid}/metadata` returns the current Iceberg `vN.metadata.json`.
- `DELETE /tables/{rid}` removes the record and its files and returns 204.

server-managed fields (not settable by clients): `rid`, `createdBy`, `createdAt`, `updatedAt`, `tableUuid`, `location`, `metadataLocation`, `currentSnapshotId`, `snapshotCount`, `rowCount`, `truncated`, `lastRefreshedAt`.

errors: unknown rid is 404 `IcebergService:TableNotFound`, unknown `parentRid` 404 `ParentNotFound`, unknown `datasetRid` 404 `DatasetNotFound`, a table with no dataset asked to refresh 400 `NoSourceDataset`, metadata before the first materialization 404 `TableNotMaterialized`, a failed write 500 `MaterializeFailed`. other routes and methods fall through.

## storage

records persist in the `kv` table (namespace `iceberg`). files live under `$FOSSANTIR_DATA_DIR/iceberg/<tableUuid>/`:

- `data/<seq>-<uuid>.parquet`: Parquet files written by DuckDB with Iceberg `field-id`s on every column. Incremental appends generate new files.
- `metadata/v<N>.metadata.json` and `metadata/version-hint.text`: format-version 2 table metadata with schemas, snapshots, snapshot-log and metadata-log.
- `metadata/snap-<id>-<seq>-<uuid>.avro`: manifest list; `metadata/<seq>-<uuid>-m0.avro`: manifest with the data file entry. both are written by `server/lib/iceberg-avro.ts`, a small Avro object-container writer.

the table location is absolute, so the table can be read in place, for example `StaticTable.from_metadata(metadataLocation)` in pyiceberg.

## materialization

the table is a snapshot of the source dataset (up to 1,000,000 rows, `truncated` is set beyond that). it is rebuilt on `POST`/`PUT` with a `datasetRid`, on `/refresh`, and automatically when a transaction commits on the source dataset through `notifyTransactionCommit`. if only `APPEND` transactions have occurred since the last refresh, the table incrementally appends the new files, preserving existing data files via time travel. if any `SNAPSHOT` transaction occurred, it replaces the entire dataset (`overwrite` operation). column types map from Foundry types, and nested types (arrays, structs, maps) are properly parsed from DuckDB queries into Iceberg native complex types. column ids are stable by name and type across schema changes; changed schemas are added as a new schema id. tables are unpartitioned and unsorted.

## rest catalog

a read-only REST catalog is available at `/iceberg/api/v1`. external clients can connect by pointing to the catalog root, e.g., `Catalog("my_catalog", uri="http://localhost:6266/iceberg/api", token="...")`. tables are published in the `default` namespace and can be loaded by `name` or `rid`.

## not implemented

- no screen in the client calls these routes.

## validation

`server/test/iceberg.test.ts` covers create, metadata, Parquet field ids and contents, commit-triggered refresh with schema evolution, delete and error paths. a running server on a separate database materialized the seeded `airports` dataset, and pyiceberg 0.12 opened the table from `metadataLocation`, read the schema, 16 rows and both snapshots.
