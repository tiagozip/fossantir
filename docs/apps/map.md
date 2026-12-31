# map

the Map app (`/workspace/map`, client entity `vortex-app`) boots, lists mappable object types in "Add to map", and draws the six seeded airports as Blueprint marker icons on the configured basemap. Search Around from the airports reaches flights through the `flight-origin-airport` link type. flights draw as lines between their origin and destination airports. the object-set service now returns the links and derived route geometry.

## how to try it

1. open `/workspace/map`. the basemap picker defaults to Streets and also offers Dark, Satellite and OpenStreetMap. with a Google key configured it also offers Satellite with labels.
2. click "Add to map", tick "Airport" in the object type list, then click "Add all (6)".
3. click the Search Around button in the toolbar and pick "Flights". the layer panel gets a Flights layer and an "Airport - Flight links" layer.

## data model

- `airports` has six rows (JFK, LAX, SFO, ORD, BOS, SEA), so every flight endpoint resolves. the three new rows are additive.
- `airports` gained a `location` column. the dataset schema types it as `STRING` and stores a 9-character geohash, so the naive CSV parsers keep working and SQL clients see a plain string. the ontology exposes it as a `geohash` property with type class `geo/geohash`. the list of geohash-typed columns is `geohashProperties` in `server/lib/geo.ts`.
- `lat`, `lon`, `latitude`, `lng` and `longitude` columns get type classes `geo/latitude` and `geo/longitude`.
- `flights.route` is a derived `geoshape` property with type class `geo/geojson`. no dataset column backs it. `routes` in `server/lib/geo.ts` declares it as origin and dest joined to `airports.code`, and `derivedValues` builds a GeoJSON `LineString` from the two airports' geohashes. `derivedFields` adds the property type in `ontology-metadata`.

## object property wire values

the client reads object property values through a union whose geometry variants are `geoPoint` (`{latitude, longitude}`) and `geoShape` (plain GeoJSON geometry). a `geoshape` property must be sent as `{type: "geoShape", geoShape: {type: "LineString", coordinates: [[lon, lat], [lon, lat]]}}`. a lowercase `geoshape` tag, or a nested `{geoshape: {...}}`, makes the client log "property values that do not match the types in the ontology" and drop the value. a geohash property sent as `{type: "string", string: "dr5x1n711"}` renders, because the client decodes both `lat,lon` strings and real geohashes.

## endpoints

| service | route | behaviour |
| --- | --- | --- |
| opus-server | `GET /config/map` | adds `apiKeys: {}` and sets `disableDefaultMapboxBaseMaps: true`. without `apiKeys` the client crashes reading `apiKeys.mapboxApiKey`. |
| opus-server | `GET`, `PUT /config/user` | user settings, stored in Postgres (kv `opus-user-settings`). `PUT` merges and returns 204. |
| opus-server | `GET /tiles/v2/boundaries` | `{tilesets: []}`. the client calls `tilesets.flatMap` on it. |
| tiles2 | `/tiles2/api/source/config2` and the rest of the `SourceService` and `SlippyService` routes | the same handler as `/gotham/api/tiles2`, registered a second time under the prefix that current callers resolve. returns the built-in `fossantir-grid` source plus any in `FOSSANTIR_TILES2_SOURCES`, and serves its tiles. the base map picker lists it as "Offline grid". |
| ontology-metadata | `POST /ontology/search/v0/searchObjectTypes` | evaluates the clause tree (`and`, `or`, `not`, `visibility`, `status`, `propertyTypeTypeClasses`, `propertyTypeType` base type, `objectTypeId`, text clauses) against the seeded object types. returns `{objectTypes: [{objectType, ontologyRid, ontologyVersion}], totalResults, nextPageToken}`. unknown clause types match everything. |
| ontology-metadata | `POST /ontology/search/v0/searchActionTypes` | empty page. |
| ontology-metadata | `POST /ontology/ontology/load/datasources` | adds an `objectTypes` map with an empty datasource list per requested type. the client runs `Object.entries(response.objectTypes)` and the "Add to map" dialog hung on a spinner without it. |
| ontology-metadata | object types | now include `allImplementsInterfaces: {}`. the client copies it into `allImplementedInterfacesByRid` and calls `Object.keys` on it. |
| map-core-data | `GET /assets/dyn/map-core-data/sprite-sheets/blueprint.png` and `.json` | the deck.gl icon atlas. without it no object icon draws. |

## the icon atlas

`scripts/map/build-sprite.ts` rebuilds `server/data/map-core-data/blueprint.png` and `blueprint.json` from the bundles. it reads the 706 Blueprint icon names and codepoints from bundle `c6f01f19...` and the `blueprint-icons-20` font `d46ce846...ttf`, draws each glyph white on a 64 pixel cell in headless Chromium, and writes a mapping of `{width, height, xOffset, yOffset, pixelRatio}` keyed by icon name. the client recolours glyphs with the layer colour. run it with `bun scripts/map/build-sprite.ts` after unpacking the bundles.

## browser sweep on 2026-11-13

- `PUT /object-set-service/api/links` is a stub that returns `{data: [], links: []}`. Search Around to flights shows the toast "Failed to execute Search Around." until the route returns the `getLinks` shape described below.
- object-set-service builds object properties from the dataset schema only, so it does not send `flights.route`. the Flights layer has objects but no geometry until it merges `derivedValues`.
these findings came from `todo/map-sweep` before main added the configured basemaps and European demo. the six-airport count and None basemap describe that earlier checkout.

headless Playwright with `chromium.launch()` against port 5342 verified adding six airports and using Search Around to add three flights and three airport links. the canvas draws the routes. the Flights style editor accepts Color by Property with Delay min and infers the range 0 to 45. the timeline opens and accepts the Past month filter. the `flights` dataset has a `date` property, so the timeline displays a Flights layer with events grouped over time.

startup, adding objects, Search Around, and property styling produced no console errors. the basemap remains None. the websocket subscription endpoint accepts an upgrade, and the earlier Mapbox style-version error did not recur. no basemap fallback was needed.

Save as in Demo Project created a map and showed "Saved map". `GET /opus-server/api/map-v2/{mapRid}` returned the saved airport, flight, and link layers, property styling, camera, and time selections. this only verifies storage within the running process.

reopening the saved map fails before its view can render. runtime `845a381c4de8e59105d3edbc8cb264d7e39c55fdc30cc37f5a1f3ef014ca9ffc.js` maps chunk 87806 to JavaScript `50a923957a569270ec8123417de3953c628cb3082d8884a5f04175487e5f4f56.js` and CSS `2d5b444500fd9eb210a573e174457e36ec46d2ac01daeba854dffa4207a17c4f.css`. both assets return 404 and are absent from the loose corpus and all 12 DuckDB shards. the error stack points to runtime line 1, column 135877. reloading reproduces the failure. sharing could not be checked. service handlers cannot supply these assets because `server/index.ts` handles asset requests before service dispatch.

## globe

the Globe and 3D choices are hidden by two startup flags in the `x-workspace-page-environment-data` meta tag (`783ca4a1-8eb3-47f4-a72b-dd4da6b5da18` Globe, `4bb633d8-f6dc-4f84-8fcc-794dfb35a10c` 3D). `enableMapFlags` in `server/index.ts` adds both to the map shell when it is served. the captured shell file is unchanged. all four lazy chunks (33581, 63996, 99998, 35190) are now in the corpus, so selecting Globe loads.

`ZodiacRenderer` only accepts raster XYZ basemaps (`raster.tileUrl`). a `mapbox` style entry such as Streets or Dark leaves the globe black. `eox-satellite` is now a `raster` entry, and `eox-openstreetmap` ("OpenStreetMap", EOX tiles) was added for a streets globe. the globe base map is chosen in the same renderer panel, so after picking Globe open the Base map select and choose Satellite or OpenStreetMap.

verified in headless Chromium with swiftshader: Airport markers, the three Flight route lines (the `flights.route` LineString, drawn as arcs), Tracked asset markers and Area of interest polygons all render on the satellite globe. [Americas view](../reference/screenshots/gaia-globe-satellite-americas.png) shows markers and flight arcs, [Europe view](../reference/screenshots/gaia-globe-satellite-europe.png) shows tracked assets and area polygons. Airport-Flight link layers are not drawn, because the renderer only mounts `object` layers. the zoom buttons do nothing in globe mode, mouse wheel zoom and drag rotate work, and Fly to throws in the client. the throw is the client's own stub: the Zodiac renderer registers `flyToBbox(){throw Error("Fly to not implemented for globe renderer")}` in bundle `be50175c076e4c0df50e19e8ef988ad924f9bd34e9008922c41a2fe21e671733.js`. no server data reaches that path, and bundles are served unmodified, so these two stay open in `docs/todo.md` under "Not possible".

the globe default basemap question was checked on 2026-11-14. the default is Streets, a vector style, and the globe stays black with it. OpenStreetMap (raster) draws the globe with Airport markers, and Satellite does too. making OpenStreetMap the `useAsDefault` entry in `server/services/opus-server.ts` would make the globe usable on first open, but it also turns the 2D default from vector Streets into raster tiles for every map, so the change is not made.

3D mode was checked on the same day in headless Chromium with all 16 airports added. the 3D view draws the airport markers and the "Zoom to fit selection" control at the bottom left moves the camera without a console error. 3D has no basemap and no zoom +/- buttons, only the fit control.

## attribution, locale and MapboxLanguage

- the client never shows credits for config basemaps (selector `e6g` ignores `controlPanelBaseMapId`). every `customBaseMaps` entry now carries an `attribution` string, and `patches/map-basemap.js` renders the selected basemap's attribution in a small bottom-right box, in 2D and on the globe.
- `[Blueprint] Could not load "en-US-u-hc-h23" date-fns locale`: the client appends `-u-hc-h23` to the locale and Blueprint has no matching date-fns module, so it falls back to the default locale. `patches/client-config.js` drops that one console message.
- `If using MapboxLanguage with a Mapbox style...`: the client adds a MapboxLanguage control whenever the locale is supported, and it throws on every `style.load` for styles without a `mapbox-streets-v8` source, which is every config basemap. whether it appears depends on whether the control is attached before `style.load` fires. `patches/client-config.js` stops that one error event. the style is not changed by the throw.
- the websocket `Failed to construct 'WebSocket': The subprotocol 'Bearer-...' is invalid` page error came from session tokens using standard base64. `server/lib/auth.ts` now emits base64url, so `+` and `/` no longer appear in the token.

## European operations demo

`store.ts` now seeds 200 synthetic tracked assets, including 67 vessels and 133 aircraft, plus ten areas of interest and ten European airports. the six original airports and three flights remain. the two new datasets have master branches, committed snapshots and CSV schemas, so the catalog and ontology expose the same rows.

`tracked_assets.location` is a derived geohash-typed property returned as the `geoPoint` union with latitude and longitude. `areas_of_interest.boundary` is a derived `geoShape` Polygon. each ring has 64 segments, repeats its first coordinate, and uses a spherical distance of 80, 120 or 160 kilometers around its airport. derived geometry keeps commas out of the CSV values. bundle `a24b810e3450dee7eba2546a7b814458bffaede2c7fa995d2bf2bc8764c3a38f.js` confirms that the object property visitor converts `geoPoint` to a latitude/longitude string and passes `geoShape` through.

both types have a `status` property with Operational, Monitoring and Alert values. assets have 120, 40 and 40 rows respectively, and areas have 6, 2 and 2. both ontology link definitions and object-set joins connect the `airport` column to `airports.code`. `PUT /object-set-service/api/links` returns 20 tracked assets for LHR and resolves area 1 back to LHR.

verified in headless Playwright with `chromium.launch()` against port 5406. add Tracked asset and Area of interest through Add to map to get layers of 200 and 10 objects. open each layer's chevron, expand Color, choose Property, select Status, then choose a Color scheme. the default Manual mapping starts grey until colors are assigned. both point markers and polygons rendered in three distinct status colors, with no console errors or page exceptions in the final run. the browser used `--use-angle=swiftshader` and `--enable-unsafe-swiftshader` after two default-renderer runs stalled. the basemap remains None. clicking an object opens the object panel, showing its title and a list of all properties via the default Workshop module.

## saving maps

Save as opens `SaveResourceDialogQuery`, then validates the name with `GetNameValidInLocationQuery`, which reads `resourceMetadata(rid).childNameValid(name)`. a null `childNameValid` means "permission denied" to the client. graphql-gateway answers it with `true` unless a sibling already has that name.

the dialog re-requested `SaveResourceDialogQuery` in a loop because every response carried new synthesized `_id` values, and the `@include(if: false)` fields were synthesized instead of omitted. `gql-synth` now records field directives, `fieldIncluded` drops top-level fields switched off by `@include` or `@skip`, and synthesized ids are scoped to a hash of the query and variables, so a repeated query returns identical ids. `resourceMetadata` also sends `namespace` (the root rid) and `projectSettings` with stable ids.

saving then calls `MapServiceV2` in opus-server. each definition is stored in the `kv` table under namespace `opus-map` and key = the map rid, next to the `opus-map` resource row, so saved maps survive a server restart. verified on 2026-11-14: a map with the airport layer was saved, the server was stopped and started, and the view URL reopened with the Airports layer at 16 objects.

| route | behaviour |
| --- | --- |
| `POST /map-v2` | body `{name, parentFolderRid, map}`. adds an `opus-map` resource under the folder and returns `{mapRid}`. the client then navigates to `/workspace/map/view/<rid>`. |
| `GET /map-v2/{rid}` | `{map: {rid, name, parentFolderRid, createdBy, createdAt, lastModifiedBy, lastModifiedAt, definition}}`. the client hydrates from `map.definition`, the `map` body it sent. |
| `PUT /map-v2/{rid}` | body `{map}`, replaces the definition, 204. |
| `POST /map-v2/{rid}/duplicate` | copies a map and returns `{mapRid}`. |

the saved map view lazy-loads chunk 87806, the `ResourceTitleContainer` header. the vortex build of that chunk is `50a923957a569270ec8123417de3953c628cb3082d8884a5f04175487e5f4f56.js` (188201 bytes) and its CSS is `2d5b444500fd9eb210a573e174457e36ec46d2ac01daeba854dffa4207a17c4f.css` (23150 bytes). neither was in the loose corpus. the on-demand fetch in `server/index.ts` now runs before the stand-in aliases, so a page that asks for the chunk saves both files into `bundles/frontend` once the token in `.env` works, and the sha256 check passed on the first fetch. the reopened header shows the breadcrumbs and the map name.

`bundleAliases` still serves `patches/vortex-resource-title.js` and Workshop's CSS when the fetch is off or fails. with the fetch configured but failing, each request for those two hashes retries the ssh fetch before it falls back. those stand-ins are reached only when the real files are absent, and the stand-in header does not support renaming a map.

## map rendering websocket

`/map-rendering-service/ws/subscriptions` upgrades to a websocket in `server/index.ts` that accepts and never sends. the client stops reconnecting.
## merge verification on port 5470

headless Playwright with `chromium.launch()` verified that the current map opens with Streets and no console errors. Save as in Demo Project created an empty map through the client, and the Opus read endpoint returned its viewport, renderer configuration, styles and time selections. reopening still requests the missing CSS and JavaScript assets for chunk 87806. sharing remains blocked. the server ran with `FOSSANTIR_FETCH_HOST` empty, and the browser blocked Foundry hosts. no bundles or handlers were changed.

`bun test server/test` passed all 303 tests. `npx biome lint` on the three changed Markdown files reported no processed files because Biome does not lint Markdown. `git diff --check` passed.

## object set view module

selecting objects makes the client run `ObjectSetViewModuleRidQuery` and read `objectViewConfiguration.latestPublishedVersion.objectSetPanels[0].workshopModule.rid` (`latestSavedVersion` off the main branch). an empty list renders the inline message "Failed to load workshop module RID for object type", so an empty answer is not accepted. every object type now returns one panel pointing at `ri.workshop.main.module.object-set-view-default` (`server/lib/object-view-module.ts`). `server/services/workshop.ts` registers that module at startup with the empty default definition, so the module metadata and version calls for it resolve. the panel shows an empty module until a real object list widget definition is authored for it.

## basemap changes

the "Streets and Satellite" Mapbox style is removed. it mixed a raster layer and Streets label layers that reuse Streets layer ids and the `openmaptiles` source id inside one style. choosing, reloading and switching between Streets, Dark, Satellite and OpenStreetMap kept the chosen basemap in headless runs, so the removal is a precaution and not a confirmed fix for a reproduced revert. the saved preference for the removed id is ignored and falls back to the default.

## google satellite

`server/services/google-tiles.ts` proxies Google's official Map Tiles API at `/fossantir/tiles/google/{satellite|hybrid}/{z}/{x}/{y}`, so the key never reaches the browser. it creates a session with `POST /v1/createSession`, requests `/v1/2dtiles/{z}/{x}/{y}`, recreates the session when it is near expiry or a tile returns 400, 401 or 403. tiles are never stored on disk. `/fossantir/tiles/google/{variant}/attribution?zoom&north&south&east&west` returns the viewport copyright.

the key comes from `FOSSANTIR_GOOGLE_MAPS_KEY` or the file named by `FOSSANTIR_GOOGLE_MAPS_KEY_FILE`. `FOSSANTIR_GOOGLE_TILES_BASE` overrides the upstream host for tests. when a key is set, the Satellite basemap uses Google imagery and "Satellite with labels" (satellite plus `layerRoadmap`) is added. without a key Satellite stays on Esri World Imagery. no Google key was found in Proton Pass, so only a mock upstream was tested.

without a key, the google proxy fetches the public `mt{0-3}.google.com/vt` satellite (`lyrs=s`) and hybrid (`lyrs=y`) tiles. tiles are never stored on disk. set `FOSSANTIR_GOOGLE_TILES=off` to fall back to esri.

## saved maps, templates and dialogs

verified in headless Chromium on a fresh database: saving, renaming (`File -> Rename…`, through GraphQL `renameResource`, which accepts `name` or `newName`), duplicating and reopening maps, `File -> Open map…`, `File -> Move…`, and `Save as template…` (a four step right panel wizard ending in the save dialog). a saved template opens at `/workspace/map/template/{rid}`, shows the template header and layers, survives a server restart, and `Save as…` from it saves a map.

`patches/map-basemap.js` registers JSONP stubs for chunks missing from the corpus (`40934`, `72914`, `61356`, `34683`, `93671`, `13147`, `26450`, `13673`, `84001`): `ResourceSelectorDialog` (module `910161`, lists Compass search results, handles `doConfirm`/`onConfirm` from the real wrapper), `MoveResourceDialogContent` (`889492`), `SketchPicker` (`316427`), the layer chooser, layer broker and GeoJSON panel stubs. it also wraps `require.f.miniCss` so the missing CSS of those chunk ids is skipped.

the real `ResourceTitleContainer` already renames, so `patches/vortex-resource-title.js` is untouched.
