# object-set-service

the core ontology data service. the client builds an object set as a tree (base object type, filter, union, static rid list, reference to a stored set, ...), hands it to this service, and reads back pages of objects, counts and referenced types. `server/services/object-set-service.ts` resolves that tree against the seed datasets and returns real rows.

base path `objectSetServiceApi` -> `/object-set-service/api`. the conjure table lives in the client bundle `fdad6ed2...js` as `bridge.call("ObjectSetService"|"ObjectSetServiceV2"|"ObjectSetAggregationService", method, httpMethod, path, ...)`.

## data model

object types come from the seed datasets that have a schema (`flights`, `airports`), same derivation as `phonograph2-objects`: object type id is the dataset name, rid is `ri.ontology.main.object-type.<name>`, primary key is the first schema field. rows are the dataset's csv rows. object rids reuse the phonograph format `ri.phonograph2-objects.main.object.<typeId>.<urlEncodedPk>`, so an object loaded here resolves the same way in `phonograph2-objects`.

an object on the wire is `{ rid, objectRid, objectTypeId, objectTypeRid, title, primaryKey, properties }`. `primaryKey` and `properties` are maps from property id (the field name) to a typed value `{ type, [type]: value }` (`{type:"string",string:"JFK"}`, `{type:"integer",integer:12}`, `{type:"null",null:{}}`), matching the conjure `FoundryObject` the client deserializes.

## object set resolution

`resolve(objectSet)` walks the tree (discriminated on `.type`, body under `objectSet[type]`) to a flat list of rows:

- `base` `{objectTypeId|objectTypeRid}`: all rows of that type.
- `static` `{objectRids}`: each rid resolved to its row.
- `objectSetRid` / `reference` / `referenced` `{objectSetRid}`: look up the stored set and resolve its definition (cycle-guarded).
- `filtered` `{objectSet, filter}`: resolve inner, then apply the filter. `exactMatch` (`{propertyId, terms}`), plus `and` / `or` composition, are evaluated; any other filter passes through unfiltered.
- `unioned` / `intersected` / `subtracted` `{objectSets}`: set operations keyed on object rid.
- `withProperties` / `asBaseObjectTypes` / `withRelations` / `knn` / `knnV2`: resolve the wrapped `objectSet` (derived props are not computed, nearest neighbour ranking is not applied).
- `searchAround` / `searchAroundRelation` `{objectSet, relationId|linkTypeRid, relationSide}`: hops across the link type through a semi join on the link keys. `SOURCE` goes from the one side to the many side and `TARGET` goes back, hops chain, and self links follow `relationSide`.
- `softLinkSearchAround` `{objectSet, propertyMapping:{fromProperty, toProperty}}`: the same hop on the mapped properties.
- `interfaceBase` `{interfaceTypeRid}`: all object types recorded as implementing that interface by ontology edits, including inherited interfaces.
- `interfaceLinkSearchAround` `{objectSet, linkTypeRid|relationId|interfaceLinkTypeRid, relationSide|linkSide}`: follows the resolved backing link type from the implementing object types. interface link constraint metadata is not modeled separately yet, so the rid must resolve to a normal link type.
- `asType` keeps the requested object type of the wrapped set.
- no object set, or no `type`: all objects of all types.
- every other type (`methodInput`, `referencedVersioned`, types added later): an empty set, so a filter or aggregate over something unresolvable shows nothing instead of unrelated objects.

temporary and materialized sets use a PostgreSQL-backed shared map keyed by rid (`ri.object-set.main.temporary-object-set.<uuid>` and `ri.object-set.main.object-set.<uuid>`). `server/test/ops-056-object-sets.test.ts` checks materialization, request-service creation, reference inspection, deletion, all-object pagination and both link endpoints against the seeded datasets.

The `ops-089-object-sets.test.ts` and `ops-089-object-load.test.ts` tests verify that created sets can be fetched through bulk lookup, referenced sets resolve actual object type and result type metadata, loading object identifiers returns stored row properties (with missing positions kept as null), and deletion removes a set from subsequent bulk lookup. These operations use the existing persistent object set map and dataset scan rather than independent response fixtures.

## endpoints covered

| method | path | returns |
| --- | --- | --- |
| POST | `/objectSets/temporary` | stores the set, `{ objectSetRid }` |
| POST | `/objectSets` (createObjectSet) | `{ objectSetRid }` |
| POST | `/object-set-service/v1/objectSets` (ObjectSetServiceRequestService) | `{ objectSetRid }`, persisted into the shared set store; the client resolves this service to `quiverApi`, so `quiverObjectSetRequest` also answers `/quiver/api/object-set-service/v1/objectSets` |
| PUT | `/objectSets/materialize` | `{ objectSetRid }` |
| GET | `/objectSets/{objectSetRid}` | `{ objectSetRid, objectSet }`, 404 for an unknown or deleted rid |
| DELETE | `/objectSets/{objectSetRid}` | `{}` once the removal is persisted, 404 for an unknown rid, 403 unless the caller created the set or is an administrator |
| PUT | `/bulk/objectSets` | `{ objectSets: { rid -> def } }` |
| PUT | `/objectSets/objects` (getObjectsPage) | `{ data, objectRids, totalObjects, nextPageToken }` |
| POST | `/objectSets/objects/all/initial` and `/all/next` | `{ objects, totalResults, nextPageToken, objectSetEntities, usageCost }` |
| PUT | `/objectSets/objects/top/initial` and `/top/next` | same as the all pages |
| PUT | `/objects/load` (loadObjects v2) | `{ results }` matching `objectIdentifiers`, honoring `propertySet` selection |
| PUT | `/objectSets/objectTypes` | `{ objectTypes, objectTypeRids }` (rids in the set) |
| PUT | `/objectSets/resultTypes` | `{ resultTypes, objectTypeRids }` |
| PUT | `/objectSets/entities` (getReferencedEntities) | `{ objectTypeRids, linkTypeRids }`, including known links in nested and referenced search-around sets |
| PUT | `/aggregate` and `/aggregate-v2` | `{ result: { metrics, subAggregations } }` |
| PUT | `/links` (getLinks) | `{ results: [{type:"loaded", loaded:{objectIdentifier, links:[{objectSideA, objectSideB, linkTypeRid}]}}], totalLinks }` |
| PUT | `/bulk-links` (getBulkLinksPage) | `{ results: [{objectIdentifier, links}], pageToken, objectSetEntities }`, one object per page item, page token is the offset |

## paging, sort, property selection

`propertySet` of shape `selected({propertySelection:propertyId({propertyIds})})` narrows the returned `properties`; `allProperties` (or absent) returns every field. `sort` is `[{sortOrder:"ASCENDING"|"DESCENDING", propertyId}]`, numeric when both sides parse as numbers, string otherwise. page token is a numeric offset; the v1 page uses `pageSize`/`pageToken` in the body, the v2 pages carry the token on the `/next` call.

## aggregation

`aggregation.metrics` is a map `{ metricId -> { type, [type]: {...} } }`. `count` returns the row count; `sum` / `avg` / `min` / `max` / `approximateDistinct` read the numeric property named by `propertyId` (or the property's rid) and reduce it. grouped `subAggregations` return buckets with their own metrics. the client reads `result.metrics[metricId]` directly (e.g. `const {count} = result.metrics`).

## not implemented

derived properties from `withProperties` are not computed, and `knn` does no ranking. dedicated interface link constraint definitions are not modeled; `interfaceLinkSearchAround` works when the request names a backing link type rid or id.

## aggregation shape

The hubble chart client reads metric values as plain numbers and accepts the string `"NaN"`. Sub-aggregation `buckets` is a plain array of `{ key, metrics, subAggregations }`. `resultAccuracy` is a union, `{ type: "accurate", accurate: {} }`. A plain string makes every chart show "Data is approximate". Dimensions handled are `objectType`, `exactValue` and `propertyValue`. With `propertyValue` and `numeric.fixedWidth` bucketing, the bucket key is the bucket start, and a null `bucketWidth` falls back to `(max - min) / 25`. Other `propertyValue` bucketings group by exact value.

## getObjectSet and resultTypes

`GET /objectSets/{rid}` returns the definition nested twice, `{objectSetRid, objectSet: {objectSet: <def>}}`, because the client reads `objectSet.objectSet`. `PUT /objectSets/resultTypes` must include `resultObjectTypes: {objectTypeRids}` next to `resultScope`, or Insight throws on `objectTypeRids`. Temporary object sets persist to `server/data/temporary-object-sets.json`, which is gitignored, so Insight links survive a restart.

## Insight counts and analysis

Insight calls `PUT /aggregate-v2`. Its client in `cbba46e138cf7bf8cf8610ab12b160c76ae053fcb3ca26fe9d4a6564bed6c718.js` visits metrics as `double` or `decimal` unions and buckets as a `simpleKeyBuckets` union. The v1 endpoint keeps plain metrics and bucket arrays. Subaggregations retain their dimension and nested metrics instead of treating the metric map as the aggregation node. Both direct nodes and v1 `metrics` union nodes work.

Property grouping and numeric metrics accept `propertyIdentifier.propertyId` and `propertyIdentifier.propertyTypeRid`. The Status text filter uses `prefixOnLastToken` with a query and property identifier. Headless Insight on port 5301 shows 24 starting orders and 15 after filtering Status for delivered. Order id and Customer id histograms render bars over those 15 rows. The existing actions console error and unload policy messages remain, with no new console error types. Regression tests cover v1 and v2 counts, five status buckets totaling 24, and the filtered count.
## histogram null counts

the histogram in `1f4b91d9...js` counts missing values by aggregating a filtered set with `not({filter: hasProperty({propertyId})})`. `hasProperty` now checks the same typed value conversion as object responses, and `not` takes the complement within the current set. empty cells and invalid numeric values are null; zero is present. a quantity count over the seed orders returns 24 present and zero absent.

headless Playwright on port 5300 reproduced five "No value" rows showing 24 with the original handler. with the filter fix, all five rows disappear and the exploration still shows 24 results. the browser used a local JWT-shaped cookie and forwarded the development token to multipass to bypass the separate session-cookie bug. both runs logged the existing unload permissions-policy errors, with no new console errors after the fix.

## Insight property labels

`PUT /objectSets/objectTypes` and `/objectSets/resultTypes` retain the types declared by base sets through filters, references and set operations, even when no rows match. static sets and other definitions still use resolved objects as a fallback. intersections retain common types; subtraction retains the first set's types.

the Insight property label renderer in bundle `3f633391...js` calls module `641799`, then `89970` and `567158`, with `exhaustive: true`. it requests types for an empty filter while resolving property labels. deriving types from matching rows returned an empty list and displayed "Unknown property". the browser regression now configures a Status filter and a Quantity histogram, autosaves, and reopens with both labels intact.

## Quiver date aggregation

timestamp property values are epoch-millisecond strings, including timestamps read from ISO strings in CSV data. date property-value buckets support UTC second, minute, hour, day, week, month, and year intervals. bucket keys are epoch-millisecond strings. Quiver's daily orders line chart and status bar chart were checked in headless Chromium on port 5580, including save and reopen. `timeZone` (`utc`, `local`, `timeZoneId`) or a `timeZoneId` string on the date bucketing moves bucket edges to local midnight, month and year starts in that zone, and bucket keys stay epoch milliseconds of the zone edge. intervals wider than one unit in a non-UTC zone are folded into one bucket per interval (weeks start on Monday). see `docs/apps/quiver.md` and `server/test/quiver.test.ts`.

## Stable paging

`fetchRows` always appends the primary key as the last sort key, after any requested `sort` keys. pages are separate SQL queries with `LIMIT` and `OFFSET`, so without a total order the database may return tied rows in a different order on each page. sorting orders by `status` with a page size of 10 returned 24 rows with 4 duplicates before this change. `server/test/object-set-paging.test.ts` pages the orders set with no sort, a tied sort and a descending sort, and checks the total, the uniqueness and the full set against one unpaged request. the Workshop object table repro was not run in a browser.

## subaggregations

`aggregate` and `aggregate-v2` share one recursive walk. each subaggregation honors `bucketing.maxBuckets` (the rows in the dropped buckets are reported in `itemsInOtherBuckets`), `ordering` (`valueOrdering` by metric name, `keyOrdering`, ascending or descending, multiple orderings apply in order), `valueFilter` (`includeValues`, `excludeValues`, `includeByRegex`, `excludeByRegex`) and `shouldCreateNullValueBucket` (a `nullValueBucket` with its own metrics and nested subaggregations). without an ordering buckets sort by row count descending, and date and numeric buckets stay in key order. nested subaggregations are scoped to their parent bucket. `compositeKeyBuckets` is not produced because no dimension yields composite keys.

## Versioned object sets

The six `VersionedObjectSetService` operations use `/object-set-service/api`. A fresh extraction resolves that endpoint; the previously unhandled inventory rows were stale. All six routes were reverified with PostgreSQL trace evidence. Creation accepts `objectSet` with `path`, or `name` and `parentRid`, and returns `{rid, objectSetRid}`. Revisions are immutable definitions registered with the existing object-set evaluator and persisted in PostgreSQL KV; latest pointers are row-locked when updated. Bulk reads return `latestVersionResponses`, including per-rid missing errors. Permission checks return per-rid read/write decisions from the existing access helper (missing pointers are denied). New resources appear in Compass. `server/test/versioned-object-set.test.ts` exercises both creation routes, revision history, concurrent row-locked updates, and bulk lookups through the router, including missing entries. The r15 isolated-database trace reverified all six operations with `state: ["pg"]`; tests also assert that Compass parent/name metadata is registered, latest pointers match persisted KV values, and updating one versioned set leaves a sibling unchanged. `server/test/object-set-request.test.ts` and `server/test/ops-056-object-sets.test.ts` also exercise `POST /object-set-service/v1/objectSets` (on both `/quiver/api` and `/object-set-service/api`) and `DELETE /objectSets/{objectSetRid}` through the router, verifying creation, `temporarySets` kv persistence, read-back, deletion, and 404 after deletion.
The six `VersionedObjectSetService` operations use `/object-set-service/api`. A fresh extraction resolves that endpoint; the previously unhandled inventory rows were stale. All six routes were reverified with PostgreSQL trace evidence. Creation accepts `objectSet` with `path`, or `name` and `parentRid`, and returns `{rid, objectSetRid}`. Revisions are immutable definitions registered with the existing object-set evaluator and persisted in PostgreSQL KV; latest pointers are row-locked when updated. Bulk reads return `latestVersionResponses`, including per-rid missing errors. Permission checks return per-rid read/write decisions from the existing access helper (missing pointers are denied). New resources appear in Compass. `server/test/versioned-object-set.test.ts` exercises both creation routes, revision history, concurrent row-locked updates, and bulk lookups through the router, including missing entries. The r15 isolated-database trace reverified all six operations with `state: ["pg"]`; tests also assert that Compass parent/name metadata is registered, latest pointers match persisted KV values, and updating one versioned set leaves a sibling unchanged. The r16 rerun adds rejection coverage: a missing `objectSet`, an unknown `parentRid` (`ParentNotFound`), a name containing `/`, a bulk request without `versionedObjectSetRids` and a non-object revision all fail without registering resources or advancing the persisted version.

The r17 rerun regenerated extraction and probe for these six rows: all resolve to `objectSetServiceApi`, are handled, and trace live and verified (`pg`, plus `compute` on the latest-version put and bulk read). The unresolved rows in `docs/reference/operations.json` came from a stale `dist/operations/extracted.json`.
