# vulcan

`/workspace/vulcan` is a 3d cad viewer (`foundry-frontend-vulcan`, main bundle `842aca7c...js`). it has no backend service of its own. every model is an ontology object, so it runs on `ontology-metadata`, `object-set-service` and `foundry-data-proxy`.

## how a model opens

1. "add to scene" opens the "open model" picker. it calls `POST /ontology-metadata/api/ontology/search/v0/searchObjectTypes` with an `or` of two `propertyTypeTypeClasses` clauses: `{kind: vulcan, name: cad_media_reference}` and `{kind: vulcan, name: cad_json}`. an object type is listed only if one of its properties carries one of those type classes.
2. the picker counts objects with `PUT /object-set-service/api/aggregate` and lists them with `PUT /object-set-service/api/objectSets/objects/top/initial` (`loadAllProperties`, `signMediaReferences: true`).
3. the chosen object's property with the `cad_media_reference` type class (or `cad_json`) is read. `up_axis` and `model_unit` type-class properties are optional. `up_axis` is `X`, `Y` or `Z`. `model_unit` is `meter` or `millimeter`.
4. the property value must be `{type: "mediaReference", mediaReference: {mimeType, reference}}`. the client resolves `reference` by type:
   - `datasetFile` with `fileReference{datasetRid, endTransactionRid, logicalFilePath}` calls `GET /foundry-data-proxy/api/dataproxy/datasets/{rid}/views/{endTransactionRid}/{path}`.
   - `mediaItem` and `mediaViewItem` call `/mio/api/media-set/{set}/items/{item}` plus its info.
5. the format comes from the file extension: `.json` step-json (default), `.stl`, `.obj`, `.glb`/`.gltf`, `.ply`, `.3mf`, `.dxf`, `.las`/`.laz`, `.kicad_pcb`. mime type does not gate loading; the client picks the loader from the extension in `getMediaItemInfo().path`.

the last opened object id is kept in `localStorage` under `vulcan.lastOpenedObject.key`.

## what fossantir serves

`server/lib/vulcan.ts` maps dataset columns to vulcan type classes by `object.column`. today that is the seeded `cad_models` object type:

| column | type class |
| --- | --- |
| `model` | `vulcan/cad_media_reference`, base type `mediaReference` |
| `up_axis` | `vulcan/up_axis` |
| `model_unit` | `vulcan/model_unit` |

the `model` cell is either `<datasetRid>/<logicalFilePath>` or `mediaset:<mediaSetRid>/<mediaItemRid>`. `vulcanValues` (called from `derivedValues` in `server/lib/geo.ts`, so both object-set-service and phonograph2-objects emit it) turns it into a media reference with the mime type taken from the extension:

- a dataset cell becomes a `datasetFile` reference (`{datasetRid, endTransactionRid, logicalFilePath}`) pinned to the latest committed master transaction. this is right for text formats the data proxy can serve as-is: `.obj`, `.stl`, `.dxf`.
- a `mediaset:` cell becomes a `mediaItem` reference (`{mediaSetRid, mediaItemRid}`). this is required for binary formats, because the data proxy serves file content as a string and re-encodes bytes as UTF-8, corrupting them.

the reference union on the wire uses the OSDK discriminants `datasetFile` / `mediaItem` / `mediaViewItem` (not the loader's internal `immutableDatasetFile` / `mediaSetItem`); the client remaps them. a wrong discriminant makes the OSDK drop the property value as `<invalid-type>` and nothing loads.

the conjure bridge chooses `response.text()` vs `response.blob()` from the **response** `Content-Type`: only octet-stream, `image/*`, `audio/*`, `video/*`, pdf, dicom, nitf and office types are treated as binary. `model/gltf-binary`, `model/3mf` and `application/vnd.las` are not, so the raw `getMediaItem` bytes (GET `items/{rid}` with no detail) must be served as `application/octet-stream` or the client reads them as text and corrupts the model. `server/services/mio.ts` serves octet-stream for that path and keeps the real mime type for `original-file` and image-set details. the client gets the real mime type and format from `getMediaItemInfo`.

`server/lib/seed-extra.ts` adds two sample datasets under Samples: `cad_model_files` (`cube.obj`, `pyramid.stl`, `sketch.dxf`) and `cad_models` (six rows). it also seeds a `vulcan_cad_media` media set with three binary items (`widget.glb`, `bracket.3mf`, `scan.las`) embedded as base64; the set is written to the `mio` kv namespace and the items are registered directly into the in-memory `mediaItems` map (persisted media sets rehydrate with empty item maps, and the transaction-commit path does not fire for seeds, so seeded items must register themselves). `registerVulcanMedia()` runs from `registerExtraSeed()`. the `cad_models` rows encode the first three as `<datasetRid>/<path>` and the binary three as `mediaset:<setRid>/<itemRid>`.

to expose your own models: make a dataset that holds text files and point `model` at `<datasetRid>/<path>`, or upload binary files to a media set and point `model` at `mediaset:<setRid>/<itemRid>`; then register the object type.

## saving annotations, measurements and section planes

the viewer saves each markup as an ontology object through an ontology action. the flow is:

1. the save code searches for the object type that backs the markup by calling `searchObjectTypes` with a `propertyTypeTypeClasses` clause: `{kind: vulcan, name: annotation_id}` for annotations, `measurement_id` for measurements, `section_plane_id` for section planes. it then reads the object back by filtering properties by type class (`filterByTypeClass`), so the markup object type's properties must carry the full `vulcan` type-class set.
2. it searches for the create action with `POST /ontology-metadata/api/ontology/search/v0/searchActionTypes` and a clause that is an `and` of `typeClasses` matchers, one per field the markup writes (annotation: `annotation_title`, `annotation_content`, `part_instance_id`, `annotation_attachment_x/y/z`, `annotation_sphere_size`, `annotation_intent`, `annotation_timestamp`, `cad_object`; measurement: `measurement_points`; section plane: `section_plane_position`, `section_plane_quaternion`). each matcher is `{kind: {exact: vulcan}, name: {exact: <field>}}` tested against the action's **parameter** `displayMetadata.typeClasses`.
3. `buildRequest` maps each markup field to the action parameter whose type class matches, building `parameters[paramRid] = <wire value>`. wire values are `{type, [type]: v}`: `string`, `double`, `timestamp`, `doubleList` (`{doubles: [...]}`), `objectLocator` (`{objectTypeId, primaryKey}`). measurement points are flattened to `[x,y,z,...]`; section plane position is `[x,y,z]` and quaternion `[x,y,z,w]`.
4. `applyAction` posts `{actionTypeRid, parameters}` to `/actions/api/actions`.

fossantir serves this with three writeback datasets seeded by `server/lib/seed-extra.ts`: `vulcan_annotations`, `vulcan_measurements`, `vulcan_section_planes`. each column carries its `vulcan` type class through the `classes` map in `server/lib/vulcan.ts`, so `searchObjectTypes` finds the type and its properties expose the type classes the reader filters on.

the writeback object types auto-generate `create-/modify-/delete-<id>` action types in `server/services/objects-writeback.ts`. for the `create` action only, each non-`objectRid` parameter's `displayMetadata.typeClasses` is filled from `vulcanTypeClass`, so the `searchActionTypes` clause matches exactly one action (the create). modify and delete keep empty type classes so the client never lists them for a save. `searchActionTypes` now applies the clause (`matchesActionClause` in `server/services/ontology-metadata.ts`), honours `includedActionTypeRids`/`excludedActionTypeRids`/`ontologyRids` and paginates.

the markup primary key (`annotation_id`/`measurement_id`/`section_plane_id`) is not sent by the client, so `vulcanAutoIdColumn` marks it optional on the create action and `check()` generates a uuid when it is missing. complex parameter values (`doubleList`, `objectLocator`) are stored as JSON in the csv cell (`cellValue`), which the data store quotes; simple fields store as plain strings. the object reads back through object-set-service like any other dataset-backed object.

## verification

`PW=<admin password> BASE=http://localhost:<port> node scripts/vulcan/open-model.cjs <name>` drives headless chromium: opens vulcan, add to scene, picks the `cad_models` type, opens the named object, and prints the model fetch (data proxy for text, media set for binary), whether a WebGL canvas rendered, and any loader errors; it exits non-zero if any fire. the seeded names are `Cube` (`.obj`), `Pyramid` (`.stl`), `Sketch` (`.dxf`), `Widget` (`.glb`), `Bracket` (`.3mf`), `Scan` (`.las`) and `Block` (`.json`, step-json). tests are in `server/test/vulcan.test.ts`. on a laptop checkout, set `PLAYWRIGHT_PATH` to the repo's `node_modules/playwright-core`, since the default path only exists on the server. a 2026-11-26 rerun on port 6510 opened `Cube`, `Widget`, `Scan` and `Sketch` with no loader errors, and `/workspace/vulcan` made no `[stub]` call.

## formats verified in the browser

`.obj`, `.stl`, `.dxf` (dataset-file references through the data proxy) and `.glb`, `.3mf`, `.las` (media-item references through the media set) all open in headless chromium with no loader errors: no `THREE.GLTFLoader`, no `Unsupported reference type`, no `<invalid-type>`. the WebGL canvas renders each. `server/test/vulcan.test.ts` asserts the reference shapes server-side and that the media set serves the binary bytes back intact (`glTF`, `PK`, `LASF` magic). `step-json` opens too: `Block` is a hand-written STEP-IR document served from the data proxy.

## step-json

a `.json` model is parsed as STEP-IR, the tessellated output of a STEP conversion. we have no STEP converter, but the client's parser states the whole contract, so `block.json` in `cad_model_files` is written by hand in `server/lib/seed-extra.ts`. the shape the client reads:

- `unit`: `meter` or `millimeter` (also `m`, `mm`, `metre`, `millimetre`).
- `errors`: an array of strings, shown as model warnings. may be absent.
- `nodes`: an array of `{id, parentId, name, shapeId, matrix}`. `matrix` is 16 numbers in column-major order and is premultiplied up the `parentId` chain. a node whose `shapeId` is not a key of `shapes` becomes a folder in the part tree. when most names have a unique prefix before the first `-`, that prefix becomes the part number.
- `shapes`: an object keyed by shape id, each `{volume, faces}`. a face is `{color: {r, g, b}, vertices: [x, y, z, ...], indices: [...], edges: [edgeId, ...]}`, and faces of one color merge into one mesh.
- `edges`: an object keyed by edge id, each `{points: [{x, y, z}, ...]}`, drawn as the outline polyline.

`Block` is one 2 by 1 by 1 box shape placed twice under an assembly folder, the second copy offset 2 along y. a real pltcorp STEP conversion would carry many more faces and curved edges, but nothing in the format changes.

## not covered

- the `graphql-gateway/api/bulk` shell queries (sidebar, walkthroughs) fail under the playwright login on every app, not only vulcan. they do not affect the viewer.
