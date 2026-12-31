# ontology v2 object sets

`server/services/ontology-v2-object-sets.ts` serves the public Ontology API v2 object set endpoints under `/api/v2/ontologies/{ontology}/objectSets/`. the client contract lists `loadObjects`, `loadObjectsMultipleObjectTypes`, `aggregate` and `loadLinks` as string literals in `bundles/frontend/2c478f7beac223332cf4693c4532bbdba4700fe30cee5f88b7605d2d6c999b3a.js`. the request and response bodies below are inferred from the public OSDK shapes, since the bundles carry no api-docs YAML for them.

| method | path | response |
| --- | --- | --- |
| POST | `/loadObjects` | `{data, nextPageToken?, totalCount}` |
| POST | `/loadObjectsMultipleObjectTypes` | same plus `interfaceToObjectTypeMappings: {}` |
| POST | `/loadObjectsOrInterfaces` | same as `loadObjects`, `selectedObjectTypes` restricts the result types |
| POST | `/loadLinks` | `{data: [{sourceObject, linkedObjects: [{linkType, targetObject}]}], nextPageToken?}` |
| POST | `/createTemporary` | `{objectSet: "ri.object-set.main.temporary-object-set.<uuid>"}` |

`{ontology}` accepts `ri.ontology.main.ontology.fossantir`, `fossantir` or `default`. anything else is a 404 `OntologyNotFound`.

## object set grammar

`base` (`objectType`), `filter` (`objectSet`, `where`), `union`, `intersect` and `subtract` (`objectSets`), `searchAround` (`objectSet`, `link`), `static` (`objects` as object rids, or primary keys when `objectType` is set), `reference` (`reference` is a temporary set rid) and `interfaceBase` (`interfaceType`). the set is translated into the grammar of `object-set-service` and evaluated there, so it uses the same query planner and `advanced-search-around` link traversal as the internal client. other types such as `asType` and `withProperties` are a 400 `InvalidArgument`.

`link` is the link type api name as seen from the source object type, which is `metadata.manyApiName` when searching from the one side and `metadata.oneApiName` from the many side. the link id is accepted as well. an unknown name is a 404 `LinkTypeNotFound`.

`where` supports `eq`, `in`, `gt`, `gte`, `lt`, `lte`, `isNull`, `contains`, `containsAnyTerm`, `containsAllTerms`, `containsAllTermsInOrder`, `containsAllTermsInOrderPrefixLastTerm`, `and`, `or`, `not` and `startsWith`. every operator except `startsWith` is pushed down to the query layer. a filter that contains `startsWith` is evaluated in memory over at most 10000 objects of its input set.

## paging

`orderBy.fields` takes `{field, direction}`. `select` and `selectV2` limit the returned properties. `__apiName`, `__primaryKey` and, unless `excludeRid` is true, `__rid` are always returned. `pageSize` defaults to 1000 and is capped at 10000. `totalCount` is a string. `nextPageToken` is an opaque base64url token holding the offset. a malformed token is a 400 `InvalidPageToken`.

with `snapshot: true` the first request freezes the ordered object rids, up to 10000, in memory and the token carries the snapshot id, so later pages are stable even if rows change. snapshots expire after one hour, and an expired snapshot token is a 400 `InvalidPageToken`.

## not covered

`aggregate`, `branch` and `sdkPackageRid` query parameters, `loadLinks` with a per-source link page size, interface property mappings in `loadObjectsOrInterfaces` and `asType` or `withProperties` sets.

## verification

`bun test server/test/ontology-v2-object-sets.test.ts` covers base, every filter operator, union, intersect, subtract, static, searchAround from both link sides, `loadLinks`, temporary sets, two-page pagination, snapshot pages, the multiple types and interfaces endpoints and the error envelope.
