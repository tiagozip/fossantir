# monocle

Monocle is the Data Lineage app at `/workspace/monocle`. its backend is `/monocle/api`, separate from the existing `monocle-search.ts` service at `/foundry-search/api`.

## endpoints

| method | path under `/monocle/api` | response |
| --- | --- | --- |
| GET | `/refresh/status` | `refreshStartTimeEpoch`, `refreshing`, and `version` |
| GET, PUT | `/settings` | `{ settings: { ... } }` on GET; PUT accepts that wrapper and returns 204 |
| GET, POST, DELETE | `/settings/monitored-items` | `{ items }` on GET; POST deduplicates by build/check and assigns ids; DELETE removes by id or clears all |
| POST | `/links` and `/links/graphV3` | `{ nodes: [{ resourceIdentifier, links }] }` for known resources, with `datasetLink` and `ontologyLinkV2` entries from the lineage edges |
| POST | `/links/hierarchyV3` | `ancestors` and `descendants` depth maps keyed by dataset or object-type rid, roots at depth zero. `excludeDownstream` limits descendants to the roots |
| POST | `/links/intersectionV3` | rids for `type` `BETWEEN`, `ANCESTORS` or `DESCENDANTS` over the lineage edges. roots are included, and BETWEEN needs two or more roots |
| POST | `/datasets/exist?rids=` | map of rid to whether the dataset exists on the requested branch or fallbacks |
| POST | `/datasets/for/branches` | `{ branches }` as the sorted union of branch names for the datasets |
| POST | `/datasets/{rid}/exists` | a boolean |
| POST | `/graphql` | HTTP fallback for `schemas`, `transactions` and `schemasUnsubscribe`/`transactionsUnsubscribe` queries |
| POST | `/staleness` | a `staleness` map with nullable parent and ancestor causes |
| POST | `/table/metadata-status` | a map keyed by dataset rid with `resourceInfo`, `codeInfo.tableType`, and materialized branch and time |
| POST | `/table/code2` | where the dataset comes from, as a union. see "dataset code" |
| POST | `/transaction/history` | `{ history, pageToken }` with `dataChange.securedTransaction` entries from the dataset store |
| POST | `/transaction/history/job` | an empty history page because the seed transactions have no build jobs |
| POST | `/graph/v3` | saved graph, rid, name, version, permissions, and `graphType: "COMPASS"` |
| GET | `/graph/v3/{rid}` | the saved graph with `errorNodes: []`; unknown graphs return 404 |
| GET | `/graph/writePermission/{rid}` | a boolean |
| POST | `/graph/v3/quick-save` | a graph with `graphType: "QUICK_SHARE"` |

graph saves preserve the supplied graph object, including positions, branch configurations, groups, colors and text nodes. normal saves accept `oldVersion` and reuse the saved parent folder when the client omits it. settings and graphs are written to the database `kv` store (`kvGet`/`kvSet`). saved graphs also enter the shared Compass resource list, while quick-share graphs stay out of the folder tree and expire after a week (`FOSSANTIR_MONOCLE_QUICK_SHARE_TTL_MS`). stale versions and duplicate names return 409 unless the client requests a forced overwrite.

## dataset code

`server/lib/dataset-code.ts` answers `POST /table/code2`. it tries the requested branch and then each fallback branch, and takes the first source it finds:

- `eddiePipeline {pipelineRid, versionId}` when the head version of a pipeline targets the dataset
- `stemmaCode` when a transform file in a code repository declares it as `Output(...)`. `jobSpecLogicVersion` is the head commit of the branch. builds do not record the commit they ran, so `jobSpecCode` and `latestCode` are the same text
- `arrowCode {branch, code, type}` when a code workbook node writes it
- `magritteExtract {extractRid, storedExtract}` when a data connection extract writes it
- `contour {branch}` for a dataset saved from an analysis, and `writeback {}` for the output of an object type writeback
- `uploaded {}` when the branch has a committed transaction and none of the above apply

a restricted view answers `restrictedView {}`. everything else is `noJobSpec {}`. a caller who can read the dataset but not its pipeline, repository, workbook or source also gets `noJobSpec`, so the answer does not reveal the source. `fusion`, `blacksmith` and `computeModule` are never returned, because nothing here records which dataset such a source wrote.

## lineage edges

`server/lib/dataset-lineage.ts` derives lineage edges on every request from four sources:

- Pipeline Builder targets. for each target of the head snapshot of an `eddie-pipeline`, the transform graph is walked back through `input`, `left` and `right` until it reaches dataset rids. each such dataset gets an edge to the target dataset.
- transform code. every `@transform*` block in a code repository at HEAD is scanned for `Input("...")` and `Output("...")` arguments. paths resolve against the Compass tree, with the `/Foundry` prefix stripped, or accept a dataset rid directly. paths that match no dataset are skipped, so the seeded `flights` transform gets a link only once a dataset named `flights_clean` exists in `/Home/Demo Project/datasets`.
- explicit dependencies registered through `dependency-graph.ts`.
- ontology backing datasets and one-to-many link types, exposed as `datasetLink` backing edges and undirected `ontologyLinkV2` edges between object types.

edges are mirrored as `INCOMING` on the target and `OUTGOING` on the source. self edges and duplicates are dropped.

## preview

`monocle-preview.ts` handles `GET /contour/api/dataset-preview/v2/{rid}/branches/{branch}/async`. it returns `{ type: "success", success: { rows, foundryFields, isTruncated } }`. rows come from committed CSV files up to the requested transaction, starting at the latest snapshot. numeric and boolean cells keep their types. the preview displays all 24 orders and seven columns. the response limits previews to 1,000 rows.

## shared fixes

Compass resource decorations now include `namedCollections`, `namedTags`, and `branches`, with `urlVariables` on each branch. Monocle previously crashed on `namedCollections.length`, `branches.find`, and `branch.urlVariables.streaming`.

`GetNameValidInLocationQuery` now resolves `ResourceMetadata.childNameValid`. the save dialog needs this boolean before enabling Save. it rejects blank names, slash characters, and existing names in the target folder.

`POST /provenance/api/provenance/containers/graph` returns `ancestorContainers` and `descendantContainers` arrays for known resources. no container lineage has been registered for the seed data.

`POST /foundry-catalog/api/catalog/batch/latest-transactions2` accepts dataset and branch keys and returns `entries` containing each key and its latest committed secured transaction.

`POST /job-tracker/api/builds/bulk` preserves the array request order and applies each nested `buildFilter` and limit. each build contains jobs with `outputDatasets`. the existing object request shape still works.

`POST /build2/api/manager/submitBuild` now topologically orders multi-dataset requests by lineage before starting runs, so an upstream dataset build starts before a downstream dataset that depends on it.

`GET /foundry-sync/api/targets/info` and `POST /foundry-sync/api/sync2/datasets/syncs` return empty arrays because this seed has no target syncs.

## port verification

ported the missing handlers from `swarm/monocle` onto current main. retained main's resource decorations and GraphQL name validation, and changed the existing Compass branch list to the objects Monocle reads. no duplicate declarations were added.

before the port, headless Playwright on port 5457 displayed "Error initializing Data lineage". bundle `8584e23f7020d339b57f6c3ddd7280da77b69f2708433d42aee50878e8a65f0b.js:340:100991` reads `settings.version`; the stub omitted the settings wrapper. after the port, `/workspace/monocle` renders the Data Lineage graph controls and resource picker without that exception or new console errors. the existing WebSocket handshake failure and HTTP fallback remain.

`PORT=5457 bun test server/test` passes all 300 tests with 1,670 assertions. the seven imported Monocle service tests pass with 27 assertions. `npx biome lint` passes on all eight changed TypeScript files. the missing-bundle fetcher was disabled, and browser requests were restricted to localhost. no bundles or HAR files were changed.

there was no Monocle port item in `docs/todo.md` to remove. the general swarm merge item remains because it covers other branches.

## remaining failures

- comments websocket subscriptions remain unavailable. the `/monocle/ws/graphql` socket ignores the plain-text `ping` keepalive and answers `{ id, query, variables }` frames through the gateway resolver, which the schedule route needs.
- `POST /monocle/api/datasets/exist` and Compass `batch/resources/parents` (`{ parentMap }`) are implemented.
- Workflow Lineage (`/workspace/workflow-lineage`) works. the client configuration does not disable it. its two missing chunks, 96855 and 92582, are served as stand-ins, see below.
- SQL scratchpad execution remains unverified. schedule editing stops at the missing trigger editor chunk, see `docs/services/scheduler.md`.
- 2026-11-23 browser check on port 6323 confirmed `/workspace/monocle` renders with no page or console errors after login. the welcome screen, resource picker, and graph tools load. dependency links require adding resources with registered lineage edges.

## 2026-11-22 verification

headless Chromium on port 6379 loaded `/workspace/monocle` after `POST /login/password` and rendered the shell controls and Monocle panels (`Welcome to Data Lineage`, `Open graph`, `SQL scratchpad`, `History`, `Code`, `Build timeline`, `Data health`) with no page errors, no console errors and no `[stub]` lines. the initial app load called only `GET /monocle/api/refresh/status`, `GET /monocle/api/settings` and `GET /monocle/api/settings/monitored-items`, all of which returned 200.

`server/test/monocle-ws.test.ts` and `server/test/monocle-ws-live.test.ts` prove the websocket keepalive and graphql-ws handshake path. the live test opens `/monocle/ws/graphql` against a real server, sends plain-text `ping`, `connection_init` and a graphql-ws `ping`, and asserts the socket does not close with 4400 or 4401. a non-JSON frame still closes with 4400.

`server/test/foundry-search.test.ts`, `server/test/dataset-history.test.ts` and `server/test/scheduler-write.test.ts` cover the Monocle search, history and schedule APIs that the app uses. `scheduler-write.test.ts` currently has one unrelated failure in `recent runs and paged runs report run results`, where a build result is `failed` instead of the test's expected `succeeded`; the Monocle-specific websocket, history and search assertions pass.

## workflow lineage chunks

`/workspace/workflow-lineage` is the workflow builder bundle (`fbc7383e...js`, jsonp global `foundryWorkflowBuilderJsonpFunction`). it lazy-loads chunk 96855 (`8dec17b2...js`, notification list) and chunk 92582 (`868ed642...js`, AIP Assist), which the tenant answers with 503 and the corpus lacks. `patches/workflow-lineage/96855.js` and `92582.js` are stand-ins built from donor chunks `d32946e3` and `1617992e` (same webpack modules from other apps' builds) plus every transitive module the workflow builder bundle does not define. `server/lib/workflow-lineage-chunks.ts` serves them under the real hashes through `bundleAliases`. `node --max-old-space-size=6000 scripts/workflow-lineage/build-chunks.cjs` regenerates them.

2026-11-24 Playwright check on port 6279: the list page loads with no 404s, page errors or console errors. the Notifications panel opens ("No notifications"), AIP Assist opens, New workflow opens the graph editor ("Welcome to Workflow Lineage", search, color legend) and Save graph opens the save dialog. no `[stub]` lines were logged. `server/test/workflow-lineage-chunks.test.ts` covers the aliases. the stand-ins are not the original chunks, so exports beyond what these screens call may be missing.
