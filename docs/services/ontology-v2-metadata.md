# ontology-v2-metadata

the public Ontology API v2 metadata routes live in `server/services/ontology-v2-metadata.ts` under `/api/v2/ontologies`. the prefix is longer than api-gateway's `/api`, so this service runs first and returns nothing for paths it does not own. object, object set, action apply and query execute routes belong to other ontology-v2 services.

the response shapes come from the OSDK snippets embedded in the api-docs bundles (`d97d18c8`, `b35661ae`, `1c1b4577`), mainly `loadObjectMetadataSnippet` for `fullMetadata`.

## covered routes

all routes are GET and take the ontology as its api name (`fossantir`) or its rid.

- `/api/v2/ontologies` and `/{ont}` return `{apiName, displayName, description, rid}`. the list is `{data: [...]}`.
- `/{ont}/objectTypes` and `/{ont}/objectTypes/{type}` return `apiName, displayName, status, description, pluralDisplayName, icon, primaryKey, properties, rid, titleProperty, visibility`. `properties` is keyed by api name and holds `displayName, description, dataType, rid, status, visibility`. `{type}` accepts an api name or rid.
- `/{ont}/objectTypes/{type}/fullMetadata` returns `objectType, linkTypes, implementsInterfaces, implementsInterfaces2, sharedPropertyTypeMapping`.
- `/{ont}/objectTypes/{type}/outgoingLinkTypes` and `/{link}` return `apiName, displayName, status, objectTypeApiName, cardinality, foreignKeyPropertyApiName, linkTypeRid`. a one-to-many link yields a `MANY` side on the one-side object and a `ONE` side with the foreign key on the many-side object.
- `/{ont}/actionTypes` and `/{action}` return `apiName, description, displayName, status, parameters, rid, operations`.
- `/{ont}/queryTypes` and `/{query}` return `apiName, description, displayName, parameters, output, rid, version`.
- `/{ont}/interfaceTypes` and `/{interface}` return `rid, apiName, displayName, description, properties, allProperties, extendsInterfaces, allExtendsInterfaces, implementedByObjectTypes, links, allLinks`.
- `/{ont}/fullMetadata` (GET) returns `ontology, objectTypes, actionTypes, actionTypesFullMetadata, queryTypes, interfaceTypes, sharedPropertyTypes, valueTypes`, keyed by api name. query types are keyed `apiName:version`. `actionTypesFullMetadata` has `fullLogicRules: []`. `/{ont}/metadata` (POST, `loadMetadata`) takes `{objectTypes, linkTypes, actionTypes, queryTypes, interfaceTypes}` and returns the same shape with only those entries. each object keeps only the requested link types whose target is also loaded, which is what `@osdk/foundry-sdk-generator` checks. query types are keyed by the name as requested.
- `/{ont}/valueTypes` and `/{valueType}` return `apiName, rid, status, displayName, description, version, baseType, constraints, exampleValues`. `{valueType}` accepts an api name or rid.

list routes take `pageSize` (default 500) and `pageToken`, and return `nextPageToken` only when more rows remain. the token is the base64url offset. a bad size returns 400 `InvalidPageSize`, a bad token 400 `InvalidPageToken`.

errors use the conjure helpers with the OSDK names: `OntologyNotFound`, `ObjectTypeNotFound`, `LinkTypeNotFound`, `ActionTypeNotFound`, `QueryTypeNotFound`, `InterfaceTypeNotFound`, `ValueTypeNotFound`, all 404 `NOT_FOUND`. the parameter is the requested name, for example `{objectType: "missing"}`.

## data sources and inferred shapes

- object types, properties and link types come from `allObjectTypes` and `allLinkTypes` in `ontology-metadata.ts`. internal type tags map to OSDK data types, with `geohash` becoming `geopoint` and `list` becoming `array` with a `subType`.
- action types come from `allActionTypes` in `objects-writeback.ts`. built-in `create-`, `modify-` and `delete-` actions derive `operations` from their rid. custom actions derive them from their logic rules (`addObjectRule` is `createObject`).
- query types come from visible functions in the function registry. the api name falls back to the camel-cased display name, the version is the newest registered one. `output` comes from the spec's `output` or the function source's declared output, and falls back to `{type: "string"}` because `@osdk/client` refuses `void`. a parameter that is not required is typed as a union with `{type: "null"}`, which is how the OSDK marks an optional query parameter.
- built-in `create-`, `modify-` and `delete-` action parameters take the data type of the property they write, so `flight_id` is `integer`. on `modify-` actions only `objectRid` is required, which matches what the writeback accepts.
- interfaces come from the ontology change store. properties use the shared property api name.
- value types come from the type registry store and use the latest version.

## limits

- there is a single ontology, so `/api/v2/ontologies` lists one entry.
- the `preview=true` flag is accepted and ignored.
- interface link implementations on object types are not exposed, `implementsInterfaces2.links` is always empty.
- query `output` is not derived from the function body, only from a declared output.
