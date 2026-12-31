# fusion dataset sources

`server/lib/fusion-sources.ts` backs the dataset picker in fusion. `server/services/fusion.ts` routes to it.

## endpoints

- `POST /fusion/api/search-sources/sources` takes `{ existingSources }` and returns `{ sources }`. each source has an `identifier` of type `foundry` with `datasetRid`, `branchId`, `transactionRid` and `path`, plus `displayName`, `lookupName` and `attributes`. the client uses `lookupName` as the name in lookup formulas and `attributes` as the column list. every dataset in the store with a schema on `master` is returned. `transactionRid` is the latest committed transaction on `master`, or null. `path` is the Compass path of the dataset.
- `POST /fusion/api/search/context-search` takes `{ sources, unresolvedSources, keywords, columnConstraints }`. the client sends unresolved foundry sources for datasets that are not yet in the document, so the handler reads both lists. `keywords` and `columnConstraints` are keyed by tag id. the response is `{ results, entities }`: `results[tag]` is one entry per source with `entityMatches: [{ matchingEntityIds }]` and `hitQueryLimit`. with no tags the handler returns every row under the `__all` key. a keyword matches when any cell contains it, ignoring case. a column constraint matches the named attribute, or any cell when no attribute is set. an operator containing "equal" means exact match, otherwise substring match. the handler pushes search conditions into the query engine and returns at most 5000 matches.
- `POST /fusion/api/search/suggest` takes `{ sourceIdentifier, targetColumn, targetValue, filterColumns, filterValues }` (called by `FusionSearchService.getMatchingValues` when interacting with a `lookup-dropdown` cell) and returns `{ results }` with up to 100 distinct sorted string values from `targetColumn` matching the optional filter pairs and case-insensitive `targetValue` query.
- `POST /fusion/api/search-sources/stale-sources` takes `{ sources }` (a map from reference key to source identifier) and returns `{ staleSources }` with updated source identifiers for any dataset whose `transactionRid` differs from the latest committed transaction on that branch.
- `GET /fusion/api/syncs` returns `{ syncs }` where each entry has `{ datasetRid, branchId, path, lastSyncedTransactionId, latestTransactionId, syncStatus, isTrashed }`. opened from the spreadsheet Data menu via "All indexed datasets" (`/workspace/fusion/syncs`).
- `POST /fusion/api/syncs/start` takes `{ datasets: [{ datasetRid, branchId }] }` from the "Index new dataset" page (`/workspace/fusion/add-syncs`), enables indexing for each valid dataset, and returns `{ successfulSync, failedSyncs }`.
- `DELETE /fusion/api/syncs/stop/dataset/{datasetRid}/branch/{branchId}` and `DELETE /fusion/api/syncs/trigger-sync/dataset/{datasetRid}/branch/{branchId}` disable or re-trigger indexing for a dataset branch and update the active list returned by `/fusion/api/search-sources/sources`.

## lookup formulas

the import panel writes `lookup(source, column, filterColumn, filterValue, ...)` into cells. the core namespace declares `LOOKUP` in `server/lib/fusion-functions.ts`. `fusion-engine.ts` evaluates it asynchronously against the CSV files of a file-backed dataset's latest snapshot or via the query engine (`execute(limit(scan(datasetRid), 5000))`) for virtual datasets backed by a connection, caching lookup rows per evaluation context.

- the lookup returns the column value of the single row matching every filter pair.
- zero matches return `#N/A no match`, and more than one match return `#VALUE! lookup matched more than one row`.
- a value import without a filter fails on any dataset with more than one row. the import panel needs a filter on a unique column such as `flight_id`.
- both file-backed datasets and virtual datasets backed by a connection in `datasetSources` are supported. unknown or unindexed sources return `#REF! unknown source`.
- `lookup-array(source, column, filters...)` returns every matching row's column value in dataset order. nulls stay in place so rows line up.
- `lookup-distinct(source, column, filters...)` returns the distinct non-empty values of the matching rows, sorted ascending.
- `lookup-sorted(source, column, sortColumn, "ASC" | "DESC", filters...)` returns the column values of the matching rows ordered by `sortColumn`.
- `lookup-dropdown(source, column, selectedValue?, filters...)` returns a `success_tagged_value_derived` result with `DROPDOWN:SUGGEST_SELECT` and `SUGGEST:*` tags so the client renders a suggest-select dropdown backed by `/fusion/api/search/suggest`.
- the three array functions return a `success_array` result. each element is its own result. the client splits an array into `array-get-at(expression, n)` cells below the anchor, so the engine also evaluates `array-get-at`, which is one-based and returns `#REF!` past the end.
- the identifiers are hyphenated (`lookup-array`), because that is what the client writes. the namespace list builds identifiers the same way.
- a value import (`value` formula type) still writes `lookup`. the client picks that function on purpose, so a multi-row dataset without a filter keeps returning `#VALUE!`. the default `array` import works on any dataset.

## excel import

- `POST /fusion/api/excel/trigger-import` and `POST /fusion/api/excel/trigger-import/v2` take the raw workbook as the body and `filename` in the query. `server/lib/workbook.ts` converts the workbook with openpyxl, the same converter `/foundry-file-conversion` uses. each workbook sheet becomes a sheet in a new document, in workbook order (`sheet1`, `sheet2`, ...). the first line of each converted sheet is worksheet row 1, so header cells are written as cells. empty cells stay empty. response: `{ documentRid, rid, totalSheets }`.
- row and column ids use the prefix `:!!!9~0459` followed by a fixed-width base-36 counter. the library accepts that shape. ids sort in insertion order and the client shows rows in that order, checked with 13 rows.
- sheets are filled through the library's own `renameSheet_V1`, `addSheet_V2`, `addRow_V2`, `addColumn_V3` and `setCell_V3` operations. the document revision advances once per operation.
- `POST /fusion/api/excel/import-from-salt`, `/import-from-salt/v2` and `/trigger-import-from-salt` (also under `/fusion-file-conversion/api`) load workbook bytes by `saltRid` from the existing Blobster Salt store, convert all sheets, and return `{documentRid, rid, totalSheets}`. A missing Salt RID returns 404 rather than creating an empty document. The `parent` query parameter chooses the Compass parent; the source's markings and query `markings` are applied to the created document. `GET /excel/ping` checks the database and returns `"pong"`.

## regions

`RegionsServiceV1` lives under `/fusion/api/regions/v1`. the fforms app calls it to pick, create and widen the region a fusion-origin form writes to, and fforms-server uses the same code to append and update rows. a region is `{id, name, sheetId, columns:[{id, header}], rows:[{rowId, values}]}`, stored in the document's kv record next to its state, so it survives restarts. column and row ids are grid ids with the `:!!!9~0459` prefix, and each change is also applied to the sheet through `addColumn_V3`, `addRow_V2` and `setCell_V3`, so the region shows up in the grid as a header row followed by its rows.

- `GET /regions/v1/{documentRid}` returns `{regions}`, each `{id, regionId, name, regionName, sheetId, columns, rowCount}`.
- `POST /regions/v1/{documentRid}/region` body `{columnNames, regionName?, sheetId?}` returns `{regionId}`. a missing sheet falls back to the first sheet, and no columns gives one blank column, which the client treats as an empty region.
- `GET /regions/v1/{documentRid}/region/{regionId}` returns `{region}`. `POST` on the same path with `{columnNames}` adds the names that are not columns yet.
- `POST .../append` body `{rows:[{values}]}` or `{values}` returns `{rowIds, rows}`. `POST .../update` body `{rowId, values}` returns the row. `POST .../upsert` body `{keyColumnId, values}` updates the first row whose key matches or appends one. values may be keyed by column id or header.
- `POST .../rows` body `{rowIds}`, `POST .../rows/all` and `POST .../rows-by-key-value` body `{columnId, value}` return `{rows}`. `POST /regions/v1/{documentRid}/sync-region/{regionId}` returns `{region}`.
- errors: `Fusion:DocumentNotFound`, `Fusion:RegionNotFound` and `Fusion:RowNotFound`, all 404.

the mirror is one way. cells edited in the grid do not flow back into the region. tests: `server/test/fforms-fusion.test.ts`.
