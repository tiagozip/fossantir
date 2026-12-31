# ontology-v2-aggregate

public ontology api v2 aggregation under `/api/v2/ontologies`. the service lives in `server/services/ontology-v2-aggregate.ts` and the tests in `server/test/ontology-v2-aggregate.test.ts`.

## endpoints

- `POST /api/v2/ontologies/{ontology}/objects/{objectType}/aggregate`
- `POST /api/v2/ontologies/{ontology}/objectSets/aggregate`

the ontology segment is accepted and ignored because fossantir runs one ontology. an unknown object type returns 404 `ObjectTypeNotFound`. a property name that does not exist on the type returns 400 `PropertiesNotFound` on the single-type route.

## request shape

the request body has these top level fields:

- `aggregation`: a list of `{type, name, field}`. `type` is one of `count`, `sum`, `avg`, `min`, `max`, `approximateDistinct`, `exactDistinct` or `approximatePercentile`. `count` takes no field. `approximatePercentile` takes `approximatePercentile` between 0 and 1, defaulting to 0.5.
- `groupBy`: optional list of `{type, field}`. `exact` takes `maxGroupCount`. `ranges` takes `ranges: [{startValue, endValue}]` with the end exclusive. `fixedWidth` takes `fixedWidth`. `duration` takes `value` and `unit`.
- `where`: optional filter tree. `objectSet`: required on the objectSets route only. it takes the public v2 shape that `@osdk/client` sends (`{type: "base", objectType}`, `filter`, `union` and the rest), translated by `internalObjectSet` in `ontology-v2-object-sets.ts`, and the internal shape is still accepted.

the shapes come from the OSDK api-docs templates in the frontend bundles. the `where` clause names also come from the bundles. the list is `and` with `whereClauses`, `not` with `whereClause`, `eq`, `gt`, `gte`, `lt`, `lte`, `in`, `isNull`, `startsWith`, `containsAnyTerm`, `containsAllTerms` and `containsAllTermsInOrder`. the `whereClauses` and `whereClause` names inside `and`, `or` and `not` come from the public spec, not from a captured response.

## response shape

```json
{"excludedItems": 0, "data": [{"group": {"status": "delivered"}, "metrics": [{"name": "count", "value": 15}]}]}
```

- exact groups carry the typed value of the property, or `null` for empty values.
- fixed width groups carry the bucket start as a number.
- range groups carry `{startValue, endValue}`.
- duration groups carry the bucket start as an ISO timestamp.
- with no `groupBy`, the response always has one group with an empty `group` object, even when nothing matches.
- with `groupBy` and no matching rows, `data` is an empty list.
- `maxGroupCount` keeps the groups with the most rows and reports the rows in the dropped groups as `excludedItems`.

## what the numbers mean

- `sum` over no numeric values returns 0. `avg`, `min`, `max` and `approximatePercentile` return `null`.
- `approximateDistinct` is exact here. this matches the value a client gets, but the numbers will not change if a future version switches to a sketch.
- percentiles use the nearest rank method.
- `duration` supports `MILLISECONDS`, `SECONDS`, `MINUTES`, `HOURS`, `DAYS` and `WEEKS`. `MONTHS` and `YEARS` are not implemented yet.

## limits

rows come from `objectRidsOfDefinition` in `object-set-service`, which reads at most 10,000 rows per object type. the aggregation then runs in memory over the loaded rows. a set larger than that cap is counted only up to the cap. the query layer can push this work to the database later without changing the response.
