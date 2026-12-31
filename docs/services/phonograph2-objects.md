# phonograph2-objects

prefix `/phonograph2/api/objects` (`phonograph2ObjectsApi`). service file: `server/services/phonograph2-objects.ts`. no captured bodies exist, so shapes are inferred from the conjure clients in the bundles (`ObjectSetServiceV2.loadObjects`, `ObjectStorageService`, `ObjectRegistryService`, `ObjectPermissionService`) and from how the client reads the response (`results[].objectRid/objectTypeRid/title/primaryKey/properties`).

`POST /phonograph2/api/objects/permission/bulk/data/check` resolves every requested object type through the shared ontology/dataset store and evaluates access for the current principal and optional requested users. `server/test/object-permission-operation.test.ts` verifies input-dependent results for known and unknown types.

note: the real client binds `getObjectsPage` (`/objectSets/objects`) and `loadObjects` (`/objects/load`) to `objectSetServiceApi` (`/object-set-service/api`), and `/storage/...`, `/objects/registry/...` to `phonograph2Api` (`/phonograph2/api`). those bases are not under this prefix. the handlers here answer the same relative paths when they arrive under `/phonograph2/api/objects`, so another service can delegate to the same logic.

## data model

each dataset in `store.resources` that has a schema is an object type. `id` is the dataset name, `rid` is `ri.ontology.main.object-type.<id>`, the primary key is the first schema field, and rows come from the dataset's csv files. object rid is `ri.phonograph2-objects.main.object.<typeId>.<urlencoded pk>`.

property value is a conjure union, `{ type: "integer", integer: 12 }`, `{ type: "string", string: "JFK" }`, `{ type: "null", null: {} }` for empty cells. store types map INTEGER, LONG, SHORT, DOUBLE, FLOAT, BOOLEAN, DATE, TIMESTAMP, DECIMAL, STRING to the same-named variant. longs are sent as strings.

object: `{ objectRid, objectTypeId, objectTypeRid, title, primaryKey: { <field>: value }, properties: { <field>: value } }`. title is the primary key.

## endpoints

- `GET /types` object types, `GET /types/{typeId}` one type with its properties.
- `GET|POST /types/{typeId}/objects` page. query or body `pageSize` (default 100, max 1000) and `pageToken`. returns `{ objects, nextPageToken, totalObjects }`, the token is the next row offset.
- `GET /types/{typeId}/objects/{pk}` single object by primary key, 404 when missing.
- `GET /types/{typeId}/objects/{pk}/properties` all property values, `/properties/{propertyId}` one value.
- `PUT|POST /load` loadObjects. `objectIdentifiers` accepts `{type:"objectRid"}` and `{type:"idBasedLocator"}` (`objectTypeId`, `primaryKeyValues`). `propertySet` of `selected` limits properties. returns `{ results }` in request order with `null` for unknown objects.
- `GET /storage/load/objects/{rid}`, `POST /storage/load/objects` (array of rids, returns rid to object map), `GET /storage/load/objectTypes/{typeId}` all objects of a type.
- `GET /registry/objectTypes/{typeId}`, `POST /registry/bulk/objectTypes/metadata`, `GET /registry/ontology/all`.
- `POST /permission/data/check` and `/permission/bulk/data/check` always allow.

writes, links, and events return empty success stubs to prevent client errors.
