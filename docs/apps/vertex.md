# vertex

## home queries

`server/services/vertex-queries.ts` restores the complete local GraphQL documents from `57441bede7b9e053d7d07fd4539ea7281ef33c4320843e89918a1d11549c6764.js`. the gateway selects these documents by both hash and operation name.

`LandingTabQuery` spreads `VertexResourceTypeAggregationFragment`, which was absent from the persisted fragment manifest. its hash is `20b2907d591c9d13b45eb50094549ce75276ae55f4a5d8c9ed72c87f8ed549ca`. the fragment requests `resourceAggregation(filter: {types: [VERTEX_GRAPH, VERTEX_GRAPH_POINTER, VERTEX_GRAPH_TEMPLATE, VERTEX_SEARCH_AROUND]}) { types { count resourceType } }`. the existing aggregation resolver already returned an array, but the missing selection prevented that resolver from running.

`FavoritesQuickAccessResourceCardsQuery`, `RecentsQuickAccessResourceCardsQuery`, and `searchVertexGraphResourcesQuery` share hash `3b57a83e90dd770a42528fea23b68828a0526a996e553c02384b1d48d8976b15`. selecting by hash alone returned the wrong operation. their local `ResourceFragment` also differs from the fragment manifest's definition. the restored documents include the resource, creator, modification time, icon, permission, favorite, and path dependencies.

## graph initialization

- `POST /opus-server/api/model/v2/variants` returns `{modelVariants: {rid: variant}, nextPageToken}` from the catalog in `models.ts`, which starts empty and fills when models are created through `POST /model/v2`. Vertex iterates `Object.values(modelVariants)`, drops variants tagged hidden, and reads `modelVariantRid`, `displayName`, `tags` and `modelType.type`. the full model contract is in `docs/services/models.md`.
- `POST /foundry-search/api/opus/search-arounds/v0/search` returns `{result: [], scrollId: null, nextPageToken: null}`.
- `POST /foundry-search/api/opus/search-arounds-v2/v0/search` returns the same empty page. the client maps `result` to saved search-around identifiers. these pages represent the absence of saved searches, not the absence of ontology links.

the model contract is in the same bundle at line 449 near column 224234. the search-around consumers are at line 364 near columns 555894 and 556493.

## browser verification

run `PORT=5400 bun run server/index.ts`, then `bun run scripts/vertex/verify.ts`. the script uses Playwright's `chromium.launch()`, blocks requests outside localhost port 5400, checks the home and favorites, recents, and owned tabs, and creates a graph through the object picker. screenshots are written to `/tmp/vertex-home.png` and `/tmp/vertex-demo-graph.png`.

the graph contains 15 customers, 24 orders, 12 products, 6 airports, and 3 flights. expanding customers also adds 21 linked events. the browser renders 24 customer-order edges, 24 order-product edges, 3 airport-flight edges, and 21 customer-event edges. the existing object-set and advanced-search-around handlers supply the objects and links from the demo data. no client bundles were changed.

this verifies an unsaved exploration. saving and reopening a graph are not covered. Marketplace examples still show a failure card. Chromium's existing unload permissions-policy messages are excluded from the console assertion.

a fresh context also requests missing bundle `76dbec04e4c245c89f50c6a02bb468b67be4de95dfaeb71cb43b36c03c9dce25.js`. this 404 was present before the fix. the verification permits that one missing asset and fails on other HTTP errors or application console errors.

## covered endpoints

- `POST /opus-server/api/graph/v2/graph` accepts `name`, `parentFolderRid`, `subGraphs`, and `graphState`. it returns `{ graphRid }` and registers a Compass resource.
- `GET /opus-server/api/graph/v2/graph/{rid}` returns `{ graph }`. the graph contains metadata with a draft published status, graph state, and subgraphs wrapped as `{ subGraph }`. the request uses unwrapped subgraphs.
- `PUT /opus-server/api/graph/v2/graph/{rid}` replaces graph state and subgraphs. `POST .../{rid}/duplicate` creates a separate copy.
- `GET .../{rid}/metadata` and `POST /graphs` and `/graphs/metadata` expose stored graph records.
- `GET` and `PUT /opus-server/api/graph/v2/state/{id}` read and save the client's panel, camera, and selection state.
- graph pointers are stored in the `graph_pointers` table of `server/data/vertex.sqlite`. `POST /graph/v2/pointer` takes `graphRid`, `subject.objectRid`, `name`, `projectRid` and `publishMessage`, returns `{graphPointer}` and answers 409 when the project already has a pointer for the object. `GET /pointer/{rid}`, `/pointer/{rid}/graph` (`{pointer, graph}`), `/pointer/{rid}/history` (`{graphs}` with `publishedStatus` and `changelog`, newest first), `/pointer/object/{objectRid}`, `/pointer/object-type/{objectTypeRid}` and `/pointer/{projectRid}/subject/{objectRid}` read them. `PUT /pointer/{rid}` renames, `POST /pointers` is the bulk read, `POST /graph/{rid}/publish` returns `{type: "success", success: {graphPointer}}` (it never asks for a merge) and `PUT /graph/{rid}/revert` republishes a graph to the pointer. publishing marks the graph `published` with a version equal to the history length. the object type of a pointer is derived from the `ri.phonograph2-objects.main.object.<type>.` prefix of the subject.
- `POST /opus-server/api/model-graph` stores model-graph definitions and returns a scalar resource identifier. `GET /opus-server/api/model-graph/{rid}` returns the saved `nodes` and `edges`. this stores configuration only.
- ontology search returns object type hits with `objectType`, `ontologyRid`, and `ontologyVersion`, plus `totalResults` and `nextPageToken`. it supports visibility, status, display-name and identifier clauses, sorting, exclusions, and paging.
- ontology datasource loading includes an `objectTypes` map. object definitions include `allImplementsInterfaces`, which the SDK converts into `allImplementedInterfacesByRid`.
- aggregation buckets include `resultAccuracy`. its absence made object counts fail in the picker.
- function search includes `nextPageToken`; main's seeded function definitions remain intact. action search and saved Search Around lists retain their typed collections.

## storage and GraphQL

graphs, Compass metadata, and UI state are stored in `server/data/vertex.sqlite`. `FOSSANTIR_VERTEX_DB` overrides that path. the database is ignored by git.

`server/data/vertex-queries.json` contains documents extracted from Vertex's captured client, keyed by hash and operation name. each document includes its own fragments because the client reuses fragment and operation names across apps. the gateway uses these documents after main's explicit overrides and before the global name lookup. folder `childNameValid` checks prevent the save dialog from mistaking a missing field for denied access. `renameResource` persists Vertex graph names, and graph creation rejects duplicate names in the same folder.

## previous re-port onto main

main already had the landing and quick-access documents, model variants, and empty Search Around responses. this port keeps those implementations, adds the remaining branch documents as a fallback after main's explicit query overrides, and extends the existing Search Around response with `totalHits` rather than registering a second handler. ontology search retains main's clauses and adds display-name matching, sorting, ontology filtering, and pagination.

headless Playwright on port 5509 reproduced the missing graph-creation handler before the port. Save as returned `{}` and the client crashed with `Cannot read properties of undefined (reading 'startsWith')` at `57441bed...js:30:2176011`. the same bundle destructures `graphRid` from the create response.

`bun test server/test` passes 322 tests. the six Vertex service tests pass 25 assertions, including persistence across processes. `npx biome lint` passes on the changed TypeScript and JSON files.

run `PORT=5509 bun run server/index.ts`, then `bun run scripts/vertex-port/save.ts` to check the home, favorites, graph creation, Save as, and reopening with 15 customer nodes. comments subscriptions remain a shared websocket stub, and Chromium still logs its unload-policy warning.

## remaining work

graph pointer publish, publish history, and scenario status polling are implemented. version history rows outside pointer history and graph-template flows are still blocked on missing captured contracts, and autosave versioning remains a client-only flow with no traced backend requests. comments websocket subscriptions remain a shared backend stub. moving and trashing graphs and shared access editing remain blocked on untraced client contracts. Search Around object expansion is browser-verified; complete saved Search Around authoring is still unverified. model-graph definitions and scenario records persist, and scenario runs execute with the passthrough runner. Marketplace demo cards do not open a Vertex graph route: a 2026-11-23 Playwright check on port 6352 clicked `Flight tracker starter` on `/workspace/vertex` and the page stayed on `/workspace/vertex/` while opening an in-page product-details panel, so there is no server-side Vertex route to implement for that flow. Series and Events now has data to read: the demo seed configures the `events` object type as a series type, so `channel-service` returns each customer's event series (see `docs/services/channel-service.md`). the panel itself is still not browser-verified.
graph pointer publish, publish history, and scenario status polling are implemented. version history rows outside pointer history and graph-template flows are still blocked on missing captured contracts, and autosave versioning remains a client-only flow with no traced backend requests. comments websocket subscriptions remain a shared backend stub. moving and trashing graphs from the Vertex UI and shared access editing remain blocked on untraced client contracts. graphs are registered as `vertex-graph` compass resources, so the generic compass move (`POST /compass/api/folders/{rid}/children`) and trash (`/batch/trash/add`, `/batch/trash/restore`) endpoints already apply to them, which `server/test/vertex-compass.test.ts` proves. Search Around object expansion is browser-verified; complete saved Search Around authoring is still unverified. model-graph definitions and scenario records persist, but model execution is unsupported. Marketplace demo cards do not open a Vertex graph route: a 2026-11-23 Playwright check on port 6352 clicked `Flight tracker starter` on `/workspace/vertex` and the page stayed on `/workspace/vertex/` while opening an in-page product-details panel, so there is no server-side Vertex route to implement for that flow. Series and Events now has data to read: the demo seed configures the `events` object type as a series type, so `channel-service` returns each customer's event series (see `docs/services/channel-service.md`). the panel itself is still not browser-verified.

## scenarios

`vertex.ts` stores scenarios, scenario runs, and fork views in sqlite (`scenarios`, `scenario_runs`, `forks`). `POST /opus-server/api/scenarios/v2/scenario` takes `{scenario: {actions, modelGraphLocator, forkOverrides}, persistence}` and returns `{scenario}` with a generated `scenarioRid` (400 without a `scenario` object). `GET /scenarios/v2/scenario/{rid}` returns `{scenario}`, 404 `ScenariosV2Service:ScenarioNotFound`. `POST /scenarios/v2/scenario/save` accepts the same `scenario` payload, upserts it by `scenarioRid`, and returns `{scenario}`; this is enough for the client's scenario cache wrapper, which forwards `saveScenario` directly to the delegate and only caches create/get.

`POST /scenarios/v2/scenario/{rid}/apply` now reads the stored scenario, copies `forkOverrides.objectProperties` and `forkOverrides.seriesOverrides` into a persisted fork record, and returns `{fork: {forkRid, objectProperties, editedSeries}}`. bundle `57441bede7b9e053d7d07fd4539ea7281ef33c4320843e89918a1d11549c6764.js` shows that successful scenario results call `getForkView` and only read the nested `fork`, so this local shape is chosen to satisfy that consumer.

`POST /opus-server/api/scenarios/v2/run` takes `{scenarioRid, domains, role, asOf, persistence, debug}` and returns `{scenarioRun: {scenarioRunRid, scenarioRid, domains, asOf, chainingRole?, createdBy, createdAt}}`. `POST /scenarios/v2/run/save` upserts the passed `scenarioRun` and returns the same wrapper. `GET /scenarios/v2/run/{rid}` returns `{scenarioRun}`, `.../result` and `.../debug` execute the run on first read and cache the outcome on the run row. the runner orders the scenario's model graph topologically (sorted ids within a level, like the client's `convertModelGraphToChain`), and every node with `type: "configRid"` gets an input fork and an output fork holding the scenario's `forkOverrides.objectProperties` and `seriesOverrides`. the result is `{result: {type: "success", success: {modelInputForks, modelOutputForks, outputForkRid, roleForks: {}}}}`, which is the shape bundle `57441bed...` reads in `handleScenarioRunResults` before calling `getForkView` on every fork. debug returns `{nodes: {<nodeId>: {startedAt, finishedAt, readInputValues: []}}}`, and the client takes its start and end time from those fields. a cyclic graph returns a `runtime` failure with `Cycle in model graph`. the runner is a passthrough because model configs carry no executable formula in this data model, so outputs equal inputs. `GET /run/{rid}` leaves the cached execution out of `scenarioRun`. `GET /model-graph/scenario/run/{rid}` resolves the run's scenario `modelGraphLocator` to the stored model graph, or `null`.

`GET /opus-server/api/fork/{forkRid}/view` and `/v2/view` return the persisted fork wrapper `{fork: {forkRid, objectProperties, editedSeries}}`.


## current main re-port

ported `todo/re-port-vertex` onto current main without replacing its PostgreSQL store, query overrides, or newer service handlers. graph storage, model-graph storage, rename support, the remaining Vertex query documents, and ontology search changes were missing. the home query overrides, interface metadata, aggregation accuracy, and folder name validation were already present.

headless Playwright with `chromium.launch()` on port 5624 reproduced Save as returning `{}` and crashing with `Cannot read properties of undefined (reading 'startsWith')` at `57441bed...js:30:2176011`. bundle line 456 defines `POST /graph/v2/graph`, and the creation consumer expects `{ graphRid }`. after the port, the browser saved and reopened 15 customer nodes with no new console errors. the existing unload-policy warning remains.

the browser check used `FOSSANTIR_PG=postgres:///fossantir_vertex_5624 PORT=5624 bun run server/index.ts` with a separate seeded database. the shared development database referenced dataset files absent from this worktree, so its object picker initially showed zero counts. run `bun run scripts/vertex-port/save.ts` against the isolated server to repeat the check.

`bun test server/test` passes 355 tests and 2000 assertions on the earlier re-port baseline. `bun test server/test/vertex-pointers.test.ts server/test/vertex-scenarios.test.ts` covers pointer publish history plus scenario create/run/result/status responses. a headless Playwright check on port 6406 verified the home tabs, graph creation, Search Around expansion, pointer publish/history, and scenario runtime failure panel. a second Playwright check on port 6352 re-verified that the Search Around list route still renders and that clicking `Flight tracker starter` leaves the browser on `/workspace/vertex/` while opening a Marketplace product-details panel, so demo graph opening still cannot be finished server-side from Vertex handlers alone. `npx biome lint` succeeds on the changed TypeScript and markdown files with existing store warnings.
