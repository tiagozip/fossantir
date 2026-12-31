# scheduler triggers

`server/services/scheduler.ts` evaluates schedule triggers and starts builds through `startRun` in `build2`. any dataset that exists can be targeted. a dataset that a code repository writes runs that repo's python transform, and a dataset with neither a pipeline nor a repo completes as a no-op build.

## trigger types

- time: `time.time.{cronExpression, timeZone}`, evaluated with `nextRunTimes` from `server/lib/cron.ts`. `tickSchedules(now)` runs every 15 seconds and takes a clock argument, so tests drive it with a fake clock. each schedule keeps its own evaluation watermark, starting at its creation time, and a cron instant between the watermark and `now` satisfies the trigger.
- dataset updated: event `transactionCommitted` with `datasetRid` and `branch`. fed by `onTransactionCommit` in `server/lib/store.ts`.
- job succeeded: event `jobSucceeded`. a hook pushed on `buildHooks` from `pipeline-executor.ts` marks a dataset and branch as building. the next commit on it dispatches `jobSucceeded`. builds started by a schedule that produce no transaction dispatch it directly.
- run succeeded and run failed: events `scheduledRunSucceeded` and `scheduledRunFailed`, dispatched after every schedule run.
- `and` and `or` nest freely. every leaf that happened is remembered per schedule in `state.satisfiedTriggers`. `or` fires on any leaf, `and` when all children are satisfied. the memory resets when the schedule fires or is blocked, so an `and` needs both parts again for the next run.

## when a satisfied trigger does not run

paused schedules ignore events and ticks entirely. a trigger that is satisfied while the schedule is expired, outside its project scope, or blocked by a failed previous run is reset without a run.

- expired: `schedule.expired`, set by `update-schedule-expiration`.
- scope: when `tokenMode` is not `USER_TOKEN` and `projectRids` is not empty, every dataset the action builds must sit under one of those projects.
- previous failure: with `triggerAfterSuccessfulRun` true, triggered runs are skipped while the latest run failed. this field name comes from the client schema, the exact semantics are inferred.

## run records

runs started by a trigger store the fulfilled leaf triggers. `runView` returns them as `reason.conditionallyTriggered.fulfilledConditionsV2`, using the same view as the trigger itself. manual runs still report `userTriggered`.

`branchFallbacks` are honored: the first of the branch and its fallbacks that exists on the dataset is built.

## not done

- a scheduled run that is skipped leaves no record.
- `jobSucceeded` for builds started outside a schedule depends on the build committing a transaction.
- event cycles between schedules are not detected.
