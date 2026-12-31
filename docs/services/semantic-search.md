# Semantic search

`SemanticSearchService` is served at `/language-model-service/api/semantics/v1`.
The bundle binds its client to `languageModelServiceApi`, not `aipAssistApi`.

## Covered operations

All 16 listed operations are implemented and exercised through the router in
`server/test/semantic-search.test.ts`:

- `PUT /indexes`: create a user-scoped index with a generated RID.
- `PUT /indexes/{indexRid}` and `/indexes/{indexRid}/v2`: create a named index.
- `PUT /createIndexAndResource/{indexLocator}/v2`: create an index and a Compass
  `semantic-search-index` resource atomically, with optional `name` and `parentRid`.
- `GET /indexes`: list indexes, optionally selecting repeated `indexRids` query
  parameters in PostgreSQL rather than loading unrelated index configurations.
  User-scoped indexes are visible only to their owner.
- `GET /indexes/{indexRid}`: read persisted configuration and dimensions.
- `DELETE /indexes/{indexRid}`: delete the index and cascade its documents; remove
  the Compass resource when this service created it.
- `POST /indexes/{indexRid}/documents/update`: embed and upsert documents, plus
  optional `deletedDocuments` IDs.
- `POST /indexes/{indexRid}/documents/updateWithEmbeddings`: the same transaction,
  using each document's supplied `embedding`.
- `POST /indexes/{indexRid}/documents/get` and `/getWithEmbeddings`: select IDs
  using `{ documents: ["id"] }`, returning `{ documents: [...] }`.
- `GET /indexes/{indexRid}/documents/get-all-ids`: return all sorted IDs.
- `POST /indexes/{indexRid}/documents/get-all-ids`: keyset pagination with
  `pageSize`, `pageToken`, and an optional `nextPageToken` in the response.
- `POST /indexes/{indexRid}/documents/search`: cosine-ranked search.
- `POST /indexes/{indexRid}/documents/search-bulk`: independent searches supplied
  as `{ queries: [...] }`, returning `{ results: [{ results: [...] }] }`.
- `POST /documents/search`: search the specified `indexRids` together.

## Shapes and local semantics

Index creation persists the supplied configuration, or the `config` object when
present, and returns it with `indexRid` and optional `dimensions`. Creation of an
existing RID returns 409 rather than destroying its documents.

Documents have `documentId`, `text`, and optional `metadata`. Additional document
fields survive round trips. Embeddings are stored separately from the document;
only `getWithEmbeddings` returns them. The client citation loader confirms
`documents` request/response fields, `documentId`, and `metadata.url`.

Search accepts `query` text or an explicit `embedding`, `limit` (also `topK`), and
an optional exact-match metadata `filter`. Results contain document fields,
`indexRid`, and a cosine `score`, ordered by descending score. Text embeddings
reuse `server/lib/embeddings.ts` with `local-hashing-384`; no external model or
network access is required. Supplied vectors must be finite, nonempty, and match
the index's dimension, established by configuration or its first write. Invalid
batches are rejected atomically, without deleting or changing existing documents.

Migration `112_semantic_search.sql` stores indexes and documents in PostgreSQL.
Every operation reads or writes through `server/db`. Tests assert SQL persistence,
search ranking, multi-index filtering, custom vectors, pagination, atomic invalid
writes, owner visibility, document replacement, and cascading deletion. Concurrent
first writes must agree on dimensions: when two batches race with different
vector lengths, exactly one commits. Deletion-only batches preserve those
established dimensions.

A traced router test run confirmed successful PostgreSQL-backed calls for all 16
operations under `languageModelServiceApi`; the checked-in operation inventory
predates that verification. The r16 recheck ran both service tests through the shared test limiter with
`FOSSANTIR_OP_TRACE`: all 16 method/path templates returned 2xx with `pg`
state, including both verbs on `get-all-ids`. It also asserts that a
multi-index search reports the originating index RID for each document and
that an unknown index fails instead of silently ignoring it. The tests also
check exact cosine scores for orthogonal vectors, ranking with a different query
vector, document isolation between indexes, and rejection of a zero page size.

The r17 verification again exercised all 16 operations with PostgreSQL state.
It also checks that v2 creation persists nested configuration and that replacing
an explicit embedding changes subsequent filtered bulk-search results. Creation
and deletion of resource-backed indexes drain the Compass store flush queue so a
pending snapshot cannot leave the deleted resource in PostgreSQL. The operation
extractor now explicitly maps `SemanticSearchService` to
`languageModelServiceApi` for subsequent inventory regeneration.

No semantic-search response captures exist in `server/captured`. Beyond the
citation lookup fields, success shapes and advanced configuration semantics are
local inferences, not claims of exact tenant behavior. This implementation uses
local hashing rather than a trained semantic model and scans selected indexes
in memory after reading their documents from PostgreSQL.
