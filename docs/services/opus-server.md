# opus server

`opusServerApi` maps to `/opus-server/api`. this module implements the map configuration and map template slice.

## contracts and handlers

the ConfigService table in `bundles/frontend/4572cc96fae93a11d14be965be959e8062ba8cb081fa02d2b987cd84466dced6.js` defines these implemented routes:

- `GET /config/map` and `GET /config/map/org/{orgRid}` return `disableDefaultMapboxBaseMaps` and `customBaseMaps`.
- `GET /config/vertex` and `GET /config/vertex/org/{orgRid}` return autosave defaults. the client merges these with its own Vertex defaults.
- `PUT /config/map/org/{orgRid}` and `PUT /config/vertex/org/{orgRid}` persist organization configuration in Postgres (kv namespace `opus-server`, key `configs`) and return 204. `GET /config/map` and `GET /config/vertex` merge those overrides onto the built-in defaults.
- `GET /config/object-type-rid` returns the rids of object types that have at least one publish project. an object type is `allObjectTypes()` from `ontology-metadata.ts` (rid `ri.ontology.main.object-type.<name>`), and its default publish project is the Compass project that contains its backing dataset. object types whose dataset sits outside a project are not listed.
- `GET /config/object-type/{objectTypeRid}` returns the publish locations as an object keyed by project rid (values `{}`); unknown types return `{}`. Vertex marks an object type publishable only when this object is non-empty, and offers its keys as publish projects.
- `GET /config/publish-config/{orgRid}` returns the whole map `{objectTypeRid: {projectRid: {}}}`. `PUT /config/publish-config/{orgRid}/{objectTypeRid}` replaces the locations and `DELETE` clears them (both 204, admin only). the PUT body is not visible in any call site, so it accepts an array of project rids, `{publishLocations: [...]}`, `{projectRids: [...]}` or an object keyed by project rid. unknown object types and non-project rids return 400. overrides persist in the kv namespace `opus-publish-config`, and a cleared type stays cleared.

organization routes use the organization from the shared store. unknown organizations return a Conjure-style 404.

the MapTemplateServiceV2 table defines:

- `POST /map-template-v2` creates a template from `name`, `parentFolderRid`, and `mapTemplate`.
- `GET /map-template-v2/{mapTemplateRid}` returns `metadata` and `definition`. the client reads `metadata.rid` and passes `definition` to its template hydration code.
- `PUT /map-template-v2/{mapTemplateRid}` replaces the stored definition and returns 204.
- `POST /map-template-v2/{mapTemplateRid}/duplicate` and `POST /map-template-v2/{mapTemplateRid}/duplicate-for-module` copy the stored definition to a new identifier. no bundle calls `duplicateForModule` (only the generated service class and its delegates define it), so its request body is a local choice: `{name?, parentFolderRid?, moduleRid?}`. when `moduleRid` names a Workshop module resource (`type: "module"`, from `workshop.ts`) the copy is linked to it: `metadata.moduleRid` is returned by `GET /map-template-v2/{rid}`, stored in kv namespace `opus-map-template-module`, and the copy defaults to the module's folder. an unknown module returns 404 `MapTemplateServiceV2:ModuleNotFound`. without `moduleRid` it behaves like `duplicate`.

creation and duplication return `{mapTemplateRid}`, as the client expects. templates use the current user and validate supplied parent folders against the shared store. templates are stored in Postgres (kv namespace `opus-map-template`) and added to the Compass tree as `opus-map-template` resources (rid `ri.opus.main.map-template.<uuid>`, GraphQL kind `MAP_TEMPLATE`, app path `/workspace/map/template/{rid}`), so they survive restarts, rename and move like maps. missing definition fields are defaulted on write (`parameters`, `consumableObjectTypes`, `layers`, `layerGroups`, `styles`, `flyTo`, `ui`). metadata timestamps and error names are local choices. missing templates and folders return Conjure-style 404 responses, while invalid definitions return 400.

## limits

tiles are described below. graph pointers and scenarios live in `vertex.ts` and are described in `docs/apps/vertex.md`. bundle `57441bede7b9e053d7d07fd4539ea7281ef33c4320843e89918a1d11549c6764.js` shows that successful scenario results call `GET /fork/{forkRid}/view`, while the scenarios service tables define `POST /scenarios/v2/scenario/save`, `POST /scenarios/v2/scenario/{scenarioRid}/apply`, and `POST /scenarios/v2/run/save`. those routes now persist the passed scenario or run and `apply` materializes a stored fork view from `forkOverrides`, so the client-side cache layer and post-run fork reads no longer fall through. `/fork/{forkRid}/view` and `/fork/{forkRid}/v2/view` both return `{fork: {forkRid, objectProperties, editedSeries}}` from sqlite.

scenario runs now execute with a passthrough runner: `GET /scenarios/v2/run/{rid}/result` returns a `success` with one input and one output fork per model config node, and `.../debug` returns per-node `startedAt` and `finishedAt`. a cyclic model graph returns a `runtime` failure. see `docs/apps/vertex.md` for the shapes.

## tiles

an earlier note said no bundle references these routes. that was wrong: the TileServiceV2 and TileStatusService tables in `c9241d1952c474fc0df57d6a28be77c9a40ee59ec4cdd7a2a68521ad80239838.js` define them with the service prefix, not the full `/opus-server/api/tiles` string. `server/services/opus-tiles.ts` implements them.

- `GET /tiles/v2/object-set/{objectSetRid}/{zoom}/{xTile}/{yTile}` returns a Mapbox vector tile (version 2, extent 4096, layer `objects`) as `application/octet-stream`. it resolves a temporary object set from object-set-service, decodes each object's geohash property (`geohashProperties` in `server/lib/geo.ts`) and emits one point per object that falls inside the tile. every feature carries `objectRid`, and each `properties` query value adds that raw column. at most 50000 objects are read per tile. a tile with no points is an empty body, which Mapbox treats as an empty tile. unknown object sets return 404 `TileServiceV2:ObjectSetNotFound`, and coordinates outside the zoom level return 400. the `geometry` and `globalBranchRid` query parameters are ignored.
- `POST /tiles/v2/choropleth/{objectSetRid}/{zoom}/{xTile}/{yTile}` is `getObjectSetAggregationTile`. the body is `{grouping, expressions, excludeEmpty}`. a geohash grouping, `{type: "geohash", geohash: {property, precision}}`, groups every object of the set by geohash cell and returns each cell that touches the tile as a polygon, clipped to the tile, in a layer called `aggregation`. each feature carries `geohash`, the column the map uses as its id, and one number per entry of `expressions`, keyed by its `name`. an expression is an `aggregation` (`count`, `min`, `max`, `mean`, `sum` of a property) or an `operation` (`add`, `subtract`, `multiply`, `divide`) on two expressions. a value that cannot be computed, such as the mean of a property no object has, is left out. a request without a grouping gets an empty tile. the Map's choropleth layer sends the other two groupings.
  - `{type: "link", link: {link, geometry, boundaryObjectTypeRid}}` follows the link from the set to the boundary object type and draws the polygon in `geometry` of each linked object. the id column is the rid of the boundary type's primary key.
  - `{type: "boundaries", boundaries: {property}}` finds the boundary tileset whose `valueTypes` name the value type of the property. the client's tileset carries no geometry, so an administrator adds `source: {objectTypeRid, geometryProperty, keyProperty}` to the entry, which points at an object type that holds the polygons. the id column is `tileFeatureProperty`. a tileset without a source answers 400.
  - `excludeEmpty: false` also draws the boundaries that no object of the set belongs to.
- `GET /tiles/v2/status` returns local capabilities `{objectSetTiles, choroplethTiles, tileFormat}`. Object set support reads `objectSetTilesEnabled` from the persisted organization map configuration, defaults to enabled, and includes the currently renderable ontology object type RIDs. The client never reads this response, so the shape is ours.
- `GET /tiles/v2/boundaries` reads `boundaryTilesets` from the same configuration, returning `{tilesets: [...]}` or an empty list. Administrators configure the list through the existing `PUT /config/map/org/{orgRid}` operation. Entries preserve the client fields `valueTypes: [{valueTypeApiName, tileFeatureProperty}]`, `minZoom` and `maxZoom`. This is discovery of administrator-provided tilesets, not boundary geometry generation or choropleth aggregation.
- `POST /tile-status/batch` takes an array of object type rids and returns a map from rid to a union. the client only checks `type === "success"`, which would switch Vertex and Map to OQL high scale loading through a different tile path. this installation computes no OQL tiles, so geohash types answer `notComputed` and others `unsupported`, and the client keeps loading through object sets. Disabling object set support in organization configuration changes the status to `unsupported` with a disabled reason. All three discovery/status operations read postgres and are tested with configuration changes and restoration in `server/test/opus-tiles.test.ts`.

the tile worker of the map widget (`0039562d...js` in aip-analyst-app, and the workshop map plugins) calls `getObjectSetTile` and `getObjectSetAggregationTile`. a grid layer asks for precision 3 at zoom 0, 4 at zoom 4, up to 9 at zoom 15. the routes are proven by `server/test/opus-tiles.test.ts`, which decodes the protobuf independently, not by a screen.

## map app additions

`GET /config/map` now also returns `apiKeys: {}` and `disableDefaultMapboxBaseMaps: true`. `GET` and `PUT /config/user` persist user settings, and `GET /tiles/v2/boundaries` returns configured boundary tilesets (empty by default). `docs/apps/map.md` explains why the Map app needs each of them.

## Gaia basemaps

`GET /config/map` supplies Streets, Dark, Satellite and Streets and Satellite through `customBaseMaps`. each entry is `{type: "mapbox", mapbox: {id, name, attribution, mapboxSource, mapboxDisplay, mapboxGlyphs}}`. the first entry is the default. the organization config uses the same defaults.

client bundle `c9241d1952c474fc0df57d6a28be77c9a40ee59ec4cdd7a2a68521ad80239838.js` reads these entries as `controlPanelBaseMapId`; `e6o` builds a version 8 style from the sources, layers and glyphs. it does not copy a sprite URL. the handler removes sprite-dependent icons and patterns while retaining text labels.

`server/data/basemaps/liberty.json` and `dark.json` are snapshots of [OpenFreeMap Liberty](https://tiles.openfreemap.org/styles/liberty) and [Dark](https://tiles.openfreemap.org/styles/dark), retrieved on 2026-11-13. config responses do not require an upstream fetch. browsers request tiles and fonts directly from OpenFreeMap.

Satellite uses EOX's `s2cloudless_3857` layer, with 256 pixel tiles and WMTS matrix set `g`. the URL orders coordinates as zoom, row, column. [EOX WMTS capabilities](https://tiles.maps.eox.at/wmts?SERVICE=WMTS&REQUEST=GetCapabilities) identifies this layer as CC BY 4.0 and requires credit for modified Copernicus Sentinel data 2016. the source and basemap metadata include EOX and license links. Streets and Satellite adds Liberty's text labels with white text and dark halos.

Gaia's attribution selector `e6g` does not handle `controlPanelBaseMapId`, so these credits are not visible on the map. this client limitation is recorded in `docs/todo.md`; no bundle was modified.

verified on port 5404 with Playwright's `chromium.launch()`: the empty picker was reproduced first, then Streets, Dark, Satellite, Streets and Satellite, and a switch back to Streets rendered with no page exceptions or console errors. tile requests returned 200 from both providers. screenshots and the request log are in `/tmp/todo-gaia-basemap/`. `npx biome lint` passed for the changed TypeScript and JSON files, and `bun test server/test/batch-31.smoke.test.ts` passed all nine tests.

## map save verification on 2026-11-13

the browser submitted `POST /map-v2` with `name`, `parentFolderRid`, and `map` after adding airports, searching around to flights, styling by Delay min, and applying a timeline filter. the response supplied `mapRid`, and the client navigated to `/workspace/map/view/{mapRid}`. `GET /map-v2/{mapRid}` returned the definition under `map.definition`, including `layers`, `styles`, `timeSelections`, and `ui.isTimelineOpen`. this verifies the existing process-local save handler. the saved view fails on missing client chunk 87806 before rendering. reopening and sharing remain unverified. see `docs/apps/map.md` for the missing asset hashes.

## quick basemap selection

`patches/map-basemap.js` exposes the existing Gaia picker in the top-right toolbar and opens its native tileset menu on the first click. the native menu and selection handler remain responsible for rendering and switching. the patch adds keyboard access and closes the picker after choosing a configured basemap. the existing elevation and altitude controls remain in the native popover.

bundle `c9241d1952c474fc0df57d6a28be77c9a40ee59ec4cdd7a2a68521ad80239838.js` contains the native `eY8` picker and `eKA` launcher. neither accepts a config option for toolbar placement or direct menu opening. `eY7` lists `customBaseMaps`; the default resolver reads `useAsDefault` from the union payload. no bundle edits or replacement picker are needed.

`PUT /config/user/basemap` is a local extension accepting `{basemapId}`. it validates against the effective organization configuration and stores the preference under the current user's `me.id` in the Postgres kv namespace `opus-user-settings`. the current auth model has one local user. `GET /config/map` marks that user's configured choice with `useAsDefault`; organization configuration reads remain unchanged. if an administrator removes the preferred tileset, the client uses the organization default.

native `PUT /config/user` sends `{settings: {...}}`, while GET expects the settings object without that wrapper. the handler now preserves this contract and stores those settings in the same file without overwriting the basemap preference. saved maps retain their own renderer configuration.

headless Playwright on port 5560 verified Streets, Dark, Satellite, Streets and Satellite, successful tiles from both providers, menu dismissal, Enter and Escape, reload, a fresh browser context, and preference recovery after a server restart with no console errors or page exceptions. invalid basemap identifiers return 400, and native user settings round-trip without the request wrapper. `scripts/map/check-basemaps.ts` repeats these checks and writes screenshots and tile response records to `/tmp/fossantir-basemaps`. the basemap-switcher item was absent from this checkout's `docs/todo.md`, so no unrelated item was removed. existing missing attribution and Marketplace example failures remain listed there.

a later full repeat rendered all four basemaps but caught an intermittent `MapboxLanguage` exception. module 427820 in `74c2a74d...js:3492:197582` requires a source URL containing `mapbox.mapbox-streets-v8`. the renderer attaches that plugin without checking the basemap type. a dummy source URL was falsified to bypass the check, fixing the intermittent failure.

## graph service v2

`server/services/vertex.ts` stores graphs, UI states and pointers in its existing SQLite store. Bulk graph and metadata reads filter requested identifiers, and pointer create, lookup, update, publish, revert, history and object/type/subject queries operate on stored graphs. `POST /graph/published/{rid}` updates the supplied graph state or subgraphs on a published graph; an unpublished or missing graph is rejected. `GET /legacy-graph/{rid}` reads the same graph in the `{graph}` wrapper.

Versioning is opt-in through `POST /graph/{rid}/enableVersioning` with `{changelog, autosaveConfig}`. The existing `PUT /graph/{rid}` writes immutable manual snapshots, or autosaves when `isAutosave` is true. `maximumCount` bounds retained autosaves on write, when `PUT /graph/{rid}/autosaveConfig` lowers the limit, and when `enableVersioning` updates configuration on an already versioned graph. Snapshot reads use the version and optional autosave index, and revert creates a new manual version from the selected snapshot. Version histories, autosaves and configuration persist in the Postgres kv namespace `vertex-graph-versions`. History entries expose `versionNumber` or `mostRecentManualSave` and `autosavesSinceLastManualSave`, `createdBy`, `createdOn`, and optional `changelog`. Restored graph contents retain their original identifier. A versioned graph GET and save return histories and config.

Graph templates use the Postgres kv namespace `vertex-graph-template` and Compass resources of type `vertex-graph-template`. Create takes `name`, `parentFolderRid`, `parameters` and `subGraphs` and returns `{graphTemplateRid}`; get returns the definition directly, update merges the supplied definition, duplicate makes an independent resource, metadata returns `{rid, name, objectTypes}`, and bulk returns `{graphTemplates: {rid: definition}}`. Metadata derives object types from subgraph `consumableObjectTypes` unless explicitly provided. These response details and the published mutation are local choices inferred from the client; no captured GraphServiceV2 bodies are available. `server/test/graph-v2.test.ts` exercises the graph, pointer, template and history operations with traced state reads and writes. In particular it verifies all fourteen legacy GraphServiceV2 operations for version snapshots, autosaves, revert, versioning configuration, published mutation and template CRUD against the SQLite graph store and Postgres KV history; the checked-in operation inventory still reports the older unhandled verdicts and needs regeneration. `scripts/operations/extract.ts` binds `GraphServiceV2` to `opusServerApi`; specific 404s for nonexistent sample RIDs are handled responses, not catch-all stubs.

## Versioned scenarios

`/scenarios/v2/versioned` creates a saved or temporary scenario pointer. Saving a temporary scenario promotes the same pointer and records its name and parent. `GET` and `POST /scenario/v2/versioned/{rid}` read and advance `versionedScenario.latest`. Each revision has its own `scenarioRid` in the existing Vertex scenario store and is readable through the ordinary scenario endpoint.

The five VersionedScenarioService operations resolve to `opusServerApi` in a fresh extraction. The `docs/reference/operations.json` rows that list them as unresolved came from a stale `dist/operations/extracted.json`. The r17 rerun handles all five and traces each one live with `sqlite` state from `server/test/versioned-scenario.test.ts`.

## forks

ForkService resolves at `/opus-server/api/fork`. `POST /fork` creates a durable fork in PostgreSQL kv namespace `vertex-forks`, from a fork object or `{fork: ...}`, returning `{forkRid}`. `GET/POST /fork/{forkRid}` read and patch the stored fork; updates preserve unspecified fields. `GET/POST /fork/{forkRid}/status` read and replace status. Updates return 204. `GET /fork/{forkRid}/view` and `/v2/view` return `{fork: {forkRid, objectProperties, editedSeries, editedObjects, createdObjects, ...}}`; edited object IDs are derived from changed object properties unless explicitly supplied. All reads still support scenario-generated forks in the existing Vertex SQLite store. The mutation envelopes and default `OPEN` status are inferred locally; bundle clients specify these methods and paths but do not provide mutation callsites or captures.

`server/test/fork-service.test.ts` creates a fork, edits it, queries both views, changes status and reads it back. All seven operations show PostgreSQL activity in successful traces; scenario view compatibility is checked by `vertex-scenarios.test.ts`.
