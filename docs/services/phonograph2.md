# phonograph2

service key `phonograph2Api`, prefix `/phonograph2/api`, implemented in `server/services/phonograph2.ts`.

phonograph2 does not serve object loading to the ontology screens. Workshop and Object Explorer load objects through object-set-service. The client uses phonograph2 for index status (object type registry), table staleness, raw object storage and edit events. Every dataset in the store is exposed as one object type: id is the dataset name, primary key is the first schema column, rows come from the dataset csv.

rids: type `ri.ontology.main.object-type.<name>`, table `ri.phonograph2-objects.main.table.<name>`, object `ri.phonograph2-objects.main.object.<name>.<url-encoded pk>`.

## endpoints

object registry (`/objects/registry`)
- POST `/bulk/objectTypes/metadata` takes a list of type ids, returns a map id to metadata. Unknown ids are omitted. `currentIndexMetadata` is non-null with `baseVersion`, which the client reads as "indexed and ready".
- POST `/bulk/objectTypes/usageMetadata` and POST `/bulk/relations/metadata` return requested metadata. POST `/bulk/datasets` takes `{ datasetRidAndBranchIds }` and returns `{ ontologyEntityIds }`, one entry or null per requested dataset.
- GET `/objectTypes/{id}` returns the metadata or 204, GET `/ontology/all`.
- POST `/objectTypes/{id}` and `/relations/{id}` register existing ontology entities, and POST their `/update` routes refreshes their metadata and increments a persisted registration version. DELETE unregisters. Unknown ontology entities return 404. POST `/bulk/relations/usageMetadata` computes link counts by joining the two dataset key columns and omits unregistered relations. Registration is index metadata, not an edit to the ontology definition.

table registry (`/registry`)
- POST `/bulk/tables/metadata`, `/bulk/tables/stalenessMetadata` (`{ tableStalenessMetadatas: { [tableRid]: { editCount, baseVersion } } }`), `/bulk/tables/usageMetadata`, `/bulk/datasets`
- GET `/tables/{rid}/metadata`, `/tables/{rid}/targetIndexMetadata`, `/datasets/{rid}/branches/{branch}`, writeback lookups return 204

reindex jobs (`/reindexJob`)
- GET `/tables/{tableRid}` returns the table's current and target index metadata with `status: "READY"`, or 204 for an unknown table.
- POST `/tables/{tableRid}`, DELETE `/tables/{tableRid}` and POST `/tables/{tableRid}/manage` are accepted as no-op management calls.
- POST `/bulk/tables` returns a map for the requested table rids. POST `/bulk/manage/tables` wraps its map in `reindexJobManagementInformationByTableRid`.

object storage (`/storage`)
- GET `/load/objects/{objectRid}`, POST `/load/objects`, `/load/objectsByLocator`, `/load/objectsByLocators`, `/load/partial/objects` and `/load/partial/objectsByLocators` resolve dataset-backed objects; partial calls select the requested properties.
- GET `/load/objectTypes/{id}?pageSize&pagingToken` returns `{ objects, nextPageToken }`, with the token as a row offset.
- Link loads derive links from registered link types and their dataset keys. Bulk loads, relation loads, presence checks, and initial/next scrolls by rid or locator all filter this live relation graph. Link edit events overlay additions and deletions on that graph.
- Object and link edit events are appended to `phonograph_storage_events`. Object add, modify and delete events also use the shared writeback store, so subsequent object loads reflect the edit. Event history supports forward/reverse order and filtering by object, object type or link type; payload lookup reads persisted events by edit locator.
- Success shapes for event attribution and scroll pages are inferred from bridge call sites because no captured API body exists.

other
- `/objects/permission/*` (in `phonograph2` and `phonograph2-objects`) resolves the calling principal via `gatekeeper` and checks `compass:view` / `compass:edit` on the backing dataset for `POST /permission/data/check`, `POST /permission/bulk/data`, `POST /permission/bulk/data/check` and `POST /permission/bulk/check-edit` (`objectTypeCheckEditPermissionResponses`), `/writeback/*` returns empty results, `/scroll/*` returns the first page of the requested `objectTypeId`

object shape: `{ objectRid, objectTypeId, primaryKey, properties, version }`.

not verified against a live screen. Bodies of the bulk calls are assumed to be bare json arrays, matching the bridge arguments in the bundle. Table metadata field names beyond `currentIndexMetadata`, `baseVersion` and `editCount` are inferred.
