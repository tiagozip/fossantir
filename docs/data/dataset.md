# dataset

the dataset client uses `/workspace/dataset/preview/{datasetRid}/{branch}`. the client remains unmodified. the dataset shell and query hash loader already existed on main before this port.

## preview

`GET /contour/api/dataset-preview/v2/{datasetRid}/branches/{branchId}/async` returns `{ type: "success", success: { rows, foundryFields, isTruncated } }`. rows contain typed values in schema order. `foundryFields` contains the Foundry field schema, including names, types, nullability and custom metadata. this shape comes from `DatasetPreviewService` and the preview conversion function in the dataset bundle.

the handler selects committed transactions through `endTransactionRid`, starts at the last snapshot, and resolves duplicate file paths to their latest visible file. it parses quoted CSV values, bounds the response by `bytesSizeLimit` and 10,000 rows, and rejects unknown branches or transaction references. it currently reads CSV files only.

## details and compare

- `POST /foundry-catalog/api/catalog/batch/transactions2` accepts an array of `{ datasetRid, ref }` and returns `{ entries: [{ key, value }] }`. values use the same transaction representation as individual catalog reads.
- `GET /foundry-catalog/api/catalog/datasets/{rid}/views/{ref}/read-files-permission` returns `{ hasPermission }` for known views.
- `POST /monocle/api/table/stats` returns `{ statsV1: [], statsV2 }`. each entry in `statsV2` includes the requested view identifiers and `computedDatasetStats` from the existing stats service.
- `POST /build2/api/jobspecs/branches/{branch}/downstream-jobspecs` returns local build specs whose input datasets include the requested datasets. pipeline graphs pushed through Eddie contribute exact input edges, and ontology link-derived inputs still back seeded datasets.
- `GET /foundry-sync/api/targets/info` returns a demo target and `POST /foundry-sync/api/sync2/datasets/syncs` returns the stored sync configurations.

GraphQL now includes the dataset client's missing query and fragment definitions. catalog views expose their snapshot start transaction and transaction count. resource metadata includes an empty `retentionPolicies.policies` list, which prevents the retention tab from crashing on an absent list.

## browser checks

Playwright headless on port 5201 displayed all 24 orders in Preview, their schema JSON, and `data.csv` in Files. Details reports 7 columns, 24 rows and one file. History displays the seeded job summary and its filter menu. Sync status renders the demo target and allows saving sync configuration. Current transaction view identifies the snapshot. Health and Retention policies render their empty states without TypeErrors.

the Compare dataset chooser, transaction detail loading and the advanced column statistics computations are fully functional. the shared comments websocket still fails its handshake. no claim of complete app coverage is made.

## tests

`bun test server/test/dataset-metadata.test.ts server/test/dataset-compute.test.ts server/test/dataset-preview.test.ts server/test/dataset.smoke.test.ts` passes 23 tests. coverage includes typed rows, byte limits, missing branches and transactions, numeric sorting, the captured filter request, history shape, and metadata writes read through GraphQL.


## preview compute and history

`POST /contour/api/results/v3/owning-rid/{rid}/compute-custom` accepts the preview client's `initialwithtransaction`, `orderBy` and `filter` descriptions. sort descriptions use `parent`, `columns` and `sortDirection`. filters use `setToFilter` and `filters`. numeric equality values arrive as strings and are converted to match numeric cells. the response contains `jobId`.

`GET /contour/api/results/v3/owning-rid/{rid}/jobs/{jobId}` returns `progressPercentage: 100` and `latitudeResult` with `@type: "tablev2"`, column names, field types, column-oriented results and `resultSize`. jobs are persisted in the `dataset-compute/jobs` kv entry and trimmed to the newest 200 entries. calculations compile the supported description chain into the shared bounded query planner, so sort and filter run against the active dataset data instead of a copied preview response. unsupported operations return an error instead of silently returning the original rows.

`POST /monocle/api/transaction/history` returns `{ history, pageToken }`. each row uses `{ type: "dataChange", dataChange: { securedTransaction: { rid, transaction }, buildInfo: null } }`. the client displays the transaction's timestamp, Snapshot label and author.

headless screenshots confirmed descending order IDs 24 through 1, a filter that shows only order 12, and the snapshot row in History.

## custom metadata

`POST /foundry-metadata/api/metadata/v2/datasets/{rid}/namespace/{namespace}?replace=true` stores the namespace object. GET reads it and DELETE removes it. the dataset client uses `default_metadata_namespace` with `topLevelLabels` and `sections`. GraphQL exposes the namespace map through `CatalogDataset.datasetMetadata` for both resource and direct dataset queries.

a headless browser created `review_note` with value `dataset smoke test`, reloaded the page and confirmed the saved label. metadata is persisted in the postgres `kv` table under the `dataset-metadata` namespace, so it survives server restarts and is shared by multiple server processes using the same database.

## port to current main

ported the missing dataset handlers, catalog batch transactions and read permissions, downstream job spec listing, GraphQL metadata and transaction fields, and missing fragment definitions from `swarm/dataset`. kept main's existing shell, query manifests and query loader. no bundles changed and no requests were sent to Foundry.

`PORT=5441 bun test server/test` passes all 288 tests. the auth integration test now respects `PORT` instead of always launching on 5306. `npx biome lint` passes on the changed TypeScript and JSON files. headless Playwright on port 5441 displays all 24 orders across 7 columns without the original `canRunSqlQuery` TypeError. History shows the seeded snapshot, Details reports 24 rows and one file, and Health renders its empty state without new exceptions. `/workspace/dataset` alone renders the workspace with "Page not found" because it has no dataset identifier. the comments websocket still fails its handshake.

`docs/todo.md` had no dataset port item to remove. its general branch merge item still applies to the other branches.

## known client behavior

the dataset header has a Build button and the File menu has a Build item too. the item is added by a forced alias on the dataset app bundle, see `docs/apps/dataset-app.md`.
