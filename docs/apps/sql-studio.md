# sql-studio

SQL Studio runs at `/workspace/sql-studio`. its backend is `server/services/sql-studio.ts`, with query execution in `foundry-sql-server.ts` and a small dispatch hook in `graphql-gateway.ts`.

## query execution

`POST /foundry-sql-server/api/sql-endpoint/v1/queries/query` accepts the client's `querySpec` and `executionParams`. synchronous results include `sync.result`, a base64 Arrow IPC stream, and `sync.queryStructure.inputs`. each input is a `tableLike` union with `value.rid` and `value.branchId`. the JSON rows remain available for existing callers.

asynchronous results include a query handle and the same query structure. `/queries/status` returns a ready union with `tickets`; `/queries/stream` returns binary Arrow IPC. the package manifest installs `apache-arrow` for encoding. run `bun install` before starting the server.

`GET /user-history?limit=50&pageToken=...` returns `{history: [{sql, timestamp}], nextPageToken}`. the list retains the last 500 successful executions and persists them in Postgres (`kv` namespace `foundry-sql-server`, key `user-history`). dry-run validation does not add history entries. SQL syntax errors include Conjure error fields and a user-facing message.

## worksheets

GraphQL operations handled by name:

- `SqlWorksheetSelectScratchWorksheetQuery` returns a page of private worksheets.
- `SqlWorksheetSelectWorksheetQuery` returns project worksheets through `recents[].recent.resource`.
- `SqlStudioWorksheetQuery` returns worksheet metadata, the latest version, requested version and staging content.
- `CreateSqlWorksheetMutation` and the creation variant of `SaveSqlWorksheetMutation` create worksheets.
- `WorksheetUpdateMutation` writes staging content. `CommitSqlWorksheetMutation` appends a version and clears staging.
- `RenamePrivateWorksheetMutation`, `UpdateSqlWorksheetNameMutation` and `RenameCompassWorksheetMutation` change names.
- the project-save variant of `SaveSqlWorksheetMutation` sets the folder and name.
- `SqlWorksheetVersionsQuery` returns committed versions in reverse order.
- `UseSqlEndpointReservedKeywordsQuery` returns metadata objects with keyword arrays.

new worksheet RIDs use `ri.foundry-sql-server.main.worksheet.<uuid>`, which matches the picker's service and type filter. worksheet responses use the `SqlWorksheet` typename and stable `_id` values. each version has `id`, `sequenceId`, `content`, `displayName` and `created.time`. private worksheets have `scratchMetadataV2` and null project metadata. project worksheets have resource metadata with a path, ancestors, icon and link permissions.

`DELETE /foundry-sql-server/api/worksheets/scratch/bulk?worksheetRids=...` deletes private worksheets. project worksheets are excluded from this endpoint.

worksheet records persist in `server/data/sql-studio.sqlite`, which git ignores. `FOSSANTIR_SQL_STUDIO_DB` selects another database file. private scratch worksheets and uncommitted staging are scoped to `currentUser().id`, and worksheet versions and staging isolate Foundry branches via the GraphQL `branch` variable (`DEFAULT` or branch RID).

## shared fixes

resource search now honors `filter.inRids`. without that filter, the referenced-dataset list showed airports for a query over flights. `ResourceMetadata.childNameValid` now checks nonempty names, slashes and existing sibling names. a missing value made the save dialog report that the user lacked permission. Compass resource decoration now returns collection and tag arrays; the worksheet picker dereferences `namedCollections.length` when rendering its filters.

31 SQL Studio query definitions were added from the local client bundle. the worksheet dispatcher distinguishes the two `SaveSqlWorksheetMutation` contracts through their variables. the client also sends the same hash for its scratch and recent worksheet queries, so those handlers use the operation name.

## verification and limits

headless Chromium on port 6229 loaded `/workspace/sql-studio`, rendered the scratch editor, ran flight and scalar queries, opened settings/help/history/AIP panels, saved private worksheets, saved project worksheets into Samples, reloaded saved worksheet routes, and verified that worksheet content survived reload. the project save dialog used the Browse tree, name validation and a created project worksheet recent. no page errors or console errors occurred; expected Blueprint/Apollo warnings and GraphQL HTTP subscription warnings remain.

headless Chromium on port 5202 rendered flight rows, filtered and sorted results, charts, query history, private worksheet creation, rename, version previews project saves, the project worksheet list, private deletion, dataset search, schema previews, project pinning and the settings menu. worksheet data survived a server restart. screenshots were written to `/tmp/sql-studio-results.png` and `/tmp/sql-studio-project.png`.

`bun test server/test/sql-studio.test.ts server/test/dataset.smoke.test.ts` checks Arrow decoding, asynchronous tickets, history pagination, dry-run exclusion, error messages and the existing dataset endpoints.

SQL uses the existing DuckDB/local-connection executor, not the complete Spark dialect. project worksheets register in the shared resource store at save time and on startup, so the browser can search them by name and find them in their folder. the branch picker receives a concrete `Main` branch mapped to the local ontology default branch and `master` dataset branch, but branch switching is display-only. query history is lost on restart. ontology SQL, function publishing and AIP execution are blocked on separate engines: there is no ontology SQL planner/index, no function publishing runtime, and no AIP execution backend for SQL Studio to call. query history persists across restarts in Postgres.

this worktree started without the parent checkout's SQL Studio shell and on-demand bundle loader. testing used local copies of that existing infrastructure. those copies are not part of the backend commits. the parent checkout already has them.

## port to current main

ported the missing `swarm/sql-studio` handlers, Arrow dependency and regression tests. main already contains all query definitions added by that branch. the gateway keeps its existing permission handling and extends its single `childNameValid` resolver to reject empty names and slashes.

before the port, a flight query at `/workspace/sql-studio` failed with `Cannot read properties of undefined (reading 'inputs')`. the local client bundles `982a3f82...js` and `8f9fa7dc...js` read `queryStructure`; `c6f01f19...js` declares the query, status and binary stream endpoints. after the port, headless Playwright using `chromium.launch()` on port 5442 rendered the filtered results in descending order, BOS with 45 minutes and JFK with 12 minutes. no page errors or console errors occurred. the screenshot is `/tmp/sql-studio-port-results.png`.

all 286 tests in `bun test server/test` pass. `npx biome lint` passes on the changed TypeScript files. there was no SQL Studio port item in `docs/todo.md` to remove; its general swarm merge item still covers other branches. ontology SQL, function publishing and AIP execution remain unimplemented.

## re-port onto current main

re-applied the missing SQL execution, worksheet persistence, resource lookup and dependency changes from `todo/port-sql-studio`. retained main's Compass collection arrays, permission checks, save-name validation and newer gateway handlers without duplicate declarations. no SQL Studio item existed in `docs/todo.md` to remove.

headless Playwright with `chromium.launch()` on port 5504 reproduced the flight query failure before the port: `Cannot read properties of undefined (reading 'inputs')`. the captured client requests Arrow data and reads `queryStructure.inputs`; the endpoint contract is in `c6f01f19...js` and the consumers are in `982a3f82...js` and `8f9fa7dc...js`. after restarting the server, the query renders its table without page or console errors.

full-suite verification also exposed the recorded Contour malformed-description failure and a result stream owner mismatch. the shared Contour routes now return 400 for a description with no source and reject a stream request for another owner. these fixes preserve the existing regression assertions.

verification on this worktree passes all 317 tests in `bun test server/test`. `npx biome lint` exits successfully on changed code and package files, with eight existing `noExplicitAny` warnings in the Contour routes. the browser screenshot at `/tmp/fossantir-sql-check/results.png` shows BOS with 45 minutes followed by JFK with 12 minutes. ontology SQL, function publishing and AIP execution remain unimplemented.

## third port verification

ported every missing change from `todo/re-port-sql-studio` while retaining main's newer gateway resolvers, resource types, name validation and Contour computation handlers. the new package manifest also declares main's existing Notepad dependencies, `@slate-yjs/core`, `slate` and `yjs`, because adding a manifest disables the automatic dependency resolution used before this port.

headless Playwright with `chromium.launch()` on port 5621 reproduced `Cannot read properties of undefined (reading 'inputs')` before the port. the local bundles `c6f01f19...js`, `982a3f82...js` and `8f9fa7dc...js` confirm the query endpoint and query structure contract. after the port, the same filtered query displays BOS with 45 minutes followed by JFK with 12 minutes, without page or console errors. the screenshot is `/tmp/fossantir-sql-check/after-r3.png`.

all 353 tests in `bun test server/test` pass. `npx biome lint` passes on the changed code and package manifest with 10 existing warnings in the Contour routes. no SQL Studio task line existed in `docs/todo.md`; the two resolved Contour test entries were removed. ontology SQL, function publishing and AIP execution remain unimplemented.

## 2026-11-23 scope recheck

rechecked the remaining SQL Studio gap against the current server on port 6224 with headless Playwright `chromium.launch()` and an authenticated `POST /login/password` session. `/workspace/sql-studio` booted the scratch editor, worksheet lists and AIP entry point without page errors or console errors, and the server log emitted no `[stub]` lines for `/foundry-sql-server/api` during the load. the page landed on `/workspace/sql-studio/scratch-pad`, showed the query editor, private and project worksheet lists, and the AIP Assist entry. aborted GraphQL requests were client-side superseded fetches during render, not server failures. that confirms the remaining todo is not a missing SQL server route.

what remains is upstream engine work outside `foundry-sql-server`: ontology SQL still needs an ontology planner and index instead of dataset-table SQL, function publishing still needs a runtime and registry flow that SQL Studio can publish into, and AIP execution from SQL Studio still needs an execution backend for the AIP panel to call. those are separate service and engine additions, not a `foundry-sql-server` handler bug.
