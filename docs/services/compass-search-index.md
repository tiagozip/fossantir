# Compass search metadata and history

The Compass `SearchService` routes are served by `server/services/compass-search-index.ts` and `compass-extras.ts`:

- `POST /compass/api/search/{rid}/{bucket}` stores one object of `indexMetadata` in the `compass-search-metadata` PostgreSQL KV namespace. It requires write access and replaces only the requested bucket. It returns 204; the client's `synchronous` query is accepted.
- `POST /compass/api/batch/search/{bucket}` accepts a rid-keyed object, or `{metadatas: {...}}`. The whole batch is validated before a write, so an unknown rid causes a 404 with no partial update.
- `POST /compass/api/searchTextHistory` accepts a string, `{text}` or `{searchText}`, trims it, removes earlier duplicates and keeps 100 entries per user.
- Compass `/search` and `POST /compass/api/aggregate-field` match the search text against resource names, descriptions and indexed metadata. The facet query uses the same visibility and filter evaluator as search, including `inPath`, `tagRid`, `userIds` and `inCatalog`. It returns `TAGS_FIELD`, `COLLECTIONS_FIELD` and resource type counts.

The focused test exercises all three write routes, including the `metadatas` wrapper and accepted text-history body variants, and checks both search results and stored state. All three writes show PostgreSQL activity in the trace. The request body names come from the bundled client. The metadata shape is unknown, so each bucket is stored as an opaque JSON object.
