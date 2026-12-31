# sync incremental

`server/services/sync-service.ts` (foundry-sync) now runs syncs in two modes and schedules them itself.

## configuration

A sync is created or updated with `PUT /foundry-sync/api/sync2/dataset/{rid}/branch/{branch}/target/{target}/sync`. These body fields are new, all optional:

- `mode`: `SNAPSHOT` (default, copies every visible file each run) or `INCREMENTAL`.
- `schedule`: `{ cronExpression, timeZone }` or `{ intervalSeconds }`. Cron goes through `server/lib/cron.ts`. A bad expression, zone, mode or retry value returns 400 `SyncService:InvalidSyncConfiguration`.
- `retry`: `{ maxAttempts, initialDelayMs, maxDelayMs }`, defaults 3, 1000, 3600000. The delay before attempt n+1 is `initialDelayMs * 2^(n-1)`, capped at `maxDelayMs`.
- `externalTarget`: `{ type: "postgres", connectionString, schema, table }`. `connectionString` must be a secret reference (`cred:scope/id`, `env:NAME`, `file:name` or `pass://vault/item/field`), and configuring an external target requires an admin caller with read access to the source dataset. Runs execute through the query executor so dataset permissions and row-level policies apply, then replace the target PostgreSQL table inside one transaction.

`POST` on the same path updates the existing configuration, preserving omitted top-level properties and recomputing the schedule. `GET /foundry-sync/api/targets/info` includes locally configured targets alongside the built-ins; use `datasetRid` to scope the configured targets to one dataset.

## incremental behaviour

The sync stores the last committed source transaction it copied as `syncState.watermarkTransactionRid`. An incremental run copies files from committed transactions after it and writes them as one APPEND transaction on the output dataset. With no valid watermark, or when a SNAPSHOT transaction landed after it, the run writes a SNAPSHOT of the visible files. With nothing new it copies nothing and writes no output transaction.

A run fails when `outputRid` is set but the output dataset or its branch does not exist. A failed run does not move the watermark.

## scheduling, retries, pause

An in-process tick runs every second (`tickSyncs`, exported with `setSyncClock` for tests). It starts a sync when `syncState.nextRunAt` is due, or `syncState.retryAt` is due after a failure. A failure with attempts left sets `retryAt` and `syncState.attempt`. After the last attempt the count resets and the normal schedule continues. Paused syncs are skipped by the tick, retries included. Manual runs still work while paused.

Only one run per sync at a time. A second `POST .../runner/.../run` while one is in flight returns 409 `SyncService:SyncAlreadyRunning`.

## routes added

- `POST .../sync/pause` and `POST .../sync/resume` on the sync path, returning the sync with `syncState.paused`.
- `DELETE .../sync` removes a configured sync (returning 404 `SyncService:SyncNotFound` if absent, 409 if running) and persists the deletion.
- `GET /runner/dataset/{rid}/branch/{branch}/target/{target}/jobs` returns job history, newest first.
- `DELETE /jobs/{jobId}` (`SyncJobService.abortSyncJob`) and `DELETE /runner/job/{jobRid}` (`SyncRunnerService.abortSync`) mark the sync job `ABORTED`, update the parent sync's `lastSync` and persist to PostgreSQL.

Jobs gained `mode`, `trigger` (MANUAL, SCHEDULE, RETRY), `attempt`, `filesCopied`, `rowsCopied`, `bytesCopied`, `durationMs`, plus the existing `errorMessage` and `syncRecord.error` on failure. Row counts are non-empty lines, minus a header line for `.csv` files.

## not done

Schedules and retries only run while the server is up, and missed ticks collapse into one run. Rows are counted from line breaks, not parsed per format. `externalTarget` only supports PostgreSQL snapshot replacement; incremental upserts and S3 or other database targets are not implemented.
