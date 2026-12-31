# ontology-v2-links

public ontology API v2 linked object reads. `server/services/ontology-v2-links.ts` serves them under `/api/v2/ontologies`, next to the client-facing object set service.

## endpoints

- `GET /api/v2/ontologies/{ontology}/objects/{objectType}/{primaryKey}/links/{linkApiName}` lists the objects on the other side of the link. the query takes `pageSize`, `pageToken`, `orderBy` and `select`. `pageSize` defaults to 100 and caps at 1000. `orderBy` takes `property:asc,property:desc`. `select` repeats once per property. the response is `{ data: [...], nextPageToken }`.
- `GET /api/v2/ontologies/{ontology}/objects/{objectType}/{primaryKey}/links/{linkApiName}/{linkedPrimaryKey}` returns one linked object directly. it returns `LinkedObjectNotFound` when the two objects are not linked.

the `{ontology}` segment is accepted and not checked. the seed has one ontology.

## how links resolve

link definitions come from `allLinkTypes()` in `ontology-metadata.ts`. a link matches by its api name on either side.

- the one side calls the link with `oneToManyLinkMetadata.apiName` and reaches the many side.
- the many side calls the link with `manyToOneLinkMetadata.apiName` and reaches the one side. the search around passes `relationSide: "TARGET"` so self links resolve the right direction.

interface links come from `objectTraits()`, which lists the object's implemented interfaces and their `links` map. `interfaceLinkOf()` gives the interface link api name. they go through `interfaceLinkSearchAround`, so `object-set-service` picks the mapped concrete link.

the rows come from `pageObjectSet()` in `object-set-service.ts`. the source object is checked with `loadObjectRows()`. a single linked object intersects the link set with a static set of candidate rids, one per object type, so the target type does not need to be known up front.

## object shape

each object is `{ __apiName, __primaryKey, __title, ...properties }` with plain values, not the typed `{ type, [type]: value }` map the client uses. property names are the field names. when `select` is set, derived properties such as geo fields are dropped too.

## errors

all 404s use `errorCode: "NOT_FOUND"` with an `errorName` and `parameters`.

- `ObjectTypeNotFound` means no object type has that api name.
- `LinkTypeNotFound` means the object type has no link with that api name, on either side or through an interface.
- `ObjectNotFound` means the source object does not exist.
- `LinkedObjectNotFound` means the single linked read found no link to that primary key.

the 400s are `InvalidPageSize` for a `pageSize` that is not a positive integer, and `InvalidPageToken` for a token that is not a non-negative integer.

## gaps

- many-to-many links are not modelled. `allLinkTypes()` only emits one-to-many definitions, so there is nothing to resolve.
- interface links are wired through `interfaceLinkSearchAround`, but no seeded interface link exists to exercise them. the tests cover concrete links only.
- the upstream default page size and the `ObjectsExceededLimit` cap are not implemented. i didn't verify the upstream default page size.
