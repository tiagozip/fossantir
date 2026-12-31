# functions

## browser coverage

the captured functions client has detail routes, not a catalog at its root. open `/workspace/functions/ri.function-registry.main.function.sum-order-amounts` and select a version, or open `/workspace/functions/ri.function-registry.main.function.sum-order-amounts/1.1.0` directly.

headless Chromium verification covered both published version links, direct navigation, reloading, the visible badge and copying the selected spec to the clipboard. the screen renders the registry's seeded `Sum order amounts` function and versions `1.1.0` and `1.0.0`. the older version remains accessible after selecting the newer version.

the client mounts only `/:functionRid/:functionVersion?`, so the server answers `GET /workspace/functions` with a 302 to `/workspace/functions/ri.function-registry.main.function.sum-order-amounts` (`SEEDED_FUNCTION_RID` in `server/index.ts`). there is no catalog screen in the bundle to serve instead. there are no create, filter, sort or edit controls on the detail screen.

## playground

the playground is gated by the feature flag `f1309156-f0f2-4917-8aa8-0c4f61851066`, which the `functions` shell adds to its `extraFlags` (`FUNCTIONS_PLAYGROUND_FLAG`). with it, `/workspace/functions/playground` renders. url params are `functionRid` and `version`.

browser-verified flow (headless Chromium): open the selection dialog, search lists `Sum order amounts` (Promoted), the preview pane shows rid, repository, api name and visibility, `Select` then `Confirm selection` sets `functionRid` and `version` in the url, the form shows `amounts` (list of double) and `discountRate`, `Run` posts `executeAsync` and the invocation shows `Running`, then `Succeeded` with result `5.5` for `[2, 3.5]`. the `Cancel` button opens a `Cancel execution` confirmation and the process ends `Cancelled`.

### graphql contract

all in `server/services/graphql-gateway.ts` (`functionView`, `functionVersionView`, `functionVersionRange`, `functionSearchPage`), backed by `listPublishedFunctions` and `publishedFunction` in `function-registry.ts`:

- `FunctionsSearchQuery`: `defaultOrGlobalBranch.functions(filter, pageSize, pageToken)` returns a `FunctionSearchPage` (`values`, `totalNumberOfResults`, `nextPageToken`). the filter's `clauses[].stringField` (also `searchTerm`, `displayName`, `apiName`, `text`) matches display name, api name or rid case-insensitively. the page token is a numeric offset.
- `function(rid).branch.versionRangeV2(versionRange)` supports `maximumVersion(alwaysIncludePrerelease)` and `versions(...)`. ranges: `*`, a pinned version, or `>=`/`<`/`>`/`<=` bounds. `latestStable` and `latestVersion` are aliases of `maximumVersion` in the query. pending specs (such as `1.2.0-rc1`) count as prereleases.
- `FunctionVersion` carries `inputs` (`name`, `required`, `rawType` as a Conjure type, `type` as `FunctionDataType_*`), `output`, `outputV2`, `locatorV2`, `usageHistory: []`, `customTypes: []` and `logicalTypes: []`. `usageHistory` must be an array, because the client maps over it.
- `DefaultSelectableFunctionVersionFragment` was missing from the persisted fragment set and is now in `server/data/persisted-fragments.json`. without it `branch.versionRangeV2` is not resolved and `Select` stays disabled.

### durable executions

the playground only observes durable functions. specs use a `typeScriptOsdk` locator plus an `orchestratorApi` locator (`durableLocator()`). v2 `executeAsync` returns `{type: "accepted", accepted: {executionId, orchestrator: {executionId: "<processExecutionId>"}}}` where the orchestrator id is a plain string, and registers a process through `registerFunctionProcess` in `server/services/orchestrator.ts`. the process stays `running` for 1s (`setFunctionProcessDelay`), then settles lazily on the next state, events or result read: `invocationCompleted` and `processCompleted` carrying the return value, or the failed pair. `cancel` appends `invocationCancelled` and `cancelConfirmed` and cancels the execution in the executor. the playground polls `getProcessState` and `getEvents` and reads `eventTime` from each event.

## registry responses

all paths below start with `/function-registry/api`.

| method and path | response |
| --- | --- |
| `GET /functions/{rid}/metadata` | `{metadata: {functionRid, displayName, description, visibility}}` |
| `POST /functions/{rid}/versions` | `{versions: string[], pageToken?}` |
| `POST /functions/pending/{rid}/versions` | `{versions: []}` for the published seed |
| `POST /functions/unified/specs/batch` | `{entries: [{functionRid, version, result: {type: "published", published: {spec}}}]}` |
| `GET /functions/{rid}/specs/{version}` | `{spec}` |
| `POST /functions/listFunctions` | `{specs: [...]}` |

visibility is the union `{type: "visible", visible: {}}`, not a string. unified spec requests contain `{entries: [{functionRid, version}]}`. the client combines published and pending version strings before requesting the unified batch, then sorts the returned specs by `registeredTime`. the previous missing pending response produced an undefined version entry; the missing unified response prevented any version from rendering.

published pagination uses `pageToken` for both the request and response. the pending client uses `nextPageToken` in the response. the seed has no pending versions. unknown functions or versions return a Conjure-shaped 404; invalid published page tokens return 400. batch failure semantics for mixed existing and missing entries are a local choice and have not been checked against Foundry.

the minimal demo specs contain `rid`, `version`, `registeredTime` and an external locator. the detail client displays the JSON without interpreting a signature. there is no source repository for the external seed, so the client displays `Unknown resource` and does not show `View Code`. creation, registration and metadata writes are not implemented.

## client evidence and setup

`a9b1b923e23a9d6b609a21a7c7559e40d278437b2230338ad50fce52ca42e294.js` contains the detail route, metadata visibility visitor, version pagination loop and `UnifiedFunctionsService` contract. the client reads `entries[].result.published.spec` and uses `spec.rid` and `spec.version` to construct version links.

the functions shell and missing-asset loader already exist on main, so this port leaves them unchanged. verification disables `FOSSANTIR_FETCH_HOST` and blocks browser requests outside localhost. no bundles were changed or fetched. main's search, batch, resolve and usage-history handlers remain in place.

## checks

`PORT=5454 bun test server/test` passes all 303 tests. `npx biome lint server/services/function-registry.ts server/test/functions.test.ts` passes. `bun scripts/functions/verify.ts` checks the root shell, both published versions, copied specs, reload and the playground with `chromium.launch()`. screenshots are written under `/tmp/fossantir-functions`.

the baseline detail screen returned a metadata 404, requested the stubbed pending versions endpoint and raised a page error. after the port, both published versions render without console errors or page errors.

the functions port has no individual line in `docs/todo.md` in this checkout. the shared item about merging all swarm branches remains because other branches are outside this port.

## Access to registry writes

A function with a `parentCompassRid` follows that folder: changing specs, metadata, api names or ontology bindings needs write access, recording usage and reading through an ontology binding need read access. A function without a folder can be changed only by its creator or an administrator. Functions stored before the creator was recorded stay open. `appendOntologyBinding` also needs `ontology:edit`, and `reindex` needs an administrator. `batch/metadata/api-names` validates every entry first and refuses the whole batch when a name is invalid, repeated or the function is missing. `server/test/function-and-task-access.test.ts` covers these rules.
