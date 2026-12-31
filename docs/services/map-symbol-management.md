# map symbol management

`server/services/map-symbol-management.ts` serves the `MapRenderingSymbolTypeManagementService`, `MapRenderingSymbolExampleManagementService`, and `MapRenderingSymbolFileManagementService` routes under `/ai-fde/api/symbols` (`aiFdeApi`), persisting symbol types, versions, examples, and temporary uploads in the `map-symbols` namespace of the Postgres `kv` store.

## implemented routes

- `POST /symbols/types/manage/create`: creates a symbol type RID (`ri.map-rendering-service.main.symbol-type.<uuid>`) with `metadata` and `parentRid`.
- `PUT /symbols/types/manage/update`: merges updated `metadata` onto an existing symbol type.
- `PUT /symbols/types/manage/load`: resolves requested `{types: [{id}]}` entries to `{type: "success", success: {..., versionIds}}` or `{type: "notFound"}`.
- `POST /symbols/types/manage/versions/create`: enforces optimistic version negotiation (`incorrectVersion.expectedVersion` when `commitAsVersion` does not match the next `<n>.0.0` version) and persists `logic` when committed.
- `PUT /symbols/types/manage/versions/preview`: resolves requested symbol values against `fileBacked` logic, decoding and re-encoding uploaded raster files into preview PNG data URLs with dimensions.
- `POST /symbols/files/manage/upload/temporary`: validates base64 file payloads and stores temporary symbol files keyed by UUID, returning `{files: [{type: "success", success: {id}}]}`.
- `POST /symbols/examples/manage/edit`: creates, revision-checks updates (`ifRevision`), and deletes symbol examples (`create` -> `success`, `update` -> `updated`, `delete` -> `success`).
- `PUT /symbols/examples/manage/list` and `PUT /symbols/examples/manage/load`: paginate and load symbol examples scoped to `symbolType`.

## boundaries

Conjure extraction maps `MapRenderingSymbolService` (`GET /symbols/generic/{id}` and `GET /symbols/sdf/*`) to `activityApi` (`/activity/api`) as an unresolved fallback, while client map bundles fetch those symbol assets through `map-rendering-service` (`/map-rendering-service/api`). Managed symbol types are exposed through `/map-rendering-service/api/symbols/types/searchV2` and `/symbols/generic/{id}`. SDF routes now accept uploaded symbol file IDs. They validate complete PNG data before decoding, then derive PNG images from the source alpha mask: single-channel distances occupy alpha, and multichannel RGB distances split exposed pixel edges into orientation groups. This is a bounded local raster-distance implementation, not vector MSDF curve fitting. Images are limited to a megapixel before decode and downsampled to at most 128 pixels per side. Inspect returns `{id,width,height,radius}` with an eight-pixel radius; no captured inspect body exists. Unknown files and unsupported images return a specific symbol-not-found error. `server/test/map-rendering-sdf.test.ts` uploads tiny PNGs and checks metadata and decoded distance channels through the activity alias. Traces show shared symbol file memory for all three successful GET operations.
