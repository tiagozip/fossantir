# retention sweeper

covers the scheduled execution of approved retention policies and the deletion leg of deletion contexts. the policy model and the approval flow are in [retention.md](retention.md), and the deletion request contract is in [deletion-coordinator.md](deletion-coordinator.md).

## sweep and dry run

`sweepRetentionPolicies(referenceTime, {dryRun})` in [../../server/lib/retention.ts](../../server/lib/retention.ts) returns `{removedTransactions, removedFiles, freedBytes}`. a dry run returns the same counts and changes nothing. `executeRetentionSweep({dryRun, referenceTime, trigger})` runs the sweep and writes one `retention.sweep` row to `audit_log` through `recordAudit` in [../../server/lib/audit.ts](../../server/lib/audit.ts). the row carries `trigger`, `dryRun`, `referenceTime`, `transactions`, `files`, `bytes` and the removed transaction rids.

## schedule

`startRetentionSweeper({intervalMinutes})` starts an unref'd interval timer and returns a stop function, or `undefined` when the interval is `0`. the interval comes from `FOSSANTIR_RETENTION_SWEEP_MINUTES` through `retentionSweepIntervalMinutes`, which defaults to 60 and treats invalid or non-positive values as disabled. nothing starts on import, so tests stay quiet unless they call it.

## deletion execution

`POST /deletion-coordinator/api/deletion-contexts/{rid}/start` marks the context `IN_PROGRESS`, removes the seed tree and its dataset transactions, files and bytes, then marks it `COMPLETE`. a failed removal puts the context back to `NOT_STARTED`. a second start returns 409.

`GET /deletion-coordinator/api/deletion-contexts/{rid}/status` returns `{rid, status, counts: {resources, transactions, files}, bytesFreed, startedAt, completedAt}`. a context that never ran reports zero counts. the route is a fossantir addition, since the shipped client has no contract for it.

## wiring and limits

- `server/services/fossantir-retention.ts` calls `startRetentionSweeper` on import, so the one timer runs in a default boot. its admin `POST /fossantir/api/retention/sweep` route still sweeps through its own `runSweep`.
- `server/lib/cron.ts` only parses and computes cron expressions. the sweeper uses a plain interval rather than a cron schedule.

covered by `server/test/retention-sweeper.test.ts`.
