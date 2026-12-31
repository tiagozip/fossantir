# Sync job cancellation

`SyncJobService.DELETE /jobs/{jobId}` and `SyncRunnerService.DELETE /runner/job/{jobRid}` share the existing `/foundry-sync/api` sync engine and PostgreSQL-backed `sync-service` job store. Both abort a pending RUNNING job, set its completion time, reset the owning sync to IDLE, clear retries, reschedule its next configured run, and record the aborted job as the most recent sync. Unknown jobs return a job-specific 404; already terminal jobs are idempotent 204s.

`server/test/sync-ops.test.ts` starts jobs through the runner and aborts them through each path while they await persistence, checks that the run resolves ABORTED, reads history back through the service and PostgreSQL, and checks idempotency and missing-job errors. Both successful DELETE traces report PostgreSQL work. No separate job store or canned cancellation handler was added.

The Conjure methods and paths come from the bundled SyncJobService and SyncRunnerService clients; no cancellation response body is required.

## aborting jobs

`DELETE /jobs/{jobId}` and `DELETE /runner/job/{jobRid}` share one handler. A RUNNING job becomes ABORTED with a stop time and duration, the sync returns to IDLE with the aborted job as `lastSync`, and the in-flight run returns the aborted job instead of committing output. Finished jobs are left unchanged (204) and unknown ids return `SyncService:JobNotFound` (404). `server/test/sync-job-abort.test.ts` covers both paths.
