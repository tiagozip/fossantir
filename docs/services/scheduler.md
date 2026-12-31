# scheduler

`server/services/scheduler.ts` serves `/scheduler/api` for the build schedules page at `/workspace/scheduler`. The REST and GraphQL contracts are in `docs/data/scheduler.md`. This note covers what changed state and where that state lives.

## operation coverage

`server/test/scheduler-operations.test.ts` verifies SchedulerService operations at `/scheduler/api`, including bulk `get-schedules`, both search variants, the on-behalf update and the result lookup. Bulk `get-schedules` selects existing schedules by RID and omits unknown RIDs. It creates a schedule and checks the saved ownership, metadata, expiration and version history directly in Postgres. It verifies that schedule searches and lookups select the right schedules, that validation and previews depend on the supplied inputs, and that permission checks distinguish the owner or admin from another user.

The on-behalf update preserves the owner in the new version. The contract test verifies the updated trigger in persisted state and rejects a replay with the stale version RID. The run-on-behalf `On-Behalf-Of` header attributes the run to that user when the caller is authorized. Run-on-behalf, rerun and run-with-overrides use build2. The contract test checks that the override changes the actual build target in Postgres and that the saved runs are retrievable by run RID, by result RID and through bulk history. All 38 paths have successful tracer entries showing memory, Postgres or input-derived compute.

## persistence

The demo schedule is still a constant in `server/services/scheduler.ts`. Changes to it are saved in the `kv` table under namespace `scheduler`, key `schedule-state`, as:

- `deleted`: rids removed from the demo list. Boot removes them again, so a deleted schedule stays gone.
- `enabled`: a map from rid to `{ enabled, enabledAttribution }`. Boot applies the saved value, so pause and resume survive a restart.
- `saved`: schedules created or edited through `create-schedules`, `update-schedules` and `update-schedule-metadatas`, keyed by rid. Boot loads them after the demo schedules, and delete clears the entry.
- `versions`: the previous body of a schedule, keyed by version rid, written each time `update-schedules` replaces a version. `get-schedule-versions` and `/versions/{rid}` read the current schedule or this map.

Enable, pause and delete each write the state before they return. The menu items map to `POST /scheduler/api/scheduler/enable-schedules`, `disable-schedules` and `delete-schedules`. Delete asks `window.confirm` first.

Run records live under namespace `scheduler`, key `runs`, as `{ rid, scheduleRid, scheduleVersionRid, time, buildRid, status, message }`. One record merges the REST fields and the GraphQL fields. The schedule card reads the latest ten through `recentRuns`, and `GET /scheduler/api/scheduler/runs/{rid}` returns the full list newest first.

Verified in headless Chromium: resume, restart, pause, restart, delete, restart. The schedule stayed in each saved state and the deleted schedule returned 404 after the last restart.

## writes

- `create-schedules` takes an array of schedule bodies and returns a map from the new rid to `{ rid, versionRid }`. A bad cron, unknown time zone or empty job spec list returns 400 with a Conjure error.
- `update-schedules` takes a map from rid to a body that carries `expectedVersionRidToReplace`. A mismatch returns 409 `Scheduler:ScheduleVersionIdHasChanged`. Success snapshots the old version and issues a new `versionRid`.
- `update-schedule-metadatas` changes name and description without a new version.
- `update-schedule-expiration` updates `expired` and `expirationAttribution` on the requested schedule rids and persists them to `saved`.
- `acquireOwnership` updates `attribution` (owner userId and time) on the requested schedule rids and persists them to `saved`.
- `schedules/{rid}/run-with-overrides`, `rerun` and `run-on-behalf` run the schedule's build targets with any supplied `runBuild` / `branch` / `forceBuild` overrides and record a run record.
- `resolve-schedule-preview` and `resolve-schedule/{rid}` return `{ affectedDatasetRids, inputDatasetRids }` for a run-build action. The Monocle schedule panel calls them on every edit.
- `validate-cron-expression` and `get-next-run-times` use `server/lib/cron.ts`, a small parser for 5-field unix and 6 or 7-field Quartz expressions with time zones; `server/services/data-health.ts` also uses `server/lib/cron.ts` to answer `GET /data-health/api/cron/validate` and `POST /data-health/api/cron/getNextRunTimes`.

The Monocle trigger editor chunk `cf734f2b7108b5ae0e675cf9e76501c020e853b54ec91e2739e25ae0917a5d60` is not in the corpus, so the panel shows "Error loading trigger editor" and the Save button never appears. Create and edit are covered by tests against the same payloads the client sends, but cannot be driven through the UI.

## lookups

The Monocle dataset pages ask which schedules touch a dataset. `get-schedules-by-run-build-dataset(2)`, `get-bulk-schedules-by-run-build-dataset`, `get-schedules-by-affected-dataset(2|3)`, `get-schedules-by-input-dataset(2)`, `get-schedules-by-event`, `get-schedules-by-user`, `recent-runs-bulk`, `get-schedule-states`, `schedules/{rid}/state` and `schedules/{rid}/next` are all answered from the schedule list. `GET runs/{rid}` pages with `pageSize` and `pageToken`, where the token is an offset. On the schedule metrics page (`/workspace/scheduler/metrics/{rid}`), `GET /multipass/api/groups/{userId}` resolves user principals as a fallback when people-components queries `getUserById` and `getGroupById` in parallel. On the Monocle schedule page (`/workspace/monocle/schedule/{rid}`), `POST /provenance/api/provenance/batch/dependencies` returns `{ resourceId, dependencies }` entries per transaction/resource rid, `POST /phonograph2/api/registry/bulk/datasets` and `POST /phonograph2/api/reindexJob/bulk/tables` return table rids and reindex job status (`mostRecentlyStartedReindexJob`, `mostRecentSuccessfulReindexJob`), and `POST /issues/api/search/issues/v2/search` returns issue search hits and open-issue count aggregations.

## triggers

`tickSchedules` runs every 15 seconds. It fires an enabled schedule whose time trigger, or an `or` of time triggers, came due since the last tick. A transaction commit through `onTransactionCommit` fires schedules with a matching `transactionCommitted` event trigger, and a finished run fires `scheduledRunSucceeded` and `scheduledRunFailed` triggers. A schedule never overlaps itself. `and` triggers fire by tracking the state of each sub-trigger in `schedule-state.satisfiedTriggers`. A sub-trigger becomes satisfied when its event happens or its time elapses, and the schedule fires when all children are satisfied. Firing a schedule clears its satisfied state.

## run now

`POST /scheduler/api/scheduler/schedules/{rid}/run` starts one build per build dataset in the action through `startRun` in `server/services/build2.ts`, so a dataset with a pipeline runs it. The run records the build status, and a failed build records `FAILED` with the message. The run record points at the first build. A schedule with no targets returns 400 `Default:InvalidArgument`.

Build2 persists its builds, so the run record and the build behind it both survive a restart. `scheduleRunForBuild` links recorded run records back to `BuildReport.scheduleRun` in `server/services/job-tracker.ts`; verified in headless Chromium on `/workspace/job-tracker` and `/workspace/job-tracker/builds/<buildRid>` for both seeded (`products-seed`) and runtime-triggered (`demo-orders`) schedule builds.

## monitored items

The schedules page loads `GET /monocle/api/settings/monitored-items`, which `server/services/monocle.ts` serves. The list is saved in the `kv` table under namespace `monocle`, key `monitored-items`.

- `GET` returns `{ items }`.
- `POST` takes `{ items }`. An item is skipped when its build rid or check rid is already stored. Each stored item gets an `id` inside its `build` or `check` payload.
- `DELETE` takes `{ ids }`, or `{ removeAllStoredItems: true }` to clear the list.

Items keep the client's shape, `{ type: "build", build: { itemType, buildRid, groupIdentifier } }` or `{ type: "check", check: { itemType, checkRid, repoRid } }`. Added, read back after a restart, then removed: verified in headless Chromium against the same endpoints the client uses.
