# tiles2

`tiles2` owns `/gotham/api/tiles2`, and the same handler is registered again as `tiles2Api` under `/tiles2/api`, the prefix the Map app calls.

the corpus includes the `SourceService` and `SlippyService` contracts. current callers resolve `tiles2Api`, while the endpoint registry retains the older `tiles2` key. this module makes those contracts available under the assigned legacy prefix. no bundle resolves the legacy `tiles2` key. every caller in the corpus resolves `tiles2Api`, and the only mention of `tiles2` as a string is the base map type tag. the legacy prefix is therefore compatible by construction: both prefixes use one handler factory, and `server/test/tiles2.test.ts` asserts identical status and body for every endpoint under both.

## sources

the module advertises sources from two places.

- `fossantir-grid` is a built-in source. it is on by default and `FOSSANTIR_TILES2_GRID=off` removes it. its tiles are generated locally in `server/lib/tiles2-grid.ts`: a 256 px PNG with a graticule whose spacing follows the zoom, the equator and prime meridian drawn darker, and the `z/x/y` address printed in the corner. it declares `WEB_MERCATOR` + `IMAGERY`, zoom 0 to 22 and `effectiveResolution` 256. it is a real, offline slippy source, not a map of the world.
- `FOSSANTIR_TILES2_SOURCES` is a JSON array of `{id, title?, description?, attribution?, tiles, minZoom?, maxZoom?, tileSize?, headers?}`. `tiles` is an upstream XYZ url with `{z}`, `{x}` and `{y}`, and `id` must match `[a-zA-Z0-9-]+` (the client only accepts that charset in tile urls). each entry becomes a source and tile requests are proxied to the upstream url with the optional headers. nothing is fetched unless the operator configures it.

a source config is `{title, description, attribution, bounds:{northEast,southWest}, layerPriority, slippyExt:{minZoom, maxZoom, effectiveResolution, supportedFormats:[{tiling, dataFormat}], settingsPerTilingScheme:{WEB_MERCATOR:{zoomBounds}}}}`. the client reads `slippyExt.supportedFormats`, `minZoom`, `maxZoom`, `effectiveResolution` and `title`.

## endpoints

- `GET /source/config` returns a map of source id to config. `GET /source/config2` returns `{successful, errors}` with the same map under `successful`. the Map app calls `config2` on load, builds a `tiles2` base map entry per source and lists it in the base map picker (shown as "Offline grid").
- `PUT /source/config` and `PUT /source/config2` accept `{sources:[...]}`. unknown ids come back in `errors` as `"Source not found"` (the exact remote error shape was not recovered). non-string ids give 400 `SourceService:InvalidSources`.
- `GET /source/config/{id}` returns the config, or 404 `SourceService:SourceNotFound`.
- `GET /slippy/style.json?source=<id>` (repeatable) returns a Mapbox style v8 with one raster source per id, whose `tiles` point at this server's `/slippy/{id}/{z}/{x}/{y}?format=IMAGERY`, and one raster layer each. no `source` gives an empty style. unknown ids give 404. the client rewrites the tile url to the `/api/experimental/map-tile-resources/` proxy path itself.
- `GET /slippy/{id}/tiles2-metadata.json` returns `{sourceId, title, bounds, ...slippyExt}`.
- `GET /slippy/{id}/layer.json` is the Cesium quantized-mesh descriptor. A configured source with `format: "CESIUM_QUANTIZED_MESH"` returns metadata derived from its URL, zoom range, bounds and requested layout. Imagery sources return 404 `SourceService:FormatNotSupported`.
- `GET /slippy/{id}/{z}/{x}/{y}` (an optional `.png` suffix is accepted) returns `image/png` for the grid, or the proxied upstream body. `format` defaults to `IMAGERY`, another format gives 404 `FormatNotSupported`. a tile outside the zoom range or the `2^z` grid gives 400 `SourceService:InvalidTile`. a failing upstream gives 404 `SourceService:TileNotFound`.

vector tiles (`MAPBOX_VECTOR_TILE`), terrain (`TERRARIUM_ELEVATION`, `MAPBOX_ELEVATION`, `CESIUM_QUANTIZED_MESH`) and the `glyphs`/`sprites` paths the style proxy allows are not served, since no source declares them.

## evidence

`678309808b9301063c5fea7171077f350fd0ee794edddcec83f25473c208aea6.js` contains the source list consumer, which reads `errors` and `successful`. `d3971d9857ea0e5bf3952099d793bce3035f078459a51b6c2ba910a27afbd1a4.js` contains the SlippyService contract and style consumer. `a988e1f4b43f0329d2d768f642ff338d63e882241f182e9ffa11b3ef9819553b.js` contains the binary slippy request. there are no captured tile responses.

verified with curl and with headless chromium on port 6317 (`/workspace/map`): `GET /tiles2/api/source/config2` returned the grid, the Base map select listed "Offline grid", and choosing it made the client request `/tiles2/api/slippy/fossantir-grid/{z}/{x}/{y}?format=IMAGERY`, all 200, with no page errors and no `[stub]` lines for tiles2. `server/test/tiles2.test.ts` covers both prefixes, the grid, the PNG tiles, the upstream proxy and the off switch.
