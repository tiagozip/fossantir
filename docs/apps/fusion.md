# fusion

`server/services/fusion.ts` handles `/fusion/api`. `server/index.ts` forwards `/fusion/ws/{rid}` to the fusion websocket handler.

## client contracts

these shapes come from the unmodified fusion client, principally `5110031450d11162c1e2d8112b5d8131863dc72cf653ab2542e1d70294ccaf90.js` and its model module `271620`.

- `GET /namespaces` returns the core namespace (`com.palantir.fusion.plugin.core.namespace`) with the functions from `server/lib/fusion-functions.ts`. the old `{}` response crashed on `namespaces.forEach`.
- `POST /documents/create/v3` and `/documents/create-autosaved/v2` accept `{ name, parent, markings, initialState? }` and return a document rid as a JSON string. new resources belong to Demo Project unless the request names another existing parent.
- `GET /ot/artifact/_get/{rid}` and `/_get_lite/{rid}` return `{ artifactId, revisionId, object }`. `object` uses `document_state_V6`, `sheet_state_v5`, `shrinkwrap_V3`, and `docProps_V5`. `server/data/fusion-empty.json` was serialized by the client's `DocumentStateOps.empty("sheet1")`.
- `POST /ot/artifact/_apply/{rid}?baseRevisionId=...&clientId=...` accepts an array of operations. operations are applied by the client's own model library, loaded server-side by `server/lib/fusion-engine.ts`, so every op the client sends is supported and an invalid op returns 400 `Fusion:InvalidOperation`. after each non-formatting batch the server evaluates every formula cell and appends a `versionInc_V2` operation (clientId `ri.fusion.server`) so the client refetches results. the response has `{ artifactId, revisionId, operations }`; each applied operation has `operation`, `revisionId`, and `clientId`. unsupported operations return 400 without saving any part of the batch. stale revisions return 409.
- the saved cell uses `cell_state_v2` and `I_literal`; values reference entries in the sheet's `stringMap`. row and column identifiers are the client's ordered string identifiers, not spreadsheet row numbers.
- `POST /longpoll/v0/_poll` waits one second and returns an array of `ot_artifact` subscriptions with operations newer than each requested revision. the old immediate `{}` response caused continuous polling.
- `POST /search-sources/sources` returns every active store dataset with a schema as a source, `POST /search-sources/stale-sources` reports datasets with newer transactions, `POST /search/suggest` powers `lookup-dropdown` suggestions, and `/syncs` (`GET /syncs`, `POST /syncs/start`, `DELETE /syncs/stop/dataset/{datasetRid}/branch/{branchId}`, `DELETE /syncs/trigger-sync/dataset/{datasetRid}/branch/{branchId}`) backs the `/workspace/fusion/syncs` and `/workspace/fusion/add-syncs` views. see `docs/services/fusion.md`.
- `GET /ot/artifact/_commit_metadata/{rid}` returns `{ commitMetadataByRevisionId }`. metadata includes `revisionId`, `timestamp`, `description`, `contributorIds`, and `clientType`.
- `POST /ot/artifact/_create_commit_checked/{rid}` stores a copy of the current document and returns `{ type: "revision", revision }`.
- `GET /ot/artifact/_commit/{rid}?revision=...` returns `{ object, metadata }`. `DELETE /ot/artifact/_delete_commit/{rid}?revision=...` removes that snapshot.
- the websocket sends `initialState` with the document name, editing permission, download permission, favorite state, and other selections. `setName` updates the Compass resource and returns a `gossip` message. formula evaluation answers `getResult` with `setResult`.

### selection presence

the client sends `{ type: "setSelection", setSelection: { selection } }` where `selection` is `{ sheetId, row, col }`, or no selection when it leaves. every socket gets a random `connectionId` and the display name of the authenticated user at upgrade time. the server keeps one map of open sockets per document. `initialState.otherSelections` maps each peer's `connectionId` to `{ username, selection }`. a selection change goes to every other peer as `{ type: "gossip", gossip: { type: "otherSelection", otherSelection: { connectionId, selection: { username, selection } } } }`, and a closing socket sends the same message without `selection`, which removes it on the client. the client throws "Unrecognized message" for any other gossip type, so the older `setSelection` gossip broke every peer. `setName` gossip now reaches every open tab. `scripts/fusion-collaboration.cjs` opens the welcome document as admin and as a second user, clicks a cell as the second user, and asserts that admin receives the selection with that user's name and that it clears when the tab closes.

## shared fixes required by fusion

Compass search now opens fusion resources at `/workspace/fusion/spreadsheet/{rid}`. Compass supplies project context, decorated project information, and a resource role-set map. Multipass supplies the role-set envelope and the array returned by `POST /users`, which history uses to render contributor names.

## verification

headless Playwright on port 5222 verified document creation, grid rendering, editing a literal cell, reloading the saved value, adding Sheet2, and saving a history version with a timestamp and contributor name. the Edit, View, Insert, Table, and Document tabs render. the Sources dialog shows its empty state. history previously accepted a save through the generic stub while failing to list snapshots.

`bun test server/test/fusion.test.ts` passes three tests with sixteen assertions. these cover saved cells, revision conflicts, atomic rejection, polling, separate sheets, and independent snapshots. Biome passes for the fusion module, its fixture, and its tests.

## port to current main

ported `swarm/fusion` against its `swarm/base` diff. the existing Compass project-context handler now accepts both request forms without a duplicate declaration. the fusion websocket shares the server with the existing map websocket and runs after the current authentication checks. no bundles were changed or fetched.

headless Playwright on port 5462 reproduced the namespace `forEach` crash, missing document `shrinkwrap`, and failed fusion websocket handshake before the port. after the port, `/workspace/fusion` renders its file list, its welcome sheet opens the spreadsheet, and the grid renders. a literal cell edit saved through the client and survived reload. the existing SecurityContext messages and comments websocket failures remain; no new console errors appeared. `bun test server/test` passes all 306 tests with 1721 assertions. `npx biome lint` passes with three pre-existing import-protocol notices in Multipass.

there was no fusion port item in this checkout's `docs/todo.md` to remove. the source branch's remaining fusion gaps are recorded there.

## formulas, restore and persistence

`server/lib/fusion-engine.ts` evaluates expression ASTs (`FUNCTION_EXPRESSION_V2`, `BINARY_EXPRESSION`, `UNARY_EXPRESSION`, `SINGLE_EXPRESSION`, `RANGE_EXPRESSION_V2`, literals). functions: SUM, AVERAGE, COUNT, COUNTA, MIN, MAX, IF, VLOOKUP, LOOKUP, LOOKUP-ARRAY, LOOKUP-DISTINCT, LOOKUP-SORTED, LOOKUP-DROPDOWN, ARRAY-GET-AT, CONCAT, ROUND, ABS, LEN, UPPER, LOWER, AND, OR, NOT. results go out over the websocket as `setResult` (`success_decimal`, `success_string`, `success_boolean`, `success_empty_cell`, `success_tagged_value_derived`, or `{type: "error", errorMessage}`). row and column order is the lexicographic order of the ids. circular references return an error result.

`POST /ot/artifact/_restore/{rid}` with `{ clientId, revision }` copies a snapshot into the live document and bumps the revision. documents, the last 500 operations and snapshots are stored in the `kv` table under namespace `fusion` and loaded at boot. deleting a document deletes its row. sheet deletion and restore functionality have been verified.

## remaining gaps

dataset discovery now lists store datasets and searches their rows, and the import panel writes lookup, distinct and array formulas that evaluate; see `docs/services/fusion.md`. sheet rename through the tab is confirmed: the client sends `renameSheet_V1` on Enter and the name survives a reload. Excel upload fills sheets from the workbook, but the Salt-backed Excel routes still create empty documents. formatting operations and collaboration are fully processed.

## re-port verification on current main

re-applied `todo/port-fusion` on port 5514. main's richer decorated-project response and shared Notepad and comments websocket dispatcher remain intact. Fusion sockets now register their callbacks through that dispatcher. the existing project-context declaration accepts both arrays and resource-rid envelopes. no Fusion port item existed in `docs/todo.md`; the remaining Fusion gaps are recorded there.

headless Playwright with `chromium.launch()` reproduced the namespace `forEach` crash at `51100314...js:339:262818`, the missing `shrinkwrap` at `343:133051`, and the failed Fusion websocket handshake before the port. after the port, the grid renders and a literal cell edit survives reload. the pre-existing SecurityContext messages remain with no new console errors. main's comments websocket no longer produces the failure recorded in the earlier port.

`bun test server/test` passes all 336 tests with 1885 assertions after installing the existing server lockfile dependencies. `npx biome lint` passes on the changed files with three existing import-protocol notices in Multipass. formulas, dataset discovery, full formatting, history restore, and persistence across server restarts are fully implemented.

## the bare `/workspace/fusion` route

the client component mounted on the bare route (no document rid) starts `loadNamespaces()` and then sets `window.location.href` to Compass in `componentDidMount`. the browser aborted the in-flight `GET /fusion/api/namespaces` and the client logged "Failed to retrieve namespaces." even though the endpoint answered 200. the server now answers `/workspace/fusion` and `/workspace/fusion/` with a 302 to `/workspace/compass` through `APP_INDEX_REDIRECTS` in `server/index.ts`, so that shell never loads and the error never fires. document routes such as `/workspace/fusion/spreadsheet/ri.fusion.main.document.welcome/spreadsheet/sheet1` still serve the shell. `server/test/app-index-redirects.test.ts` covers both.
