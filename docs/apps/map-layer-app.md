# map-layer-app

`/workspace/map-layer-app/` is the Map layer editor (client entity `map-layer-app`, bundle version 6.560.17). it creates and edits reusable map layers: vector, raster, object and Mapbox JSON definitions with a live layer preview.

## shell

`har/shells-new/map-layer-app.html` is not shipped, so `server/shells/map-layer-app.html` was derived from `server/shells/map.html`. it keeps the Map shell's embedded config and loads the app's own assets:

- `7c320f6c…js` sets the SLS asset variables, `1062ff19…js` is the rspack runtime and `107dcaa9…js` is the main chunk. the stylesheet is `dce1b7aa…css`.
- the shared DLL scripts must be the variant that holds every module id the app imports. the first variants tried gave `Cannot read properties of undefined (reading 'call')`. the working set is react `84c7bc74`, blueprint-icons `1a35a843`, blueprint-core `1e7cdbe0`, security-context `73e9a728`, graphql `6ef1cea2`, intl-messageformat `074b50a4`, polyfills `c9553e5c`, request-tracing `2cf5674e` and monaco `8681d337`. the monaco variant matters: `e9062c0e` lacks module 3099, which the Mapbox JSON editor chunk needs.
- the client router uses `basename="/workspace/map-layer-app/"`, so `/workspace/map-layer-app` without a slash rendered a 404 page. `server/index.ts` redirects it to the slash form.

## endpoints

`MapLayerServiceV1` is fetched with `opusServerApi`, so it lives in `server/services/map-layer.ts` under `/opus-server/api/map-layer/v1`:

- `POST /map-layer/v1` takes `{name, parentFolderRid, previewViewport, description, layerDefinition}` and returns `{mapLayerRid}`. the parent must be a folder or project (404 otherwise); `layerDefinition` must be an array (400 otherwise).
- `PUT /map-layer/v1/{mapLayerRid}` replaces the body and returns 204.
- `GET /map-layer/v1/{mapLayerRid}` returns `{previewViewport, description, layerDefinition}`. the client treats a 400 as "not found", so an unknown rid answers 400.

layers are stored in the `opus-map-layer` kv namespace and appear in Compass as resources of type `opus-map-layer` (`ri.opus.main.map-layer.*`, icon `vortex-map-layer`, opens `/workspace/map-layer-app/{rid}`).

the save flow also calls `POST /compass/api/resources/{rid}/description` with `{}` when the description is empty. Compass now treats a missing description as a clear instead of answering 400, which made every first save toast "Failed to save map layer."

## verified

with Playwright on a private database: the page renders "New map layer" with Overview, Description, layer type buttons and Layer Preview; "Save as" opens the save dialog, saving creates the layer, navigates to `/workspace/map-layer-app/{rid}`, shows "Saved map layer." and reload loads it back with the saved name as the page title. `server/test/map-layer.test.ts` covers the handlers and `server/test/map-layer-shell.test.ts` the shell and redirect.

## not verified

the Mapbox JSON layer opens a Monaco editor that takes input and reports parse errors. vector, raster and object layer definitions were not authored in the browser, so the preview of data-backed layers is untested.
