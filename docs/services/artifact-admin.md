# Artifact administration

`ArtifactAdminService` is mounted at `/ai-fde/api/admin-artifact`. All 27 bundle operations are implemented and require an administrator.

The service reuses the persisted artifact map from `artifact-service.ts`, so changes are visible through Contour and Quiver artifact reads. Search filters by query, IDs, type and deletion state; debugging loads include live or deleted records. Security operations load, normalize, redact selected fields, and add the current administrator to discretionary access. Lost-access loads exclude the requested user's owned or discretionary-access artifacts.

Bulk edits persist pending jobs and execute supported name/security changes or soft deletion when `run-bulk-edit` is called. Deleted records persist in a graveyard; reindex rebuilds its search index, undelete restores records, and hard-delete removes both live and graveyard copies. Locale settings persist in the existing Postgres KV store.

RTP quarantine and retry entries are destination lists under artifact data `rtp.quarantine` and `rtp["retry-queue"]`. Both system-ID and peer-RID variants enumerate, check, remove or clear these lists. This is local queue administration, not transport to a remote peer.

The bundle establishes methods and paths but no captured response exists. The inferred local request convention is `artifactIds`, `systemIds`/`peerRids`, `edit`, `userId`, and `fields`; arrays of artifact IDs are also accepted. Tests in `server/test/artifact-admin.test.ts` exercise every listed route against shared artifact state and verify the resulting mutations. Traces show Postgres persistence or shared store memory for every successful operation.
