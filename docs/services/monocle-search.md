# monocle search

service: `server/services/monocle-search.ts`, key `monocleSearchApi`, prefix `/foundry-search/api` (from `docs/reference/endpoints.json`). The file name follows the task, but the prefix is the base path of `monocleSearchApi`, because the client builds every call from that base.

## what the client does

The client reaches this base through `fetchClient(..., "monocleSearchApi")`. Two services sit behind it in the bundles:

- `QuiverSearchService.search`, `POST /quiver/v0/search`. `QuiverArtifactService.searchArtifacts` and `searchQuiverArtifacts` wrap it and pass `{ body: { text, type, inputType, outputType }, limit }`. The handler indexes Quiver artifacts and analyses from `server/services/quiver.ts` and returns `{ result: [{ indexedArtifact: { artifactRid, version, name, documentation, type, inputs, outputs, analysisRid, created, modified }, highlights }], scrollId, nextPageToken, totalHits }`.
- `CompassSearchService.search`, `POST /compass/v0/search`. Indexes resources from the Compass store and returns `{ result: [{ indexedResource: { resource, tags, collections }, result: resource, highlights }], scrollId, nextPageToken, totalHits }`.
- `CompassSearchService.searchV2`, `POST /compass/v2/search`. Evaluates the full `CompassSearchFilter` union (`and`, `or`, `not`, `name`, `displayName`, `description`, `createdBy`, `createdAt`, `lastModified`, `isProject`, `isNamespace`, `trashStatus`, `inTrash`, `pathClause`, `inPath`, `autosaveStatus`, `hasSchema`, `columns`, `branches`, `collections`, `tags`, `tagRid`, `statusType`, `deprecated`, `isEndorsed`, `resourceType`, `service`, `instance`, `inRids`, `inProjectRids`, `inNamespaceRids`) and returns `resourceRidSearchResult` when `fetchFields` is `RIDS` or `searchResults` when `fetchFields` is `ALL` or `SEARCH_RESULTS`.
- `CompassSearchService.searchAndGetRids`, `POST /compass/v2/search-and-get-rids`. Runs the same filter and text query against the resource store and returns `{ results: [{ resourceRid, highlights }], nextPageToken, totalHits }`.
- `CompassSearchService.aggregateByField`, `POST /compass/v0/aggregate-field`, `aggregateByResourceType`, `POST /compass/v0/aggregate-resource-type`, `aggregateByFilters`, `POST /compass/v0/aggregate-filters`, `getProjectsByNamespace`, `POST /compass/v0/get-projects-by-namespace`, and `listResourcesWithPathPrefix`, `POST /compass/v0/list-resources-with-path-prefix`.
- `MonocleSearchService.search`, `POST /monocle/v0/search`, and `warmCache`, `POST /monocle/v0/warmCache`. Used by Monocle's advanced search panel and folder path autocomplete (`loadFolders` queries `{ clause, limit: 5000, fetchSchema: false }` and maps `hits.map(h => h.location)`). Returns `{ hits: [{ rid, name, location, inTrash, columns?: { master: [{ name, type }] } }], totalHits, total }`.
- `TypeRegistrySearchService.searchValueTypes`, `POST /type-registry/v0/search/value-types`. Returns `{ valueTypes: [{ indexedValueType }], totalResults, nextPageToken }`.
- `PublicDocsSearchService`, `POST /publicdocs/v0/hybrid-search`, `lexical-search`, and `semantic-search`. Filters the bundled local documentation index by query and limit and returns `{ results: [{ path, title, snippet, platform, score }] }`. Hybrid and semantic searches rank matching documents with local hash embeddings; the current index has only three entries.
- `FoundrySearchOntologyMetadataSearchService`, `POST /ontology/v1/search/objectTypes`, `POST /ontology/v2/search/objectTypes`, `POST /ontology/v1/search/actionTypes`, `POST /ontology/v1/search/linkTypes`, `POST /ontology/v1/search/sharedPropertyTypes`, `POST /ontology/v1/search/interfaceTypes`, `POST /ontology/v1/search/typeGroups`, `POST /ontology/v1/search/titleInCombinedEntityType`, and `GET /ontology/v1/semanticSearch/objectTypes/status`. Interface, shared-property, and type-group searches read the persisted ontology changes store and filter by text, ontology rid, Conjure clause, and paging. Action and link searches also filter and paginate their ontology entities; object searches apply RID inclusion, exclusion and clauses. The six v1 routes are tested against created ontology entities and differing queries.
- `NotepadSearchService`, `POST /check-features` (returns `{ result: ["SEMANTIC_SEARCH"] }`), `POST /notepad/v0/search`, and `POST /notepad/v0/semanticSearch`.
- `FoundrySearchOntologyMetadataSearchService`, `POST /ontology/v1/search/objectTypes`, `POST /ontology/v2/search/objectTypes`, `POST /ontology/v1/search/actionTypes`, `POST /ontology/v1/search/linkTypes`, `POST /ontology/v1/search/sharedPropertyTypes`, `POST /ontology/v1/search/interfaceTypes`, `POST /ontology/v1/search/typeGroups`, `POST /ontology/v1/search/titleInCombinedEntityType`, and `GET /ontology/v1/semanticSearch/objectTypes/status`. Interface, shared-property, and type-group searches read the persisted ontology changes store and filter by text, ontology rid, Conjure clause, and paging.
- `NotepadSearchService`, `POST /check-features` (returns the requested features that the service supports for an existing Notepad the caller can view), `POST /notepad/v0/search`, and `POST /notepad/v0/semanticSearch`.
- `MediaSearchService`, `POST /media/v0/documents/semantic-search`, `POST /media/v0/documents/get-search-types`, and `POST /media/v0/documents/get-used-embedding-models`.

## endpoints covered

| method | path | response |
| --- | --- | --- |
| POST | `/foundry-search/api/quiver/v0/search` | `{ result: [{ indexedArtifact, highlights }], scrollId, nextPageToken, totalHits }` |
| POST | `/foundry-search/api/compass/v0/search` | `{ result: [{ indexedResource, result, highlights }], scrollId, nextPageToken, totalHits }` |
| POST | `/foundry-search/api/compass/v2/search` | `{ results: { type, ... }, nextPageToken, totalHits }` |
| POST | `/foundry-search/api/compass/v2/search-and-get-rids` | `{ results: [{ resourceRid, highlights }], nextPageToken, totalHits }` |
| POST | `/foundry-search/api/compass/v0/aggregate-field` | `[{ aggregateField, statistics }]` |
| POST | `/foundry-search/api/compass/v0/aggregate-resource-type` | `{ statistics }` |
| POST | `/foundry-search/api/compass/v0/aggregate-filters` | `{ statistics }` |
| POST | `/foundry-search/api/compass/v0/get-projects-by-namespace` | `{ projectsByNamespace }` |
| POST | `/foundry-search/api/compass/v0/list-resources-with-path-prefix` | `{ resources, rids, nextPageToken }` |
| POST | `/foundry-search/api/monocle/v0/search` | `{ hits: [{ rid, name, location, inTrash, columns }], totalHits, total }` |
| POST | `/foundry-search/api/monocle/v0/warmCache` | `{}`; refreshes the master-branch schema cache from `dataset_schemas` for subsequent Monocle searches |
| POST | `/foundry-search/api/type-registry/v0/search/value-types` | `{ valueTypes: [{ indexedValueType }], totalResults, nextPageToken }` |
| POST | `/foundry-search/api/publicdocs/v0/hybrid-search` | `{ results }` |
| POST | `/foundry-search/api/ontology/v2/search/objectTypes` | `{ objectTypes, totalResults, nextPageToken }` |
| POST | `/foundry-search/api/ontology/v1/search/interfaceTypes` | persisted `{ interfaceTypes: [{ interfaceType, ontologyRid, ontologyVersion }], totalResults, nextPageToken }` |
| POST | `/foundry-search/api/ontology/v1/search/sharedPropertyTypes` | persisted `{ sharedPropertyTypes: [{ sharedPropertyType, ontologyRid, ontologyVersion }], totalResults, nextPageToken }` |
| POST | `/foundry-search/api/ontology/v1/search/typeGroups` | persisted `{ typeGroups: [{ typeGroup, ontologyRid, ontologyVersion }], totalResults, nextPageToken }` |
| GET | `/foundry-search/api/ontology/v1/semanticSearch/objectTypes/status` | `{ status, isEnabled, indexedObjectTypes }`; checks whether current object-type names produce nonempty local embeddings |
| POST | `/foundry-search/api/ontology/v1/search/titleInCombinedEntityType` | `{ entities, totalResults, nextPageToken }` |
| POST | `/foundry-search/api/check-features` (also reached as `/ai-fde/api/check-features`) | `{ result }`; `SEMANTIC_SEARCH` only for a persisted, viewable Notepad |
| POST | `/foundry-search/api/notepad/v0/search` | `{ results: [] }` |
| POST | `/foundry-search/api/notepad/v0/semanticSearch` (also reached as `/ai-fde/api/notepad/v0/semanticSearch`) | `{ results: [{ rid, resourceRid, name, score }], totalHits, nextPageToken }`; ranks persisted, viewable Notepad contents by local hash embedding cosine score |
| POST | `/foundry-search/api/media/v0/documents/semantic-search` | `{ results: [] }` |
| POST | `/foundry-search/api/opus/search-arounds/v0/search` | `{ result: [{ indexedSearchAround, highlights }], scrollId, nextPageToken, totalHits }` |
| POST | `/foundry-search/api/opus/search-arounds-v2/v0/search` | `{ result: [{ indexedSearchAroundV2, highlights }], scrollId, nextPageToken, totalHits }` |

## typeahead

Monocle's filter autocomplete (`loadFolders`) queries `POST /foundry-search/api/monocle/v0/search` and reads `hits.map(h => h.location)`, while ontology entity title typeahead queries `POST /foundry-search/api/ontology/v1/search/titleInCombinedEntityType` and value type lookups query `POST /foundry-search/api/type-registry/v0/search/value-types`.

## notepad feature checks

`POST /foundry-search/api/check-features` accepts a resource reference and requested features. it returns `{ result: [] }` because semantic document search is not implemented. Notepad calls `result.includes("SEMANTIC_SEARCH")`; an empty object does not satisfy this contract.
