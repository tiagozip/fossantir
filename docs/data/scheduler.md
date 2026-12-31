# scheduler

scheduler uses `/scheduler/api` and GraphQL at `/graphql-gateway/api/bulk`. the browser route is `/workspace/scheduler`.

## browser coverage

reapplied `todo/re-port-scheduler` onto current main on 2026-11-13. the scheduler handler, query definitions and tests were missing. the gateway additions preserve main's newer resolvers and query lookup precedence without duplicate declarations.

headless Playwright with `chromium.launch()` on port 5625 reproduced the empty list before the port. after the port, the list and overview display `Orders daily refresh`, the orders dataset, its UTC trigger and paused state. run history displays its empty state, versions displays version v1 and advanced options, and health displays empty checks and rules. all views produced no console or page errors. the server ran with the chunk fetch enabled; no bundle edits were made.

## GraphQL contracts

`server/data/scheduler-queries.json` contains the client's queries and dependent fragments, extracted from `d4d5da66bb9ca4d1e22a6e4fbba485d888b7d558d0522926ca103a126e15d75c.js`. the gateway resolves these by hash before name. the global query-index generator was run, but this change retains only scheduler queries to avoid changing unrelated query resolution.

- `GetSchedulesQuery` returns `schedules { values, nextPageToken, totalNumberOfResultsV2 }`. each schedule has `latestVersion`, `creatorAttribution`, `enabledAttribution`, `enabled`, `recentRuns` and a stable `_id`.
- `SearchSummaryHeaderQuery` resolves the existing principal and resource metadata fields for the selected filters.
- `ScheduleHealthChecksQuery` resolves `schedule.healthChecks` to the data health checks whose `schedule.scheduleRid` is the schedule, with up to ten reports each. `ScheduleMonitorRulesQuery` resolves `schedule.monitorRules` to the monitor rules whose checks run on one of the schedule's target datasets (and on `branchName` when given), with `targetHistoryReports` taken from the check history (`FAILED` or `ERROR` maps to `MonitorStatusV2_Firing` with the rule's first threshold severity). `POST /data-health/api/checks/v2/by-schedule/bulk` returns the check rids per schedule.
- schedule search supports `userIds`, `affectedProjects`, `buildDatasets`, `affectedDatasets`, AND/OR combination, name or rid, pause state, token mode, sorting and offset pagination. dataset filters include the branch name. token modes are `USER_TOKEN` and `SCOPED_TOKEN`.

`latestVersion.action` is a `RunBuildScheduleAction`, with `SingleJobSpecSelection` entries that contain `resourceV2.resource`. `latestVersion.trigger` is a `TimeTrigger` with `time { cronExpression, timeZone }`. attribution fields contain both a time and a user.

## REST contracts

| method | suffix under `/scheduler/api/scheduler` | response |
| --- | --- | --- |
| POST | `/get-schedules` | map from rid to schedule; accepts a rid array or `{ scheduleRids }` |
| GET | `/schedules/{rid}` | schedule or 404 |
| POST | `/get-schedules-by-project` | legacy `{ data, nextPageToken }` page |
| GET | `/runs/{rid}` | `{ runs, nextPageToken }` with run records newest first, paged by `pageSize` and `pageToken`, or 404 for an unknown schedule |
| POST | `/get-schedule-runs-by-result` | map from build rid to `{ scheduleRid, scheduleVersionRid }`; accepts a build rid array and omits builds without a schedule |
| POST | `/get-schedule-versions` | map from version rid to version |
| GET | `/versions/{rid}` | version or 404 |
| GET | `/schedules/{rid}/can-edit-schedule` | boolean |
| GET | `/schedules/{rid}/can-delete-schedule` | boolean |
| POST | `/enable-schedules` | validates all rids, changes enabled state and attribution, returns null |
| POST | `/disable-schedules` | validates all rids, changes enabled state and attribution, returns null |
| POST | `/delete-schedules` | validates all rids, removes schedules, returns null |
| POST | `/update-schedule-expiration` | updates `expired` and `expirationAttribution` on schedules, returns null |
| POST | `/acquireOwnership` | updates `attribution` on schedules, returns null |
| POST | `/schedules/{rid}/run`, `/run-with-overrides`, `/rerun`, `/run-on-behalf` | records a completed run and returns it, see `docs/services/scheduler.md` |
| POST | `/create-schedules`, `/update-schedules`, `/update-schedule-metadatas` | writes, see `docs/services/scheduler.md` |
| POST | `/resolve-schedule-preview`, GET `/resolve-schedule/{rid}` | `{ affectedDatasetRids, inputDatasetRids }` |
| POST | `/validate-cron-expression`, `/get-next-run-times` | `{ error }` and a map from rid to the next ISO time |
| POST | `/get-schedules-by-*`, `/recent-runs-bulk`, `/get-schedule-states` | dataset, event and user lookups, see `docs/services/scheduler.md` |
| GET | `/schedules/{rid}/state`, `/schedules/{rid}/next` | state and next run time |

REST schedules use `name`, `versionRid`, `enabled`, attribution objects, `projectRids`, `trigger` and `action`. the run-build action must include `branchFallbacks: []`; omitting it crashes the versions tab. REST time triggers wrap the cron fields as `{ type: "time", time: { time: { cronExpression, timeZone } } }`.

## build attribution

the build page calls `get-schedule-runs-by-result` with a build rid array. the response is keyed by build rid, and the client then loads `get-schedule-versions` and `get-schedules` from the values. a build is attributed to a schedule when a schedule run record in `runRecords` has `buildRid` equal to the build's rid. `ri.foundry.main.build.products-seed` has a seeded run record (`ri.scheduler.main.run.demo-products-seed`) linking it to `Products daily refresh` (`ri.scheduler.main.schedule-version.demo-products-v1`), an enabled demo schedule that runs daily at 06:30 UTC, and runtime schedule runs record their `buildRid` and `scheduleVersionRid` when triggered. `server/services/job-tracker.ts` also exposes `scheduleRun` on GraphQL `BuildReport` and `scheduleId` on REST job/build details from the same `scheduleRunForBuild` lookup, so the job-tracker list and build detail pages show the triggering schedule for recorded schedule runs while leaving unscheduled seed builds attributed to their user.

## remaining work

the GraphQL schedule view reads the real trigger and job spec selection, so single, upstream, connecting and historical selections and time, event, and, or and never triggers render. the run endpoint starts a build through `startRun`, so a schedule whose target dataset has a pipeline runs that pipeline. see [pipeline-executor.md](pipeline-executor.md). the trigger loop is described in `docs/services/scheduler.md`.

editing is still blocked on the client bundle corpus: clicking **Edit schedule** reaches the lazy trigger editor chunk `cf734f2b7108b5ae0e675cf9e76501c020e853b54ec91e2739e25ae0917a5d60`, which is absent from the shipped corpus, so the editor never loads and no server change can surface the save flow.

## checks

headless Playwright on port 6394 reproduced a GraphQL cache crash on the schedule details page before the fix: `Received a string value, but expected an object/array/null at ...resourceV2.resource.metadata.type`. after returning a real `ResourceType` object from the scheduler GraphQL resource metadata, `/workspace/scheduler` details render again with no page or console errors. the only failed requests left are the initial bulk GraphQL POSTs that the client aborts during navigation.

headless Playwright on port 6340 then rechecked the current scope with the scheduler admin login and confirmed `/workspace/scheduler` renders the list, overview, run history, versions and health tabs, with no page errors, no console errors and no stubbed backend calls. clicking **Edit schedule** still stops at the missing trigger editor chunk above.

`bun test server/test/scheduler.test.ts server/test/scheduler-write.test.ts` passes, covering run now, run history, monitor rules, health checks, expiration, ownership, delete, pause, resume and the write endpoints. `npx biome lint` passes for the scheduler module and tests touched here.

this port preserves main's `pickVariant` lookup and the newer gateway resolvers. Bun 1.3.x cannot read lockfile version 2; Bun 1.4.0 or newer is required (see [development.md](../guides/development.md#bun-version)), and the suite ran on Bun 1.4.5.
