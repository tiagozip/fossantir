# quiver api

`server/services/quiver.ts` implements analysis creation, saved revisions, draft states, user configuration, and analysis names. it stores data in the postgres kv store under `quiver/data`. startup registers saved analyses in Compass again.

## client contracts

- `POST /quiver/api/user-configuration-service/v1/getUserConfiguration` accepts `configType` of `USER_PREFERENCES` or `ANALYSIS_SETTINGS`. the response has an optional `userSettings` containing the serialized configuration, including its `entity`. absent settings are valid defaults. `setUserConfiguration` stores the request's `configuration` and returns 204.
- `POST /quiver/api/analysis/v1/create` and `create-autosaved` accept an opaque JSON string in `value`, an optional previous state, and a parent or context rid. they return `{ rid, stateId }`. the missing identifiers caused the original creation failure, not absent user settings.
- `POST /quiver/api/state/v1` saves a draft and returns the complete state, including `id`. drafts do not replace the saved analysis revision. `GET /quiver/api/state/v1/{id}` returns `{ id, analysisRid, value, prevKey, readTimestamp, version }`.
- `POST /quiver/api/analysis/v1/update/{rid}` creates a saved revision and returns `{ rid, stateId }`. `getTranslatedAnalysis/{rid}` returns `{ stateValue }` for the latest saved revision. serialized client state is preserved without changing its charts, entity graph, or layout.
- `analysisHistory/{rid}` returns `{ history }` with `stateKey`, `version`, `timestamp`, and `userId`. `version` selects the newest permitted revision and `size` limits the result. `access/{rid}` returns local write permission.
- `POST /compass/api/resources/{analysisRid}/name` stores the name in the same file. the Quiver resource handler only handles Quiver analysis identifiers.
- the GraphQL `refreshQuiverAnalysisSession` field returns an array. this local implementation returns the current user and a timestamp.

bundle `00fc7064…js` declares the Conjure paths. `10e068b4…js` reads `userSettings.entity`; `d01a500e…js` contains analysis persistence and reads `rid` and `stateId`; `754d9c51…js` contains the create dialog and session list. the original creation error was `Cannot update analysis with null analysisKey or currentPersistedKey` at `d01a500e…js:1:382252`.

## orders charts

orders now declares `ordered_at` as a timestamp. object-set responses serialize timestamps as epoch-millisecond strings, as required by `707c82a9…js:1:68604`. object-set aggregation accepts date intervals and returns timestamp bucket keys. UTC day bucketing combines orders on the same date.

create a Quiver Analysis, add the Order object type, and use its Visualize menu. create a Bar chart with Status as Group by and Count as Metric. create a Line chart with Ordered at as Group by, Day as Bucketing, UTC as Time zone, and Count as Metric. Save persists both charts. reopen `/workspace/quiver/views/main?analysis={rid}` to load the saved revision; adding `&state={id}` opens a particular state.

`scripts/quiver/verify.mjs` exercises this flow with `chromium.launch()` on port 5580. set `PLAYWRIGHT_MODULE` to an installed Playwright package if it is outside normal module resolution. screenshots and the response report are written under `/tmp/fossantir-quiver-verification`, or `QUIVER_VERIFY_OUTPUT` when set. the script asserts actual client aggregation responses and rejects unexpected console errors after reopening.

verified 24 orders across 21 populated UTC dates. October 2, 3, and 7 each have two orders. status totals are 15 delivered, 3 shipped, 3 placed, 2 cancelled, and 1 returned. creation, naming, both chart configurations, save, reopen, and reopen after a server restart work. `bun test server/test/quiver.test.ts` covers revisions, persisted configuration and names, invalid requests, daily counts, status counts, and writeback batch lookup.

## time zones

object-set date bucketing reads `timeZone` (`{type:"timeZoneId", timeZoneId}`, `utc` or `local`) or the flat `timeZoneId` string from the date bucketing. `local` resolves to the server's IANA zone. intervals of 1 year, month, week (Monday start), day, hour, minute or second compile to `timeBucket(col, unit, tz)` on the planner and return the epoch millisecond start of the bucket in that zone, so a New York daily chart has keys at local midnight. intervals above 1 in a non-UTC zone are grouped at the 1-unit grain, then folded into buckets aligned on the zone's civil clock (epoch-aligned for second to week, month-index aligned for month and year), and each bucket's key and range are converted back to instants with the zone's offset at that time. UTC keeps epoch-aligned buckets. up to 20,000 date buckets are returned. a daily Tweet count over about 144M rows returns 6,272 buckets in about 2 s in UTC and in America/New_York.

## remaining limits

- before Group by is selected, the unmodified chart editor logs `Select group by to continue` and sometimes `SetResolvedGlobalSettingsAction could not find target entity`. these disappear once the chart is configured.
- the default chart is created by the client with `dimension: undefined` (`createDefault` in `10e068b4…js`). no server response fills it in, and the server has no hook for it. the second message comes from the client creating its default global settings entity before the server answers the settings request. both are client-side, so they stay in the Not possible section of `docs/todo.md`.
- translated analysis and state reads accept the client's empty `constraints` array and return the stored state under `stateValue`. `saveTranslatedState/{stateId}` now validates and stores a translated draft without replacing the saved analysis revision, which is enough for the captured client contracts. collaborative editing is presence-only: both the Conjure `analysis/v1/session/{analysisRid}` route and the GraphQL `refreshQuiverAnalysisSession` mutation refresh a per-analysis active-user list for the local process. concurrent saves are merged on the server, as described in the next section.

## concurrent edits

the bundles have no Yjs or live operation channel. the AnalysisService in `00fc7064…js` only has state, access, create, create-autosaved, update, getTranslatedAnalysis, analysisHistory and session. presence (`754d9c51…js`) tells users "Saving may override another user's changes". the client sends its last persisted key as `prevStateId`/`prevKey` on every draft and save, and keeps the `stateId` it gets back. it never re-fetches the saved value. instead, it polls `analysisHistory {size:1}` every 10 s and shows "You are viewing an old version of the analysis" with a "Load latest version" button when the latest `stateKey` differs from its `lastSavedStateKey`.

`update/{rid}` uses that contract to merge concurrent saves (`server/services/quiver-merge.ts`). it walks `prevKey` back to the first saved revision in `analysis.history`. if that revision is not the current head, another user saved in the meantime. the save is still stored as-is, and a merged revision (`prevKey` = the incoming save, version + 1) becomes the analysis head. the response still returns the caller's own `stateId`, so the client's state stays consistent. both tabs then get the stale banner, and loading the latest version shows the merged analysis.

the merge is a three-way JSON merge of base, head and incoming:
- objects merge key by key. an entity or field changed on only one side keeps that change, and a key deleted on one side and untouched on the other is deleted.
- if both sides change the same field to different values, the incoming save wins.
- arrays of ids, or of objects with `id`, `i` or `key`, merge by identity. other arrays take the incoming value.
- counters (`*Count`, `*Counter`, `idCountMap`) that both sides incremented add both increments.
- each entity's `children.identifierMap.map` is rebuilt by rid. if two users created different charts under the same letter, the head's chart gets the next free letter (`A…Z, AA…`), and `globalIdentifierCount` is raised to cover it.
- a node the head added in `graphEntity.*.nodeLocations` that collides with another node's position is moved down by 160 px.
- `stateHistory` comes from the incoming save.

`bun test server/test/quiver-merge.test.ts` covers the identifier sequence, concurrent chart additions, deletion against edit, same-field conflicts, and the service flow: two drafts from one base, two saves, merged head, `analysisHistory`, and a later sequential save that does not merge. `scripts/quiver/verify-concurrent.mjs` (`QUIVER_VERIFY_BASE`, `QUIVER_VERIFY_PASSWORD`, `PLAYWRIGHT_MODULE`) runs three headless browser contexts. users A and B open the same saved analysis. A saves a Status bar chart, then B saves an Ordered at line chart. before the merge, a third context reopened only the line chart (`{"bar":0,"line":1}`). now it shows both. A and B both get the stale banner. A adds a Customer chart from the stale tab, and B's "Load latest version" shows all three charts with their 24-order counts. the run had no stubs and no non-aborted failed requests. the only console errors were the known pre-Group-by messages listed above.

this is merge on save, not live co-editing. other users' edits only show up after "Load latest version", because the client has no push channel and does not apply the merged value from the save response. that part needs a client change.

## port verification

ported `todo/quiver-flow` onto current main without replacing newer handlers. headless Chromium reproduced the missing analysis identifiers before the port. on port 5580, creation, status bars, daily UTC counts, save, reopen, and reopen after restarting the server passed. both saved charts reopened without console errors, including the comments WebSocket connection fixed on main. screenshots and aggregation responses are in `/tmp/fossantir-quiver-verification`.

`bun test server/test` passed all 350 tests. `npx biome lint` on the nine changed JavaScript and TypeScript files completed without errors, with 23 existing warnings and two import-style notices.

## re-port of todo/re-port-quiver

merged the missing changes into main's handlers and kept `quiver.json`, `FOSSANTIR_QUIVER_DATA_PATH`, configuration envelopes, request validation, and the existing chart support. main already had analysis creation, draft persistence, type-group search, language-model defaults, and the comments WebSocket fix. the obsolete create-dialog task was already absent from `docs/todo.md`.

artifact creation returns `{ id }`, publication returns `{ version }`, and version metadata stores `analysisVersion`. headers and published values now persist in the same file as analyses and register their Compass resources after restart. bundle `c6f01f193e885f3d880631aadef9492884f440ffae2cf3cc2b73a7574bb9de21.js` declares the artifact creation, publication and metadata routes. translated state reads return `{ stateValue }`. GraphQL renaming uses the persisted analysis-name helper, and the Quiver model-selector query has a hash-specific definition. range filters and ontology search pagination, sorting and display-name clauses were also ported.

on port 5623, headless Playwright with `chromium.launch()` reproduced the artifact creation stub returning `{}` before the port. after the port, it returned an artifact identifier. the orders status and UTC daily charts saved and reopened with correct counts and zero console errors. the dashboard editor also created and published version 1 through the client, read it back, and stored its analysis-version metadata without console errors. browser artifacts are under `/tmp/quiver-r3`. the server ran with the chunk fetch enabled; no bundle or HAR files were edited or staged.

all 356 tests pass. the added checks cover range filtering, dashboard publication, and artifact values and metadata after a fresh process. `npx biome lint` on all five changed TypeScript files has no errors, with 23 warnings and two notices.
