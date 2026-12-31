# Dataset views

`/edits/api/views` (`editsApi`, ViewService) stores view definitions in PostgreSQL (kv namespace `dataset-views`, keyed by `[viewDatasetRid, branch]`). Creating a view takes `viewDatasetLocator` (or `viewDatasetRid`), `branch`, `backingDatasets`, `additionalInputs` and `autoUpdate`. `PUT /views/add` appends backing datasets, `/views/update` replaces them, and `POST /views/branch` copies a definition from `sourceBranch` (default `master`) to `branch`. `DELETE /views/branch` removes the definition.

A view with no primary key is a live union of its local backing datasets, each read on its configured branch (default `master`). Planner, SQL and preview reads resolve those branches at read time. Columns are matched by name, duplicate rows are retained, and no files or transactions are created for the union. Reads check access to the backing datasets, including inputs to nested unions. Definitions that introduce a cycle are rejected. External connection-backed datasets are not supported as live union inputs.

`/views/primary-key` saves key columns and duplicate resolution. For keyed views, `/views/refresh` reads every backing dataset through the query engine, keeps the latest row per key by `latestWinsMultipleColumns.orderingColumns`, filters out a truthy `deletionColumn`, and commits a CSV snapshot to the view dataset. Keyed `autoUpdate` views refresh on configuration writes. `GET /views/{viewDatasetRid}/branch/{branch}` returns the saved definition, including `transactionRid` and `rowCount` after a keyed refresh. The response shape is inferred because no response was captured.

## tests

`server/test/dataset-views.test.ts` calls all eight operations through the router. It verifies live unions through the planner, SQL and both previews, permission checks on backing datasets, latest-wins deduplication and `deletionColumn` filtering by reading the materialized dataset, persisted definitions after add and fork, and that deleting a fork removes its kv row and leaves master intact.

## inventory

`scripts/operations/extract.ts` maps `/views*` ViewService paths to `editsApi` and `/view/*` to `objectsDataFunnelApi`. The `docs/reference/operations.json` rows that list these eight operations as unresolved came from a stale `dist/operations/extracted.json`. The r17 rerun with a fresh extraction and probe resolves and handles all eight, and the trace shows each one live (`pg`, plus `compute` on create and primary-key) and verified.
