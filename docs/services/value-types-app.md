# value-types-app (value-types-manager)

Frontend route: `/workspace/value-types-manager`. Code: `server/lib/value-types.ts` (store, validation, GraphQL shaping), `server/services/value-types.ts` (Conjure routes), resolvers wired into `server/services/graphql-gateway.ts`. Tests: `server/test/value-types.test.ts`.

Value types persist in the kv store (`fossantir` / `value-types`), each with an append-only version list. Semantic versions are `0.<n>.0`. Batch creation, version creation and deletion await persistence before responding. `server/test/value-types-batch.test.ts` covers atomic batch validation, historical/latest version selection, missing references and deletion; traced calls show postgres writes and shared store reads.

## Conjure: ontology-metadata `ValueTypesService`

Mounted under `/ontology-metadata/api/type-registry/value-types`:

| method | path | notes |
| --- | --- | --- |
| POST | `` | create. Body `{apiName, displayMetadata, baseType, constraints, permissioningRid:{type:"compassNamespace",compassNamespace}, exampleValues, status?}`. Returns `{rid, versionId}`. 400 on bad api name, empty display name, invalid base type (structV2 needs unique non-empty field identifiers); 409 on a duplicate api name in the same namespace |
| POST | `/batch-create-value-types` | `{valueTypes:[create body]}`; validates the entire batch, including duplicate names within the batch, before inserting anything. Returns `{valueTypes:[{rid,versionId}]}` |
| POST | `/version/{rid}`, `/version/v2/{rid}` | append a version `{baseType, constraints, exampleValues}` |
| PUT | `/{rid}` | update `{apiName, displayMetadata, status}`, 204 |
| DELETE | `/{rid}` | 204 |
| POST | `/get/{rid}` | body `{versionId?}`. Returns `{valueType:{rid,baseType,constraints,exampleValues}, metadata:{rid,apiName,displayMetadata,status,baseType,...}}`; 404 `TypeRegistry:ValueTypeNotFound` |
| POST | `/get/{rid}/versions` | `{pageSize, pageToken}`, newest first |
| POST | `/batch-get-value-types` | `{valueTypes:[{rid, versionId?}]}`, unknown rids are skipped |
| POST | `/get-value-types-in-scope` | `{permissioningRid}`, paged |

## GraphQL

- `valueTypes(filter, sort, pageSize, pageToken)`: filter is an `OR`/`AND` tree whose leaves carry `permissioningRid`, `baseType` (enum, `STRUCT` for structV2), `nameIncludes` and `rid`. Sorted by display name, `nextPageToken` is an offset.
- `valueType(rid)` with `displayName`, `description`, `namespace`, `latestVersion`, `version(versionId)` and `versions(pageSize, pageToken)`. Versions carry `id`, `semanticVersion`, `baseType` (`ValueTypeBaseType_<Kind>`), `exampleValues` (`ValueTypeValue_<Kind>` with `value`), `created.time` and `dependents.values`. Dependents are derived from schema/object-type properties whose stored `valueTypeRid` equals the value type rid and are returned as inline resource metadata, so the usage tab and delete confirmation can show value types that are in use.
- `searchResources(filter:{types:[NAMESPACE]})` returns all usable value-types spaces backed by seeded compass resources: Home and Demo Project. `Namespace.permissions.canCreateValueTypes` is true for each returned space.
- `gql-synth.ts` adds `...ValueTypesProvenance` to `ValueTypeVersionFragment` because the bundle's fragment text omits it but the edit drawer reads `latestVersion.dependents`.

## Not covered

- Constraints are stored as sent and not enforced anywhere.
