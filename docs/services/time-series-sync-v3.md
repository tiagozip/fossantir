# TimeSeriesSyncServiceV3 operation verification

The existing service owns syncs and run history through `time-series-sync` in the PostgreSQL kv store. Client contracts in `c3a03945…js` confirm the v3 paths and methods. There are no captured time-series response bodies.

Preallocation now records a reservation. Updates save historical configuration snapshots, so version reads survive subsequent updates. Overwrite requests retain their policy on the sync. Allowed sync types are loaded from a persisted `allowed-sync-types` setting, with dataset-specific filtering against the existing stream store.

`server/test/time-series-sync-ops104.test.ts` exercises the ten assigned operations: put, allow-overwrite, latest, version, run by id, latest run, allowed types, dataset allowed types, batch latest and preallocation. Tests assert stored updates, historical reads and actual run records, including the failed outcome of an unconfigured sync. The tracer confirms PostgreSQL access or shared service memory for every operation. Overwrite policy is retained metadata; the local point store continues its existing timestamp upsert semantics.

`server/test/time-series-sync-v3-operations.test.ts` covers all nineteen v3 operations end to end, using the client paths verbatim: it creates a stream dataset, publishes records, creates and updates a streaming sync with optimistic version checks (409 on a stale `previousVersion`), runs it and reads the written points back from the point store, then records checkpoints, migrates the sync and reads batch, info and skip-write state.

`GET /v3/syncs/allowedSyncTypes/{datasetRid}` returns `{allowedSyncInputs}` with the editor names `ON_DEMAND` and `ON_DEMAND_STREAMING`. Sync configurations always carry `additionalResources` as an array, `getSyncInfo` carries `isScheduleEnabled`, and `runSync` adds `createdBuild: {buildRid, jobRid}` for the build it records. A preallocated id can be used once, by the user who reserved it.
