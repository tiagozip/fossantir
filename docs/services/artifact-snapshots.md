# artifact snapshots

`server/services/artifact-snapshots.ts` implements `ArtifactSnapshotService` at `/quiver/api/artifacts/v1/snapshots`.

## endpoints

- `POST /artifacts/v1/snapshots` validates `sourceAnalysisRid`, `securityRid` (defaults to `sourceAnalysisRid`), the tagged `value` (a `type` and a corresponding non-null payload) and optional `timeToLive` (`ONE_HOUR` or `ONE_DAY`), enforces access on both resources, and persists the snapshot in postgres KV under `quiver-artifact-snapshots`. Returns `{ artifactSnapshotRid }`.
- `GET /artifacts/v1/snapshots/snapshot/{artifactSnapshotRid}` loads the persisted snapshot, returns `Quiver:ArtifactSnapshotNotFound` when absent or expired, checks resource access, and returns `{ artifactSnapshotRid, sourceAnalysisRid, value }`.

`server/test/artifact-snapshots.test.ts` exercises both operations via the router with distinct persisted values, one-hour, one-day and no-expiry cases, an explicit security RID, invalid TTL and blank-field validation, and the snapshot-specific missing error.
