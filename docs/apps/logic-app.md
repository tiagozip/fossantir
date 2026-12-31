# logic app

the original branch verification used the unmodified client at `http://localhost:5215/workspace/logic-app` with Playwright's headless shell.

the worktree was missing the Logic shell and on-demand chunk loader. testing temporarily used the existing `server/shells/logic-app.html` and `server/index.ts` from the main checkout. those files are not part of this change. the main checkout's `docs/guides/foundry-for-humans.md` supplied the app overview.

## fixed contracts

- the Logic variant of `SplashTableQuery`, hash `08fd50b9e712a93c05ecdc52e3be097f512faeeb5cd64dff9c7fbbf34294506f`, includes `searchResourcesV2.results`. the older query with the same name omitted it and crashed the home screen.
- `ResourceMetadata.childNameValid(name)` checks the parent folder, empty names, slashes and sibling collisions. returning null previously disabled Save with a permission error.
- creating a Logic file registers a `logic` resource in Compass. GraphQL returns the `Logic` typename, the Logic open URL and `isAipEnabled: true`. its default sandbox has no global branch.
- `POST /eddie/api/logic/create` returns the resource, initial sandbox and initial version. `POST /logic/get/by-rids` includes `mainSandbox` in each metadata entry.
- `GET /logic/{rid}/sandboxes/get/all` includes `backingBranch: "master"` for the default sandbox and its version id. the client uses this field to find the main branch.
- `GET /logic/{rid}/sandboxes/{id}/latest` includes `logic`, `display`, `tests`, `configuration`, `sandbox` and `version`. version attribution includes `user` and `time`; the history UI reads these fields rather than `userId` and `timestamp`.
- `GET /logic-work-state/{rid}/{sandbox}` returns null when there is no draft. POST stores `logicWorkState` and returns `stateVersion`. DELETE removes it.
- `POST /logic/{rid}/sandboxes/{id}/push` retains the submitted snapshot, display, tests and config for the new version. reading an older version retains its prior content.
- `POST /logic/transformations/all/v2` returns arrays for `allExpressionDefinitions`, `allLlmToolSpecDefinitions`, `allLogicalTypeDefinitions`, `allModelDefinitions` and `allTransformDefinitions`. the catalog now advertises the Variable, Use value, and LLM text completion transforms, and populates the model catalog with available language models. the expression, logical type and tool spec catalogs remain empty.
- `POST /eddie-logic-executor/api/telemetry/get-executions-page-for-function/{rid}/{functionId}` returns recorded executions from the store. `POST /telemetry/get-execution-details-batch` and debug messages endpoints return corresponding metadata.

contracts were read from `56a2e108d2b8e0b96ef866ba23a96214e93a9690cde6f0791d3cea06bf949dac.js` and the save dialog chunk `813719af083cd3c43e0da011f4d1faf2b5cfd2f72a1dea8430603fe0b57c7486.js`.

## verified

created `Order review logic` through the location dialog in Demo Project and opened its editor. visited Recents, Favorites and All, filtered All by `Order`, and reopened the file through its result link. Config, Preview, Bulk test, Usage and Versions render. Versions displays the saved timestamp and Runs displays the empty history message instead of an error.

screenshots from this session are `/tmp/logic-editor.png`, `/tmp/logic-runs.png` and `/tmp/logic-home-filter.png`.

`bun scripts/logic-app/check.ts` verifies creation, draft read/write/delete, version snapshots, history, main branch identification, timestamps and the empty execution list against port 5215. it creates one file named `Saved contract check`. biome passes on the changed service files and this check script.

## remaining gaps

logic files, versions, version content and drafts persist across restarts through the `kv` table (see [eddie](../services/eddie.md)). global branches give a Logic file an isolated sandbox that merges back into main, see "global branches" below. unknown resource reads still use the existing Eddie fallback behavior.

the text Variable, Use value, and LLM text completion blocks now supply outputs and support UI save, reload and preview execution. publishing and templates remain unimplemented. reference examples still show a loading error. sorting, rename, move, share and branch dialogs were not fully exercised.

a headless chromium pass on 2026-11-26 opened the Logic home, a Logic editor, the Share dialog, Open in AI FDE and the branch menu with the server logging stubbed calls. none were logged, so the earlier Compass file system id, linked items and Monocle monitored items stubs are gone. the Share dialog still requests the unfetchable chunk 61959.

## global branches

the branch menu in the editor header lists Main plus every global branch, and "Create new branch" opens the dialog that creates one. the flow, verified in headless chromium on 2026-11-26:

- the dialog loads `CreateBranchDialogQuery` and `SearchSpacesQuery`, and picking a space runs `OrganizationSelectionQuery`. that query reads `namespace.metadata.markings[].marking.organization.marking`, so the organization inside an `OrganizationMarking` now carries its own marking one level deep. before this the nested organization had no marking and the dialog crashed with "An unknown error occurred".
- Create sends `CreateFoundryBranchMutationV2WithRoleGrants`, and the client navigates to `/sandbox/{globalBranchRid}`.
- `globalBranchDropdownSearchByCreatedAtDescending` returns Main followed by the stored global branches, filtered by `nameContains`, so the new branch shows in the menu.
- the first `/eddie/api/logic/{rid}/sandboxes/{globalBranchRid}/...` call for a known global branch creates a sandbox whose id is the branch rid, named after the branch, with `globalBranchRid` set and its head at main's head. pushes to it add versions only on that sandbox, so main keeps its own head. `sandboxes/merge` with the branch as `sourceSandbox` writes the branch head into main.
- `Logic.sandbox(sandboxId).globalBranch` returns the branch for a global branch sandbox id instead of null.

`server/services/eddie.test.ts` ("logic global branches get an isolated sandbox that merges back into main") covers the isolation and the merge.

opening a branch shows "Error loading branch details." because the branch details panel needs CSS chunk 7442 (`f506caa55665ce78bbeeb227831734dca5b01ca0a1716dc56ae48487c43b05be.css`) and `e25dd9c255e6300f1c5390ed00e47ea2121fd1523d1c2f9913f32858f2f69e49.js`. both are listed in `docs/reference/unfetchable-chunks.json`. the editor itself loads the branch content, and the header label reads "Main" while that panel fails.

## execution

`server/services/_logic-execution.ts` runs a function over the `/eddie-logic-executor/ws/execute-logic` websocket. runnable transforms are `inlineStringFormat` (Variable), `literalIdentity`, `llmCompletionToLiteral` and `getLogicExecutionId`; these are the entries in `/logic/transformations/all/v2`. every other transform id, a missing input, an unresolved block output or a missing output block yields a `notExecutable` result with `argumentErrors` and per-transform `transforms` errors, so the Problems panel renders them instead of the server throwing.

- grouped transforms run. a block whose `transformId` is a `transform-group:` id in `implementation.groupedTransforms` (including nested `innerGroups`) is executed by resolving its `arguments` into the group's input scope, running `innerTransforms`, and exposing each `outputBindings` entry as `{instance}:{outerParameterId}`. unresolved arguments skip the body, a binding that points at a missing inner output is a `transformOutputDoesNotExist` error, and nesting is capped at 16.
- debug messages: `enterTransform.transform` and `exitTransform.transform` are the plain instance id string and `exitTransform.output` is a map of output parameter id to `{type: "literal", literal}`. the client does `RQ.of(transform)` on them, and sending `{transformInstanceId}` made the debugger log "instance not present in function" for every block.
- `getLogicExecutionId` returns the id the run is recorded under.
- each websocket run is recorded in `_logic-execution-store` (persisted in `kv`). `get-executions-page-for-function/{rid}/{functionId}` returns them sorted by `executionStartTimestamp` (descending unless `TIMESTAMP_ASCENDING`), starting at `startPoint` (`executionStartTimestamp` inclusive, or `executionId` exclusive) with `pageSize`. the Runs tab lists them, and `get-execution-details-batch` supplies the debug messages when a run is opened.
- each run records the signed-in user as `userId` and the logic rid as `callerRid`. the socket captures the user when it upgrades and runs the function inside that user context, so ontology reads and actions in the run are checked against that user. the Runs panel reads `callerRid` as the owning resource and `userId` for the user name, and showed "Unknown owning application by Unknown User" while both were null.
- a Use LLM block (`llmCompletionToLiteral`) with a `tools` list argument runs a tool loop instead of a single completion. the tools are `query_objects` (`objectType`, optional `filters` of `{property, operator, value}` and `limit`, read through the host's object loader) and `apply_action` (`actionTypeRid`, `parameters`, applied through the host's action call). the loop stops after six model turns, the block output is the model's final text, and the block's trace entry lists every call under `toolCalls` with its input, output and error flag. with the offline echo provider, a prompt of `/tool query_objects {...}` makes one deterministic call, which is what `server/test/logic-block-runtime.test.ts` uses. the editor has no control for `tools` yet, so it can only be set in the saved logic.

not implemented: object set, ontology, conditional, loop, `tryCatch`, `computeWithTimeout`, list and agent transforms, and the expression, logical type and tool spec catalogs. they are absent from the catalog, so the editor does not offer them.

## port verification

ported `swarm/logic-app` onto current main. the existing child-name resolver now checks that the parent is a folder or project; no second resolver was added. the Logic resource URL uses the current application path map.

on port 5455, headless Playwright with `chromium.launch()` reproduced `Cannot read properties of undefined (reading 'results')` at `56a2e108...js:301:917193`. the matching client query reads `searchResourcesV2.results`. the port supplies that query variant and the home screen renders again.

`bun test server/test` passes all 300 tests. `bun scripts/logic-app/check.ts` passes creation, draft read/write/delete, version snapshots, history, branch identification, timestamp and empty execution checks on port 5455. `npx biome lint` passes on the changed TypeScript and browser check files. the original verification above describes the source branch, not a rerun of every dialog during this port.

no individual Logic port item existed in `docs/todo.md`, so the shared branch-merge item remains for the other branches. the missing examples chunk is recorded under Logic. no bundles were changed or fetched.

opened `Saved contract check` through the All list and verified the editor renders Inputs, Output, Preview, Config and Versions. screenshots are `/tmp/logic-port-home.png` and `/tmp/logic-port-editor.png`. the home has no new console errors. the editor still logs the known comments WebSocket handshake failure with HTTP 200.

## create, save and preview

`todo-logic-create` uses port 5524 and the unmodified client with `chromium.launch()`. the server's authorized on-demand loader remains enabled.

- the transform catalog now advertises `inlineStringFormat`, which the client calls Variable. its `content` argument is a composite list of computable literals. physical types need the `{ physicalType: { type: "string", string: {} } }` wrapper, and argument definitions need `parameterMetadata: []` and `isOptional`.
- `POST /eddie/api/logic/checks/check` validates the supported text function and returns `{ result: { type: "success", success: { transforms: {}, targets: {}, globalWarnings: [] } } }`. invalid or unsupported functions return an explicit invalid-argument response.
- sandbox push now returns `details.attribution` alongside `newVersionId`. the UI read `details.attribution` after a successful write and displayed "Failed to save Logic" when that field was absent.
- `/eddie-logic-executor/ws/execute-logic` accepts the client's `execute` message. the executor combines literal strings, function input references and preceding block outputs. its response contains `result.success.returnValue.literal`. unsupported transforms, missing inputs, grouped transforms and invalid output references are rejected.
- the Logic home query now uses its own resource fragments. the shared fragment corpus merged a localized `name` selection into this query, so a populated home list threw React error 31. the client expects plain resource names here.

contracts came from bundle `56a2e108d2b8e0b96ef866ba23a96214e93a9690cde6f0791d3cea06bf949dac.js`, including modules 253720, 689213, 783388 and 370137. the client validation stack at `312:665223` exposed the missing parameter metadata, and the save helper `TM` reads the push attribution.

`NODE_PATH=<playwright installation>/node_modules node scripts/logic-create/browser.cjs` creates a function through the location dialog, adds an `order` string input and a Variable block, saves it, runs `Review order 1`, reloads it, runs `Review order 2`, and reopens it through All. it asserts the saved version, both WebSocket results, zero failed HTTP requests and no console errors except the already tracked comments socket handshake. the screenshot is `/tmp/logic-create-run.png`.

`bun test server/test/logic-execution.test.ts server/test/graphql-merge.test.ts` covers text execution, input references, chained outputs, rejection paths and the gateway. this work does not implement LLM blocks, publishing, persistent execution history or storage across server restarts. the existing examples and comments items remain in `docs/todo.md`.

verification passed with `Review order 1` before reload and `Review order 2` after reload. reopening from All retained the block. the browser recorded zero failed HTTP requests and only three occurrences of the existing comments handshake error. all six targeted tests and Biome lint passed.

## logic create re-port

ported every missing change from `todo/logic-create` onto main while retaining its newer handlers and shared GraphQL changes. before the port, the headless browser reached All blocks but could not find Variable. the client bundle confirms the execute WebSocket request, check endpoint and save attribution contracts.

verification on port 5584 created a text function, saved it, returned `Review order 1`, reloaded it, returned `Review order 2` and reopened it through All. the browser recorded zero failed HTTP requests and zero console errors, including comments WebSockets. the browser script now asserts both lists are empty. no separate logic-create item remained in `docs/todo.md`; the stale missing-chunk report was replaced with the remaining limitations.

`bun test server/test` passed all 354 tests across 49 files. `npx biome lint` passed for all seven changed code files. the installed Bun could not parse lockfile version 2, so `npm install --no-package-lock --ignore-scripts` installed the declared server dependencies without changing the manifest or lockfile.

## publish, evals and history sweep

contracts come from bundle `56a2e108d2b8e0b96ef866ba23a96214e93a9690cde6f0791d3cea06bf949dac.js`.

- `POST /eddie/api/logic/checks/check` returns every transform in `result.success.transforms[id]` as a bare body `{ success: { contracts: { output: { structural } }, children, lambdaParameterResults, callableParameterResults, warnings } }`. the client wraps each entry itself, so adding a `type` envelope crashes it. without a `structural` contract for the output the editor says "Could not determine output type of your Logic" and Add as test case is blocked. the contract is always a string, which matches the only supported transform.
- `POST /eddie/api/logic/checks/check-publishable` answers `resultsByFunction[id] = { type: "publishable", publishable: {} }`.
- `POST /eddie/api/logic/publish/{logicRid}/{sandboxId}` publishes `functions[0]` of the requested version (`currentVersionId`, otherwise the latest). it takes the API name from `apiNameMappings` or the ontology binding and the inputs from `definition.arguments`. it answers `{ type: "success", success: { publishedFunctions: [{ functionRid, functionVersion }] } }`, 400 `Logic:NoFunctionToPublish` for an empty logic and 409 `Logic:PublishRejected` for a bad API name or duplicate version. the registry side is in `docs/services/function-registry.md`.
- the gateway resolves `function(rid)` and its `version(...)` for `PublishButtonQuery`, `FunctionApiNameQuery`, `GetVisibility_FunctionByRid_Query`, `FunctionDetailsPopoverQuery` and the `UsagesSidebar_*` queries. `usageHistory` is always an empty list.
- `GET /logic/{rid}/version/{versionId}/logicFunction/{functionId}` returns `{ logicFunction }` from the version snapshot. the Evals tab uses it.
- `GET /logic/{rid}/versions/{id}/history` is newest first and honours `limit`. the first version is named `Root`, which the Versions tab hides.
- evals: Add as test case, Set up tests and Edit tests work. see `docs/services/foundry-evals.md`.

verified in the browser with `chromium.launch()`: create, save, Preview run, publish (success dialog and `v 1.0.0` under Usage), Config edits (description, name) after reload, Evals suite after reload, Versions and Usage tabs. no stubs were hit and there were no console errors.

bugs in the unmodified client that the server cannot fix: Share now lazy-loads chunk 61959, which resolves to `3400a29baee55e97e27e55de5832cdb8b1be309889655aa1a27b4e329aec8e0f.js` in the current Logic bundle, and that asset is listed in `docs/reference/unfetchable-chunks.json`. Open in AI FDE shows its inline fallback text in the current bundle and no longer crashes during this check. the "Failed to clear workstate" console line appears only when the page navigates away while the DELETE is in flight, so it is a client teardown race and not a server failure. the starter cards show "Image not available" because the example previews are not served, and Install belongs to the marketplace app.

tests: `server/test/logic-publish.test.ts` and the new cases in `server/services/eddie.test.ts`.

## stub recheck

on 2026-11-26 a fresh database on port 7133 got a test admin through `/login/setup`, and a logic file was created through `POST /eddie/api/logic/create`. headless chromium then opened the Logic home, the All list, the editor, Share, Versions and Usage. the server logged no `[stub]` line and the page raised no errors. Compass linked items are served by `/compass/api/linked-items` in `server/services/compass.ts` and Monocle monitored items by `/settings/monitored-items` in `server/services/monocle.ts`; `server/services/compass.test.ts` and `server/services/monocle.test.ts` cover them.
