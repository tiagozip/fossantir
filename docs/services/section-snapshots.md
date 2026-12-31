# SectionSnapshotService

The five `/hubble-server/api/section-snapshots/snapshot` operations persist object-section payloads in the PostgreSQL KV store. Creation assigns a rid and version 1, updates append immutable versions, current and versioned GETs read them back, and ping computes the stored snapshot count. Unknown snapshots and versions return specific 404 errors.

The bundle consumer selects `hubbleApi` and uses `{rid, sectionSnapshot, versionMetadata: {version}}`. `server/test/section-snapshot.test.ts` dispatches through the router and verifies the complete first-revision response survives a later update, including the persisted parent and revision list. The versioned route also returns the second revision, and ping reflects the change in stored count. Unknown nonnumeric versions return the same version-not-found error as other absent versions. A traced run confirms PostgreSQL activity on all five operations.
