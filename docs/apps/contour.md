# Contour app

## verified fixes

the captured client opens `/workspace/contour-app`, renders Recents and Favorites, and creates an analysis in Demo Project. the analysis opens in editing mode and its dataset picker can search the seeded datasets.

- `GET /contour/api/preferences/frontend-configuration` returns `enabledBoards`, `boardConfigurations`, `client.boardResultsPoll`, formatter/export configuration and timezone. the client iterates enabled boards and reads polling settings during startup.
- `GET /contour/api/preferences/expression-functions` returns the supported Contour expression functions as `{ name, numArgs, returnType, documentation }` for autocomplete and syntax highlighting.
- analysis creation returns `{ rid }`. analysis reads still return the full document with `id: { rid }`. returning a document from creation previously navigated to `analyses/undefined`.
- dashboard reads return the wire unions for `title` and `versionedLayout`, plus legacy `layout.rows`. the client's internal dashboard shape is not its API shape.
- lock acquisition returns `owner`, `sessionId` and `hasSubscriber`. lock status returns an `available` or `held` union. a competing session cannot replace an active lock, which expires after 30 seconds without renewal.
- mitigation warnings return null when no warning exists.
- the save dialog's GraphQL `ResourceMetadata.childNameValid` checks empty names, slashes and sibling name collisions.
- Compass resource decoration includes collection/tag arrays. the dataset selector reads `namedCollections.length` without a null guard.
- Compass project lookup returns `project.resource`, and resource location returns `path`.

## dataset path and preview

`POST /refs` now creates a dataset reference with `id.rid`, `head.id`, `version.version`, name and branch. `POST /analyses/{rid}/metadata/refs` stores `{ rid: request.refId }`, not the request wrapper. batch reference lookup returns an array. path lookup returns node IDs, while `GET /refs/{rid}/nodes/{nodeId}/board` returns `{ snapshots }` with string node/change IDs and `boardType`, `boardState`, `boardViewState`.

set resolution returns the real schema from the dataset store. the starting board response contains its state and resolved set. dataset source lookup returns the initial dataset identifier. partitioning returns `{ partitionInfo: [] }` for these unpartitioned demo datasets.

starting-board job submission returns `{ main: { type: "jobSucceeded", jobSucceeded: { jobId } } }`. preview computation returns the job union directly. both run through the existing local SQL service. the starting board requests a count; the data table requests rows, capped at 1,000. the result stream uses `application/octet-stream` and contains a JSON `tablev2` with `columns`, `columnTypes`, column-major `results` and `resultSize`. returning JSON content type makes the client decode the body before its stream reader can read it.

headless Playwright verified the real orders starting board and data table: 24 rows, seven columns, including delivered, shipped, returned and cancelled orders. the screenshot is `/tmp/contour-app/orders.png`. schema and table rendering no longer throw TypeErrors. Compass dataset metadata also needs non-null alias/classification and branch decorations. project context returns `directlyInProject` and `importedInProject` arrays.

a dataset set description is `<rid>:<branch>` and the root scan reads that branch (see branches and overrides below). job results are scoped to their owning reference and the store retains at most 100 results.

## validation and limits

`bun test server/test/contour.test.ts` checks real orders, count results, column types, unsupported transformations, result ownership and competing lock sessions. `npx biome lint` passes for the changed service files and test.

parameters use an array. parameter creation, update and removal persist within the server process. metadata setters return the updated analysis because the client reads the returned document. Settings and Dashboard preview open, and dashboard content creation is covered below. path transformations, sorting, filters, joins, charts, export and summary statistics still need handlers. dataset freshness polling and the comments websocket remain unimplemented.

`bun scripts/contour-app/smoke.ts` passed against port 5447. it creates an analysis through the save dialog, visits Recents/Favorites, Settings, Parameters and Dashboard preview, selects orders through the dataset picker, and asserts that real rows render. it writes screenshots under `/tmp/contour-app/` and closes Chromium in a finally block. the parameter API write survives a browser reload.

## port to current main

ported the missing handlers from `swarm/contour-app`. kept main's Compass operations and extended its existing `childNameValid` resolver with empty-name and slash checks. the client in `88c51e3036da6a550bbdd8d8979b474f375bacc017f87297cc82ddee74bc7c3a.js` spreads `enabledBoards` and reads the creation result as an analysis identifier. the creation smoke test now expects `{ rid }`. Conjure error parameters remain an object.

headless Playwright reproduced the startup error before the port and verified analysis creation, dashboard preview, settings, and the orders table after it. the landing page has no console errors. opening an analysis still logs the known comments WebSocket failure, and parameters still have no visible entries. both gaps are in `docs/todo.md`.

`bun test server/test` passes all 282 tests. `npx biome lint` passes for all five changed TypeScript files.

## query planner

`/workspace/contour` and every path below it redirect to `/workspace/contour-app`. Contour no longer reads rows in JavaScript. A board chain compiles into a plan from `server/query/plan.ts` and runs on whichever engine holds the dataset, so the same path works on a CSV dataset in DuckDB and on the 120 million row `twitter.tweets` table in ClickHouse.

A set description is still `{ type: "fossantirPlan", plan: { root, ops }, columns }`. `ops` is the list of filter and pivot boards that apply to the root dataset. `server/lib/contour-engine.ts` compiles it into a plan on every request, so parameter values can change between requests without changing the description. Column metadata for a child set comes from the compiled plan, not from running it.

Parameters arrive as `parameterMap.parameters` on `submit-on-board` and `parameters.parameters` on `compute-from-board`. A term `{ type: "simple", parameterId }` resolves to the value in that map, and a list value expands to several terms. A parameter without a value makes its filter pass every row. `boardStateOverrides` on `submit-on-board` replaces the stored state of the nodes it names.

### filters

`server/lib/contour-expr.ts` turns a filter group into a plan expression. `ALL` is `and`, `ANY` is `or`, and `inverted` wraps the result in `not`.

| filter | behavior |
| --- | --- |
| `alpha-filter` | exact match on any term, case sensitive or not. `contains` matches a substring. `wildcard` turns `*` and `?` into a regular expression anchored to the whole value, or unanchored when `contains` is set, and `isWildcardEscapeEnabled` lets a backslash escape them. |
| `regex-filter` | the regular expression may match anywhere in the value, like Spark `rlike`. `isCaseSensitive: false` ignores case. SQLite connections register a local `fossantir_regexp_like` function before running the query, so they support the same server-side filter shape. |
| `numeric-filter-v2`, `numeric-range-filter` | the six comparisons against one or more terms. `NOT_EQUAL` with several terms excludes all of them. |
| `null-filter` | `removeNull` keeps non-null rows. `treatEmptyStringAsNull` also drops empty strings. |
| `date-filter` | `ON`, `AFTER` (on or after), `AFTER_EXCLUSIVE`, `BEFORE` (on or before), `BEFORE_EXCLUSIVE` and `BETWEEN` (inclusive). A date-only value covers the whole day in the time zone of the filter's `TimeBucketColumnInfoV1` column, or UTC. A value with a time is an exact instant. |

### pivots

A pivot compiles to one grouped aggregate. A column aggregate does not change the plan shape: the distinct column values are read first (at most 200 combinations, cached for 30 seconds), then each combination becomes a conditional metric such as `sum(CASE WHEN quantity = 2 THEN unit_price END)`. Result columns keep the old names, `[row]` for row aggregates and `[2, sum_of_unit_price]` or `[count]` for metrics. A pivot used as the parent of a chart is just that plan, so the chart's aggregate runs as an outer query.

`submit-on-board` returns one job per result key the client asks for:

| key | when | content |
| --- | --- | --- |
| `main` | always | rows grouped by the row aggregates, wide over the column values |
| `total` | grand totals on or percent of column totals, with row aggregates | one row of the same metrics, no grouping |
| `histogram` | row totals on or percent of row totals, with column aggregates | the rows with each metric computed without column values, named `[metric]` |
| `histogramTotal` | both of the above | one row of `[metric]` columns |
| `subtotals_i` | row subtotals on | grouped by the first `i + 1` row aggregates. The client fills the missing row columns itself. |
| `histogramSubtotals_i` | row subtotals and the histogram | same grouping as `subtotals_i` with `[metric]` columns |

`PERCENT_NULL` with column values is the average of 100 for null rows and 0 for the others among the rows of that column combination (null when the combination has no rows).

### chart groupings and aggregates

`compute-custom` evaluates the description tree with `parentPlaceholder`, `aggregate`, `orderBy`, `limit` and `selectColumns` nodes. Group-by columns can be basic, aliased, `TimeBucketColumnInfoV1` or `NumericRangeBucketColumnInfoV1`.

- Period time buckets (`SECOND` through `YEAR`, `WEEK` starting Sunday, `WEEK_STARTING_MONDAY`) return the bucket start as epoch milliseconds, computed in the column's `timeZone`. Ordinal buckets (`HOUR_OF_DAY`, `DAY_OF_WEEK` with Monday as 1, `DAY_OF_MONTH`, `DAY_OF_YEAR`, `WEEK_OF_YEAR` as the ISO week, `MONTH_OF_YEAR`) return the number. SQLite connections register local `fossantir_time_bucket` and `fossantir_time_part` functions that use `Intl.DateTimeFormat`, so custom IANA time zones are honored there too.
- Numeric buckets use `(max - min) / numBuckets` as the width, starting at `min`, and return the bucket's lower bound. When the request has no `min` or `max`, one query reads them from the parent set.
- Aggregates: `COUNT` counts non-null values of a column or all rows without one, `COUNT_DISTINCT` is exact, `APPROXIMATE_COUNT_DISTINCT` uses the engine's approximate function, plus `SUM`, `MEAN`, `MIN`, `MAX`, `MEDIAN`, `STDEV`, `VARIANCE`, `NULL_COUNT` and `PERCENT_NULL`. Results come back sorted by the group-by columns.

A query that fails on the engine returns a 400 `Default:InvalidArgument` with the engine's message instead of an empty result.

### measured

Against a ClickHouse table of about 120.5 million tweets: the starting board count takes 0.3 s. A filter on three languages and `created_at` after 2026-10-01, pivoted by language with count and sum of likes plus a grand total, takes 1.5 s. A daily chart of one month of tweets takes 1.0 s in UTC and 0.4 s in New York. A case-insensitive `\bbitcoin\b` regex over `body` takes 10 to 12 s because it scans every row.

## persistence and unsupported boards

analyses, dashboards and paths (refs with their nodes) are stored in the `kv` table under `contour/state` and loaded when the service starts, so they survive a server restart. before this they lived only in process memory while the Compass resource stayed in postgres, which left analyses that listed in Recents but returned 404 when opened. every non-GET request that is not a 404 rewrites the snapshot.

`remove-columns`, `rename-column`, the `table` board's remove and rename transforms, and all 17 transform, aggregation and join boards (`sort-columns`, `rank-filter`, `expression`, `group-by`, `curated-join` / `enrichment` / `link`, `join-rows`, `join-columns`, `set-math`, `unpivot`, `convert-types`, `find-and-replace`, `parse-date`, `split-column`, `combine-columns`, `duplicate-columns`, `reorder-columns`, `column-editor`) compile into the query planner and evaluate against the underlying dataset. viewers (`starting`, `table`, `summary`, `chart`, `distribution`, `heatmap`, `histogram`, `timeseries`, `grid`, `markdown`, `regression`) and boards whose state has nothing configured yet pass the parent through as their output set. `submit-on-board` for a configured histogram, timeseries, grid or distribution board answers with the aggregated keys its chart reads (see below). any unknown board type with a configured state still fails with a 400 `Default:InvalidArgument` that names the board.

copying an analysis clones its paths, parameters and dashboard, so editing the copy no longer changes the original. the copy endpoint reads the new rid from `analysisRid` as well as `newAnalysisRid`.

renaming from the File menu goes through the `UpdateResourceName` GraphQL mutation. `renameResource` only knew Quiver and Vertex resources and answered `INVALID_NAME` for everything else, so the client showed "contains characters that cannot be used in file names" for any name. it now renames any Compass resource, rejecting empty names, slashes and sibling collisions.

parameters created in the panel are listed again after a reload. the earlier note that the panel showed an empty state no longer applies.

## duplicate, trash, dashboards (r3 contour-app-1)

- Duplicate file: the client sends `POST /analyses/{rid}/copy` with `{"refsToCopy":null}` and no name, reads `newAnalysisId.rid` from the response, then calls `renameAnalysis` and navigates to the copy in edit mode. the handler used to answer with the bare analysis, so `newAnalysisId` was undefined and the client stayed on the original. it now answers `{newAnalysisId, analysis}` and keeps the copy in the source's Compass folder (without a parent no Compass resource existed and the overview page crashed in `maybeRenderSaveButton`).
- `renameAnalysis` is `PUT /analyses/{rid}/metadata/name` with a raw, non-JSON text body under a JSON content type. the handler now reads the text, so the copy takes the name the client picks (`New Analysis - <timestamp>`).
- copied dashboards point their board cells at the copied refs, so editing the copy's paths no longer changes what the original dashboard shows.
- the lock acquire response carries `sessionId` and `hasSubscriber`, which the client compares with its own session.
- Move to trash works end to end: the `TrashDialogTrashResourcesMutation` confirm dialog trashes the resource and the reopened analysis shows "In trash".
- dashboard content creation works: "Add to dashboard" on a board saves a board cell and a tab row through `POST /dashboard/{rid}/session/{sessionId}`, the cell survives a reload and the Dashboard tab renders it ("Board not fully configured" for an unconfigured histogram, as in the client).
- every board in the Visualize and Filter menus inserts and renders except Expression: distribution, heatmap, histogram, pivot-table, table, chart, grid, timeseries, group-by, Sort and limit. the earlier Pivot Table failure was viewport clipping in the probe, not a chunk.

## column editor and viewer results (r5 contour-app-1)

- the client inserts a Column Editor with no `boardState` (`getInitialBoardState` is undefined for it), but `ColumnEditorBoard` reads `boardState.existingColumns`. inserting `column-editor` without a state now stores `{"@type":"ColumnEditorBoardStateV4", existingColumns: <parent columns>, newColumns: [], selectDistinct: false}`, so the board renders "Add new column" and the existing column list.
- the engine's `column-editor` op computes `newColumns` first, then keeps only the parent columns still listed in `existingColumns` (plus the new ones), and `selectDistinct: true` groups by every remaining column. toggling a column off in the UI drops it from the result.
- `submit-on-board` used to answer every viewer with the raw parent rows under `main`. the chart code reads aggregated, aliased columns, so the boards showed an empty axis (histogram, grid), stayed on "Loading results" (timeseries, which needs `single` or `multi`) or failed with "There was a problem rendering the board" (distribution). `viewerResults` in `server/lib/contour-engine.ts` now answers with:

| board | keys | columns |
| --- | --- | --- |
| `histogram` (`groupBy` set) | `main`, plus `total` when `displayType` is null or `PERCENT` | `latitude_alias_groupby`, `latitude_alias_aggregate` (`aggregateType` over `aggregate`); `total` is one row holding the overall aggregate |
| `timeseries` (`timeColumn` set) | `single` when `includeOverall` is set or there is no `seriesColumn`, otherwise `multi` | `latitude_alias_x` (epoch ms of the `timeBucket` start in `timezone`, default UTC), `latitude_alias_series` (multi only), `latitude_alias_y` (`valueColumnAggregate` over `valueColumn`) |
| `grid` (`xColumn` and `yColumn` set) | `main` | `latitude_alias_xcolumn`, `latitude_alias_ycolumn`, `latitude_alias_value` |
| `heatmap` (`latitudeColumn` and `longitudeColumn`, or `geohashColumn`, set) | `main` | `latitude_alias_geohash` is a 5-character geohash packed as a base-32 integer (the client turns it back into a string with `toString` over `0123456789bcdefghjkmnpqrstuvwxyz`), `latitude_alias_value` is `valueColumnAggregate` over `valueColumn`, COUNT by default |
| `distribution` (`bucketColumn` set) | `main` | `x` holds `{lowerBound, upperBound}` objects for `numBuckets` equal-width buckets from min to max (the max value falls into the last bucket, and empty buckets are left out), `y` is the aggregate |

  a browser pass drew all four charts on canvas with no page errors. the query planner has a `geohash` expression (`server/query/sql.ts`) that interleaves the longitude and latitude bit indexes into the packed integer in SQL, and rows outside the valid range get a null key and drop out. a `geohashColumn` of strings is grouped as is and packed on the server. the seeded `stores` dataset (Samples folder) has 12 store locations with `latitude`, `longitude` and `revenue` for checking it.
- every Filter, Visualize, Join, Transform and Edit columns board was re-inserted in a browser pass. all render their editor; Expression still stops on the missing chunk.

## client gaps

these live in the shipped bundles and cannot be fixed on the server.

- Expression board: chunk 84717 (`119833c5194417a0e3caa51fd184feefcd851a5bfd2ef3fee64959c2cae467ec.js`) is not in the corpus. the server answers it from `patches/contour-expression-board.js`, which registers module 414469 (`SavedExpressionBoard`) as a lazy wrapper over the same board in the render-plugin chunks (`5c5ca014…`, module 26750, chunks 6485 and 8838). it takes the render plugin's webpack runtime from a probe push on `foundryContourRenderPluginJsonpFunction`. the board opens with Library and Editor tabs, accepts an expression, and Apply adds the column to the path result. `GET /preferences/expression-functions` returns `{ name, numArgs, returnType, documentation }` descriptors, which the editor's autocomplete requires; the earlier list of plain strings crashed it with `toLowerCase` of undefined. `numArgs` is 1 for the unary functions and -1 (variadic) for the rest, and `returnType` is a coarse guess from the function name.
- File > Move... and File > Share... load chunks 13673 (`a3515729bdf7fb207fd244211b8623a5ef8371cab28c764f59275869f4498426.js`) and 61959 (`38e746ebc750414ae5d0978e44be36721bb037e8e23bc84af8be06f8405a53ec.js`), which are not in the corpus. the server answers both from `patches/contour-move-dialog.js` and `patches/contour-share-dialog.js` through `bundleAliases`. each patch registers the donor modules (`MoveResourceDialogContent` 256675 from the Compass chunk `edde4759…`, `HelperContents` 838598 from the Approvals chunk `4db05634…`) plus their dependency closure that the contour page does not already load, under fresh string ids (`p<id>_<n>`) so donor ids from other webpack apps never collide with the contour app's own modules. react and the shared modules the contour page already has are reused, otherwise the donor gets a second react-redux context and crashes. moving an analysis into `datasets` through the dialog updates its path; Share shows the Access panel with the direct role grants. the Share Activity tab still 404s on an unrelated missing chunk (`9654dbc2…`).
## branches and overrides
a path root on any dataset branch computes against that branch. `server/lib/contour-data.ts` resolves the branch through the `parentBranchId` chain: a branch with its own committed transaction reads its own files and schema, and a branch with none reads the nearest ancestor that has one, matching how a fresh branch starts as a copy of its parent. an unknown branch is a 404 `Contour:DatasetViewNotFound` on `POST /refs`. the scan plan node carries an optional `branch`, which the local DuckDB source uses instead of the default `master`. remote connection datasets (ClickHouse, postgres, sqlite) have no branches and ignore it.
`boardStateOverrides` replaces the stored state of the named nodes on every computation route: `submit-on-board`, `compute-custom`, `compute-from-board`, `get-resolved-set`, `resolve-set` and the set description routes. the v2 client sends them wrapped as `computationOverrides: { boardStateOverrides, parameterMap }`, and the handlers read both the wrapped and the flat shape. an override on a disabled board (`isDisabled: true`) skips it. overrides also apply to a path referenced by `refRid` as a set root.
`bun test server/test/contour.test.ts` covers branch roots, empty child branches, unknown branches and overrides on submit, compute and resolve.
