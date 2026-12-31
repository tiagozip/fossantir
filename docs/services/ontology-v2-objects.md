# ontology-v2-objects

Public Ontology API v2 object reads under `/api/v2/ontologies/{ont}/objects/{type}`. The ontology segment is accepted but not checked, there is one ontology. Object types come from `objectTypes()` in `phonograph2-objects.ts`, so ids and primary keys match the GraphQL path. Reads run through the query executor with a scan of the backing dataset, so virtual datasets push the filter, sort and limit down to the source. `?branch=` selects the dataset branch.

## Routes

- `GET /{ont}/objects/{type}` takes `pageSize`, `pageToken`, `orderBy`, `select` and `excludeRid`.
- `GET /{ont}/objects/{type}/{pk}` takes `select` and `excludeRid`.
- `POST /{ont}/objects/{type}/search` takes `where`, `orderBy`, `select`, `pageSize`, `pageToken` and `excludeRid`.
- `POST /{ont}/objects/{type}/count` takes `where` and returns `{count}`.

Any other path or method returns undefined so the router moves on.

## Shapes

An object is `{__rid, __primaryKey, __apiName, ...properties}`. `__rid` is dropped with `excludeRid`. Null and empty properties are omitted. Integers and doubles are JSON numbers, long and decimal values stay strings, timestamps are ISO strings.

A page is `{data, nextPageToken, totalCount}`. `totalCount` and `count` are decimal strings, as in the OSDK. `nextPageToken` is omitted on the last page. The token is base64 of the next offset, rows are ordered by the requested keys and then the primary key so pages never overlap.

`orderBy` on GET is `prop:asc,prop:desc` and a `properties.` prefix is accepted. On search it is `{fields: [{field, direction}]}`.

## Where grammar

`eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `in`, `isNull`, `contains`, `startsWith`, `containsAnyTerm`, `containsAllTerms`, `containsAllTermsInOrder`, `withinDistanceOf`, `withinPolygon`, `intersectsPolygon`, `doesNotIntersectPolygon`, `withinBoundingBox`, `intersectsBoundingBox`, `doesNotIntersectBoundingBox`, `and`, `or`, `not`. Leaves are `{type, field, value}`, `and` and `or` take an array in `value`, `not` takes one clause. Geo clauses accept either `field` or `propertyIdentifier` and evaluate against geohash, GeoJSON, WKT, `lat`/`lon` pairs and derived geo properties. `eq` with a null value is a null check and `neq` is its negation, so it matches missing values too. Text terms match as case-insensitive substrings, and a missing `field` or `*` searches every string property.

## Errors

`{errorCode, errorName, errorInstanceId, parameters}`. A missing type is 404 `ObjectTypeNotFound`, a missing primary key is 404 `ObjectNotFound`. Unknown properties are 400 `PropertiesNotFound`, a bad token is 400 `InvalidPageToken`, an unknown operator is 400 `UnsupportedFilter`.

## Not covered

Derived properties in returned object fields. Link traversal, aggregations and object sets are served by their own services, see `ontology-v2-links.md`, `ontology-v2-aggregate.md` and `ontology-v2-object-sets.md`.
