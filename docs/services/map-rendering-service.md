# map rendering service

`server/test/map-rendering-operations.test.ts` covers the five single-segment map operations against the ontology and function registry, including newly created interface types, missing matches, and version-specific function inputs.

`map-rendering-service` and `mapRenderingApi` share `/map-rendering-service/api` in `docs/reference/endpoints.json`. the websocket endpoint is separate and is not implemented here.

the Conjure tables name `MapRenderingService`, `MapRenderingRendererV2Service`, `MapRenderingSetService`, `MapRenderingSymbolService`, and `MapRenderingSymbolTypeService`. bundle `a002878d137c740905d58b27e2e9d6118a69618437cbd6495bb80be216e8329e.js` includes the main service and symbol contracts. client consumers call `loadRendererSet` with a `literal` ref that inherits `defaults`, then read `resolved.items` and each item's `state.success.definition`. renderer discovery consumers read `functions`, renderer loading consumers read `renderers`, icon consumers read an aligned `icons` array, and style metadata consumers index `objectTypes` and `interfaceTypes`.

## implemented routes

- `PUT /renderer-v2/search`, `/searchRenderers` and `/renderer-v2/load` read locally generated geometry renderers from `geoSources()`. Search filters by `inputType.objectType` and paginates with `pageToken`/`pageSize`; load resolves `{rid, version}` or string references in request order and returns `null` for unknown RIDs or mismatched versions. `/renderer-v2/list/versions` lists their versions.
- `PUT /searchObjectTypes` and `/searchInterfaceTypes` filter the ontology registry by name; `/styleMetadata` and `/renderMetadata` return requested ontology properties and compatibility.
- `MapRenderingSymbolTypeService` searchV2 pages across ontology icon definitions and managed symbols. The lookup matches display names or IDs case-insensitively; `pageToken` is the offset in that filtered list. `server/test/map-rendering-symbol-types.test.ts` checks a matching definition, an empty result and consecutive pages. Symbol type search, load and resolve also derive generic definitions from ontology icons. Load preserves request order and returns null for unknown IDs; resolve returns 404 for unknown IDs. These generated definitions are local conventions, not a full symbol registry.
- `PUT /symbols/objects/icons` resolves known object types to generic icons.
- `PUT /renderer-set/load` accepts literal, default, and stored references. resolution follows "renderer-set resolution" below. resolved items use the success union consumed by the client.
- `POST /renderer-set/stored/create` stores a definition in memory and returns `{rid, createdBy}`. the body carries `definition` (or `rendererSet`) and an optional `parentRid` that must exist in the shared store. `POST /renderer-set/defaults/update` stores a definition by `inputType` (from the body, else the definition) and returns 204. both validate the definition (`inherit` refs, `items`, `itemPatches` objects, `itemRemovals` strings) and answer 400 `InvalidDefinition` otherwise. the client bundle (`96f9e343...`) exposes `createStored` and `updateDefaults` but has no call sites, so the request shapes stay local conventions.
- Generic symbol GET routes render ontology icons; SDF routes return not-found for unregistered symbols.
- `PUT /render` and `/renderV2` execute selected seed geometry renderers and return vector tile layers with bounds, geometry types and feature counts. Empty or unknown inputs return empty layers. Request fields are local conventions because no bundle call site exposes the render request type.

## renderer-set resolution

`resolve` walks `inherit` recursively. a ref is `literal`, `stored` (rid string or `{rid}`) or `defaults` (by `inputType`, empty set when never updated). parents resolve first and later parents override earlier ones, then the set's own `items`, then `itemPatches`, then `itemRemovals`. a patch deep-merges into the existing item (objects merge key by key, scalars and arrays replace), so one nested field can change without restating the item. problems appear in `resolved.errors`, keyed by slot, while the rest still resolves: `inherit.N` with `rendererSetNotFound` for a missing parent or `circularInheritance` for a cycle (the root stored or defaults ref counts as visited), `inherit.N.<key>` for nested errors, and `<itemKey>` with `patchTargetNotFound` when a patch names an item that does not exist. the error type names and slot keys are local inventions because no captured response carries a non-empty `errors` map. the map layer client in the vortex bundles (for example `e054b427...`) loads a stored set with `{ref: {type: "stored", stored: rid}, loadLevel: ["DEFINITION", "RESOLVED"]}`, iterates `Object.entries(resolved.errors)` and logs each entry's `type` as `errorType`, and keeps only items whose `state.type` is `success`. so an error entry must be an object with a string `type`, which this service returns, and a test replays that read path. a scan of all 28 bundles that embed `MapRenderingSetService` found no caller of `createStored`, `updateDefaults` or `loadBulk`. the client reads `resolved.items[key].state.success.definition`, which is what is returned.

`PUT /renderer-set/loadBulk` accepts `refs` and returns `sets`, aligned with the refs and using the same resolver. an unknown stored set fails the whole call with 404.

## compatibility routes

`PUT /bulkCheckMrsCompatibility` takes `objectTypes`, `interfaceTypes` and `objectSets` and returns `{objectTypes: {rid: {compatibility}}, interfaceTypes: {...}, objectSets: {}}`, the shape `useIsInputTypeCompatibleWithMrs` reads (`n.objectTypes[rid]?.compatibility`). values are the client's enum: `WITHOUT_CONFIG` for object types with a geohash or geoshape property, `ACTION_NEEDED` when only latitude and longitude properties exist, `NEVER` for the rest and for unknown rids and every interface type (no interface types exist locally).

`PUT /propertyParameterCompatibility` takes `inputType` and `parameterTypes` and returns `{parameterTypes: [{inputs: [{expression: {type: "propertyValue", propertyValue: {property: {type: "property", property: <property rid>}}}}]}]}`, one entry per requested parameter, in order. the style-parameter editor (`usePropertyParameterCompatibility`) turns the property rids into the set of properties offered for a parameter. matching is by parameter type: `string` takes string properties, `boolean` booleans, `integerNumber` integers and longs, `fractionalNumber` numbers, `geoShape` geoshape and geohash properties. other parameter types and unknown object types get no inputs.

## function renderer specs

`PUT /loadFunctionRendererSpecs` resolves functions against the function registry (`getFunctionRecord`, `getFunctionSpec`). the body is `functions`, a list of rid strings or `{functionRid, version}` objects, or a single `functionRid` with an optional `version`. a missing version picks the latest published spec, and a prerelease version such as `1.2.0-rc1` resolves too. the response is `specs`, aligned with the request, each `{functionRid, version, displayName, description, inputs, locator, spec}` where `spec` is the registry's spec unchanged. an unknown rid or version fails the call with 404 `MapRenderingService:FunctionNotFound` and `parameters.functionRid` and `parameters.version`. no bundle calls this method, so the request and response field names are local conventions. the seeded `sum-order-amounts` function and any published Logic or source function resolve.

## remaining boundaries

`POST /renderer-set/stored/create`, `POST /renderer-set/defaults/update` and `PUT /renderer-set/loadBulk` are implemented and browser-probed, but their request conventions and non-empty `resolved.errors` shapes remain local inventions because no captured response or in-bundle caller verifies them. Stored sets and defaults persist through the shared KV store. Rendering is limited to seed geometry sources.

## verification

`server/test/map-rendering-service.test.ts` covers inheritance through defaults and stored sets, deep patches, removals, missing parents, bad patch targets, cycles, validation, bulk loading, both compatibility routes and the alias module. a headless Chromium session against a local server on a clean database loaded `/workspace/map` and called the routes from the page with the authenticated session: defaults update, a literal set inheriting it with a nested patch, bulk compatibility for `tracked_assets` and `flights`, and parameter compatibility. all returned the shapes above. the page itself never requested these routes during load, and the map style editor was not driven through them, so the end-to-end client use is unverified.

## checks

`bunx @biomejs/biome check server/services/map-rendering-service.ts server/services/map-rendering-api.ts server/test/map-rendering-service.test.ts` passes.


## duplicate endpoint alias

`map-rendering-api.ts` is the `mapRenderingApi` alias, which has the same base prefix and delegates to this module. this module also exports registrations for its top-level contract paths and the `/renderer-set`, `/renderer-v2`, and `/symbols` groups. the router sorts by longest prefix, so these registrations reach this module before the duplicate base registration. they delegate to the same handler and preserve method checks. no sibling file or shared router was changed.

curl checks on port 5413 passed stored-set creation and retrieval, literal and bulk loading, empty renderer and icon discovery, metadata, specs and compatibility queries, unknown stored-set 404, and null-body 400. the final check confirmed `resolved.errors` for literal and bulk results. startup logged no router skips. the test server was stopped by its port.

## symbols-management-app

The `symbols-management-app` requests generic symbol types and renderers. Search reads ontology-derived types and locally managed types; the geometry renderer search uses seed datasets. See [map-symbol-management.md](map-symbol-management.md) for management and preview support. The GraphQL symbol management queries remain separate.
