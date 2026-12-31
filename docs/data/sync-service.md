# sync service

`syncServiceApi` maps to `/foundry-sync/api` in `docs/reference/endpoints.json`.

this module provides a local implementation of the `SyncService2`, `SyncTargetService`, and `SyncRunnerService` contracts used by the compass dataset client.

- `GET /targets/info` returns the sync targets: a "Demo Target" of type `REST` and a "Lime" target of type `lime`.
- `POST /sync2/datasets/syncs` accepts a list of dataset RIDs and returns their configured syncs.
- `GET /sync2/dataset/{datasetRid}/syncs` returns the syncs for a specific dataset.
- `PUT /sync2/dataset/{datasetRid}/branch/{branchId}/target/{targetName}/sync` and `POST ...` create or update a sync configuration.
- `DELETE /sync2/dataset/{datasetRid}/branch/{branchId}/target/{targetName}/sync` removes it.
- `POST /runner/dataset/{datasetRid}/branch/{branchId}/target/{targetName}/run` runs a local sync job, records the job, and, when the sync has an `outputRid`, snapshots the source branch files into that output dataset branch.
- `GET /runner/jobs/{jobRid}` returns the stored job result.
- `GET /sync2/output/{outputRid}/info` resolves an output dataset back to the sync entry that writes it.

dataset and branch data come from the shared store. unknown datasets and branches return status 404 with Conjure-style `NOT_FOUND` and `SyncService:<Thing>NotFound`.

writes are saved to the postgres kv table under `sync-service/syncs`, and job history is saved under `sync-service/jobs`. sync runs are local-only: they do not contact external systems, but an output-dataset sync now creates a committed snapshot transaction on the output dataset using the source branch's visible files.

## what the dataset app's sync status panel needs

the panel lives at `/workspace/dataset/{rid}` under Details -> Sync status (chunk `982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js`, CSS prefix `sy-single-dataset`). it renders one row per target, filtering out targets of type `phonograph2-cache`, and picks a per-type renderer off `targetInfo.targetType`. two response details are load-bearing and were missing:

- every sync job needs `syncRecord.tableName`. the panel's state reducer dereferences `lastSuccessfulSync.syncRecord.tableName` with no guard.
- an `IDLE` sync needs a `lastSync` and `lastSuccessfulSync`. the reducer maps `status: IDLE` with no `lastSync` and `autoSync: true` to `syncStage = UNKNOWN`, and the `UNKNOWN` renderer is a bare `<Spinner>`, so the row spins forever. the service now seeds a successful job from the dataset's latest committed transaction for any idle sync that has no history, which resolves to `SYNCED_LISTENING` ("Last synced ... No new transactions.").

syncs on the `lime-target` are normalized to carry `syncProperties.syncSpec.configurations` with `targetName`, `syncType: "lime"` and a `stableIndexName` of `ri.foundry-sync-lime.main.index.{dataset}-{branch}`, which is what the Lime row's metadata loader reads. see `docs/data/foundry-sync-lime.md` for why that feature is served here and not by `/foundry-sync-lime/api`.

verified with `bun test server/services/sync-service.test.ts server/test/batch-34.smoke.test.ts`: the runner records a successful job, updates `lastSync` and `lastSuccessfulSync`, and copies source files to the configured output dataset. verified in a headless browser against a freshly seeded database: the Sync status tab renders a "Sync to Demo Target" row and a "Sync to Lime (Elasticsearch)" row, both reporting "Last synced ... No new transactions.", with zero spinners and zero console errors.
verified with `bun test server/services/sync-service.test.ts server/test/batch-34.smoke.test.ts`: the runner records a successful job, updates `lastSync` and `lastSuccessfulSync`, and copies source files to the configured output dataset. a live run against a seeded dataset (`PUT .../sync` then `POST .../run`) returns a job with `status: "SUCCESS"` and start/stop times that is retrievable at `GET /runner/jobs/{jobRid}`, so the sync job actually executes rather than storing configuration only.
