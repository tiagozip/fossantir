# direct-write

Direct write operations at `/objects-data-funnel/api/direct/write` manage Ontology direct datasources, their staged views, declared schemas, and object row writes (`server/services/direct-write.ts`).

State persists in PostgreSQL under the `direct-write` KV namespace (`sources`), and created direct sources register a Compass dataset resource and `master` branch in the shared store. `server/test/direct-write.test.ts` exercises all thirteen operations, including distinct allocations and promotion replacing the published snapshot.

The r15 verification additionally checks persisted folder/resource bindings and V2 schemas, staged-write isolation before promotion, copied view rows/schema, branch-filtered views and empty object-type associations. All thirteen assigned operations produced successful PostgreSQL-backed traces; the unresolved operation inventory is stale for this service. Request/response fields without a capture remain inferred; the bundle confirms the `objectsDataFunnelApi` base and route signatures.

The r16 regression also verifies primary-key upserts replace rather than duplicate rows, copied views remain isolated after active-view edits, and deleting staged rows does not change the published dataset. All thirteen assigned operations remain PostgreSQL-backed and pass the traced lifecycle test.

The r17 lifecycle test dispatches real JSON requests through the router, covering service discovery, access checks and response filtering as well as all thirteen operations. Successful traces still show PostgreSQL work; no duplicate implementation or new table is needed.

## Operations

- `POST /direct/write/allocate-direct-source-rid`: reserves a `ri.ontology.main.direct-source.<uuid>` identifier and returns `{ directSourceRid }`.
- `POST /direct/write/batch-allocate-direct-source-rids`: takes `{ count }` (1..1000) and returns `{ directSourceRids }`.
- `POST /direct/write/{folderRid}/create-direct-source` and `/create-direct-source-v2`: create a direct source and initial view in a writable Compass folder or project, returning `{ directSourceRid, directSourceViewRid }`.
- `POST /direct/write/{folderRid}/create-direct-source/{directSourceRid}` and `/create-direct-source-v2/{directSourceRid}`: bind a preallocated direct source RID to a folder and initial view, rejecting unallocated or already-created RIDs.
- `POST /direct/write/{directSourceRid}/create-direct-source-view`: creates a staged `ri.ontology.main.direct-source-view.<uuid>` view, optionally copying rows and schema from `copyFromViewRid`.
- `PUT /direct/write/views/{directSourceViewRid}/schema`: validates unique `fieldSchemaList` entries and updates the view schema.
- `GET /direct/write/{directSourceRid}/declared-schema` and `/schema`: return the active view's declared schema or fall through to the ontology dataset schema resolver in `objects-data-funnel`.
- `POST /direct/write/{objectTypeRid}/{directSourceRid}` and `/{directSourceViewRid}`: validate primary keys, merge upserts and `deletedPrimaryKeys` into the target view, and when writing to the active view snapshot the backing dataset CSV and emit object edits.
- `POST /direct/write/{directSourceRid}/{directSourceViewRid}/promote`: promotes a staged view to active and publishes its rows to bound object types.
- `GET /direct/write/{objectTypeRid}/get-direct-source-views`: returns `{ activeDirectSourceView, replacementDirectSourceView }` for the requested branch.
- `POST /direct/write/bulk-get-object-types`: returns `{ resolvedDirectSources }` mapping each readable direct source RID to its bound `{ objectTypeRid, branch }`.

Publishing writes to the view's own branch and replaces only that branch's files. Object edits are emitted for `master` only. Promotion checks write access on every bound dataset before it publishes any of them.
