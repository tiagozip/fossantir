# data health service

`server/services/data-health.ts` implements `/data-health/api`. the GraphQL gateway delegates health-check detail and subscription mutations to the same state.

## verified in the client

the original branch verified all three tabs at port 5220. the port was checked at `http://localhost:5460/workspace/data-health`; monitoring views and health checks render, and selecting Passed shows 16 checks across eight demo datasets. the default Failed filter correctly returns an empty table for this seed.

check details render the dataset, check description, report timestamp and history plot. watch, pause and resume update local state. watched-only with Passed selected renders the subscribed check; selecting Passed and Failed together exposes a client filtering bug recorded in the todo list. the check-group tab has an empty list and the client's sunset notice. monitoring views has its empty welcome screen. the dataset picker opens without the previous `namedCollections.length` crash.

## endpoints

| method | path | response |
| --- | --- | --- |
| GET | `/checks/v2/available` | check info array with category, event type, supported target types, dataset and column arity, validation metadata |
| GET | `/checks/v2/hasManageAllChecksPermission` | boolean |
| GET | `/checks/v2/{datasetRid}/hasManageCheckPermission` | boolean |
| PUT | `/checks/v2/batch/filterByManageCheck` | filtered dataset rids |
| GET | `/checks/v2/{datasetRid}/{branchId}` | check configuration array |
| GET | `/checks/v2/{checkRid}` | one check or a Conjure 404 |
| POST | `/checks/v2/bulk/get` | map keyed by check rid |
| GET | `/checks/v2/by-agent/{rid}`, `/checks/v2/by-table/{rid}` | empty check arrays for Monocle side panels |
| POST | `/checks/v2/reindex/{checkRid}` | reruns one known check and returns JSON null |
| POST | `/overview/v3/filter`, `/overview/v3/filter/sorted` | `{ reports, pageToken }` |
| POST | `/overview/v3/rids` | latest reports keyed by check rid |
| POST | `/checks/reports/v2/latest` | report arrays keyed by check rid |
| POST | `/checks/state/pause` | booleans keyed by check rid |
| GET, POST | `/checks/state/pause/all` | read or set global pause |
| POST | `/checks/state/unpause/all` | clear global pause |
| POST | `/checks/state/pause/{checkRid}`, `/checks/state/unpause/{checkRid}` | change one check's pause state |
| POST | `/checks/state/snooze-details` | empty map because no snoozes are stored |
| POST | `/notifications/subscribed/permission` | subscription severity keyed by check rid, or `none` |
| POST | `/notifications/subscribed/checkgroup/permission` | subscribed check group rids |
| POST | `/notifications/subscribed/all` | `{ checks: { [checkRid]: severity }, pageToken }` |
| POST | `/notifications/subscribed/users`, `/notifications/subscribed/users/v2`, `/notifications/subscribed/checkgroup/users` | subscribed users and groups per check or check group |
| POST | `/notifications/subscribe/...`, `/notifications/unsubscribe/...` | subscribe or unsubscribe self, users or groups for checks and check groups |
| GET | `/notifications/manage/permission` | boolean |
| GET | `/checkgroups/all` | check groups with `checks` (member check objects), `checkCount`, `checkGroupIntent`, `notifyOnFailureOnly` and `notificationSchedule` |
| POST | `/checkgroups`, `/checkgroups/bulk/get`, `/checkgroups/{rid}` | create, read or update check groups |
| POST | `/checkgroups/permission` | `{ checkGroupRidsToPermission: { [rid]: "MANAGE" } }` |
| GET | `/checkgroups/{rid}/permission/users` | `{ usersPermission }` |
| POST | `/checkgroups/{rid}/permission/set` | updates per-group user and group permissions |
| DELETE | `/checkgroups/{rid}` | removes a group |
| POST | `/checkgroups/{rid}/add`, `/checkgroups/{rid}/remove` | body `{ checkRids }` |
| GET | `/checkgroups/{rid}/checks` | member check objects |
| GET | `/cron/validate` | `{ type: "success", success: { nextRunTimes } }` or `{ type: "failure", failure }` |
| POST | `/cron/getNextRunTimes` | `{ type: "success", success: { nextRunTimes } }` |
| POST | `/monitoring/v2/check-groups/{rid}/upgrade` | upgrades a check group into a Compass monitoring view and returns `{ monitoringViewRid, description }` |
| GET | `/checks/reports/v2/{checkReportRid}` | one report or a 404 |
| POST | `/checks/reports/v2/latest?limit=N` | up to N reports per check, newest first |
| POST | `/checks/reports/v2/events` | body `{ eventIds, checkRids? }`, returns `{ reports, checkReportByEventId }` for the newest report matching each event |
| POST | `/checks/issues` | issue rid keyed by check rid, only for checks with an open incident |
| POST | `/checks/state/batch/incidents` | incident keyed by check rid, `{ checkRid, issueRid, createdAt }` |
| POST | `/evaluate` | body `{ checkRids? }`, runs checks now and returns their new statuses |
| GET | `/monitors`, `/summary` | existing fossantir diagnostic responses |

filters support dataset and participant IDs, check names, statuses and branches. pagination follows filtering. status, validation severity and report-time sorts follow the client's requested order (`CRITICAL` failed checks rank ahead of `MODERATE` failed checks, and non-failed checks rank last).

## response contracts

check configurations include `participants` with `datasetRid`, `branchId` and `columnNames`, plus `subjects`, `groups` and `validations` arrays. the client calls array methods on these fields without guards. built-in checks carry default `transactionCommitted` or `codeCheckMonitorConfiguration` validations with `MODERATE` severity, custom checks preserve their configured validations, and monitor rule checks carry `bounds` validations whose severity is `CRITICAL` when the rule sets a `HIGH` or `CRITICAL` threshold and `MODERATE` otherwise.

reports contain `check`, `checkReportRid`, `creationTime`, `eventTime` and `result`. result has an uppercase status, a value, a message and a `validations` array of `{ status, message, validation }` entries so the client can derive failed validation severities. the report-history endpoint returns an array for each check, while the overview-by-rids endpoint returns one report per check.

Bulk create persists every input check and returns its rid; bulk get returns only requested known checks. The schedule route filters those persisted checks by `schedule.scheduleRid`. `server/test/data-health-operations.test.ts` verifies this write/read/filter cycle, and `server/test/check-state.test.ts` verifies persisted snooze and unsnooze history with time filtering.

GraphQL `healthCheck(rid)` returns `configuration.subjectsV2`, `configuration.checkGroups`, `configuration.validations`, string `notes`, check info, reports (with `result.highestFailedSeverity` and `result.lastFailedSeverity`), permissions and subscription state. `updateHealthCheckPausedStatus`, `subscribeToHealthCheck` and `unsubscribeToHealthCheck` share the Conjure state. `me.groupsIncludingTransitive` is an array, which prevents the monitoring-view landing page from crashing.

## evaluation

every check gets a real evaluation, and each one appends a report to `state.history` keyed by check rid. the history keeps the last 50 reports per check. a check has no history until it runs, and until then its report reads `NOT_COMPUTABLE` (monitor checks) or the built-in outcome (Expectations and Freshness).

checks run at four points:

- at boot, for every check.
- after a transaction commits on a dataset. the writers that create committed transactions call `notifyTransactionCommit(datasetRid)` from `server/lib/store.ts`: ingest, connectors, file conversion, the fossantir data writer, foundryml, marketplace installs (`cloneDataset`), virtual sources (`upsertVirtualTableDataset`), and seed data (`ensureDataset` / `seedExtra`). a 300 ms debounce per dataset batches the commits, and incoming `/data-health/api` requests flush any pending commit evaluations before reading state.
- when a monitor rule is saved or updated (`PUT /monitoring/v2/monitoring-view/{rid}/rules` or `POST /monitoring/v2/monitoring-view/{viewRid}/rules/{ruleRid}`), or when a custom check is created or updated (`POST /checks/v2`, `POST /checks/v2/{rid}`).
- on demand through `POST /evaluate`.

the built-in checks keep their old meaning. Expectations passes when the branch has a schema. Freshness passes when the branch has a committed transaction.

a monitor rule with a `singleTargetScope`, `projectScope` or `folderScope` (including `and`/`or` combinations and `exclude` scopes) resolves all matching datasets recursively through Compass and produces one check per rule and dataset, with rid `ri.data-health.main.check.{checkName}.{ruleUuid}.{datasetRid}`. three templates are supported (`rowCount`, `nullPercentage`, and `schemaChange`):

- `rowCount` counts rows on the check's branch with a fresh aggregate over the dataset (`rowCountOf(datasetRid, branchId)`) and compares the count with the rule's threshold and comparator (`LESS_THAN`, `LESS_THAN_OR_EQUAL`, `GREATER_THAN`, `GREATER_THAN_OR_EQUAL`, `EQUAL`, `NOT_EQUAL`).
- `nullPercentage` computes the maximum null fraction across columns on the check's branch (`nullPercentagesOf(datasetRid, branchId)`) and compares it with the rule's threshold and comparator.
- `schemaChange` compares the dataset branch's current schema with the baseline schema captured when the rule was created (`schemaChangeOutcome`), failing when columns are added, removed or retyped.
- when a branch has no committed transaction, the report is `NOT_COMPUTABLE`.
- an engine error is `ERROR` with the error message.

the rule condition follows the monitor template semantics: a rule flags a dataset when the condition holds. the `rowCount` and `nullPercentage` wizard templates use `double` configurable thresholds (`HIGH: 1` with `LESS_THAN` and `HIGH: 0.5` with `GREATER_THAN`), while `schemaChange` uses `notConfigurable`.

pause, subscription, snooze, deleted checks, edited checks, created checks, monitoring views, monitor rules, check groups, history and incidents are stored in the `kv` table (namespace `data-health`, key `state`) and loaded at boot. evaluating a subscribed check, check group or monitoring view pushes matching `data-health:*` user notifications into `/notifications/api` and the GraphQL `notifications` query. `POST /checks/reports/v2/events` matches evaluations by `eventId` (and optional `checkRids`) and returns `{ reports, checkReportByEventId }`.

## incidents

a check with `issueConfiguration.shouldCreateIssue` opens one issue in the issues service when an evaluation fails, with severity `HIGH` and the check's linked dataset. the check then maps to that issue through `/checks/issues`, and the batch incidents endpoint returns the same link. when `shouldAutoResolveIssue` is set and a later evaluation passes, the issue moves to `RESOLVED` and the incident clears. both the issues service and data-health state use the kv store, so issues and their incident links survive a restart.

the client shows the link as a `Creates issue (N)` badge on the check row. the edit dialog that sets `shouldCreateIssue` is only available on custom checks. the client blocks Save for monitor checks when two checks on the same dataset share a name, so monitor checks cannot be edited there.

## check groups

check group writes are stored in the kv state. in the shipped client bundle (`1c39d1fc...js`), `CheckGroupsService.createCheckGroup` (`POST /checkgroups`) is defined on the Conjure bridge (`model.dataSource.dataHealth.checkGroupsService.createCheckGroup`) while the Check groups tab (`te5`) only renders the "New monitoring view" button. `server/shells/data-health.html` loads `/patches/data-health-check-groups.js`, which injects a "New check group" button on the Check groups tab header, empty state and Health checks toolbar, opens a Blueprint dialog to enter the group name, description, member checks and notification preference, invokes `checkGroupsService.createCheckGroup` and refreshes the live React overview model (`model.refreshGroups()`).

opening a group loads `/workspace/data-health/check-group-dashboard-app/{rid}/overview`, `/manage-checks` and `/settings`. the dashboard uses `/checkgroups/bulk/get`, `/checkgroups/permission`, `/checkgroups/{rid}/permission/users`, `/checkgroups/{rid}/permission/set`, `/checks/v2/batch/filterByManageCheck`, `/cron/validate`, `/cron/getNextRunTimes`, `/monitoring/v2/check-groups/{rid}/upgrade` and `/issues/api/search/issues/v2/batch`, and syncs each check's `groups` array with `state.groups`.

## writes

- `POST /checks/v2` creates a check and returns its rid as a JSON string. the request is flat: `checkName`, `participants`, `subjects`, `validations`, `schedule`, `checkIntent`, `issueConfiguration`, `autoResolutionConfiguration`. `POST /checks/v2/{rid}` merges `validations`, `schedule`, `notes`, `checkIntent`, `issueConfiguration` and `autoResolutionConfiguration`; editing a derived check stores an override under the same rid. `DELETE /checks/v2/{rid}` hides derived checks and removes created ones.
- `/checks/v2/available` now sets `valueType: null`, `triggerTypes: ["EVENT"]` and `isCheckCreationAllowed: true`. `valueType: null` is what removes the client's "Check must include a validation" error.
- `POST /checks/state/snooze` takes `{ checksToSnooze, snoozeUntil, reason, unsnoozeOnCheckPass }`, `POST /checks/state/unsnooze` takes rids, and `POST /checks/state/snooze-details` returns `{ reason, snoozedUntil, unsnoozeOnCheckPass, snoozeAttribution }` per rid. GraphQL `snoozeHealthChecks`, `unsnoozeHealthChecks` and `deleteHealthCheck` use the same state. expired snoozes are dropped on read.
- `POST /notifications/subscribe/{rid}?severity=` and `POST /notifications/unsubscribe/{rid}` write subscriptions, and the `/users/v2` and `/checkgroup/...` routes manage user and group subscriptions. `POST /notifications/subscribed/all` returns `{ checks: { [rid]: severity }, pageToken }`; the client calls `keys` on `checks`, so it must be an object. non-boot check evaluations and snoozes emit `data-health:check-*`, `data-health:check-status-changed`, `data-health:check-group-*` and `data-health:monitor-status-changed` notifications into the notifications service.
- `POST /monitoring/v2/views` creates a monitoring view as a Compass resource of type `monitoring-view` (GraphQL type `MONITORING_VIEW`, openUrl `/workspace/data-health/monitoring-view/{rid}/manage-monitors`) and returns `{ monitoringViewRid, description }`. `GET /monitoring/views/{rid}` returns `{ monitoringView: { checkGroupRids, ... } }` and `GET /monitoring/v2/monitoring-view/{rid}/rules` returns the view's rules.
- compass now grants `data-health:manage-monitoring-view` on folders and projects, which enables Create in the dialog.
- `POST /scheduler/api/scheduler/get-schedules-by-run-build-dataset` returns the schedules that build the dataset on the branch and `get-schedules-by-affected-dataset` returns an array, so `getScheduleChecks` no longer throws. `GET /checks/v2/by-schedule/{rid}` returns checks whose `schedule.scheduleRid` matches.
- reports carry `eventId`, the latest job rid for the dataset. `POST /build2/api/jobspecs/get-historical-jobspecs` returns a spec whose output is the dataset, so the Expectations section resolves to "No Expectation checks detected" instead of loading forever.

## known client behavior

with watched-only on, the client keeps a check only if the selected statuses minus the check's own status is empty. selecting two or more statuses therefore hides every watched check. selecting one status shows it. this is in the client bundle, not the server.

## verification

`bun test server/test/data-health.test.ts server/test/batch-23.smoke.test.ts` covers filtering, pagination, report history, shared pause and subscription state, check metadata, monitor rule row count evaluation with pass and fail history, report lookup by rid, the commit hook, check group CRUD and issue creation for a failing check.

browser checks on port 5308 with a fresh database. the Failed filter shows a `flights below 1e9 rows` row count check in red, and its detail page shows the rule name, the message `row count 3 is less than 1000000000` and a history plot. a freshly ingested dataset gets its built-in reports at commit time. a failing custom freshness check on a dataset with no commits shows the `Creates issue (1)` badge. the check groups tab renders groups after they are created through the API. headless Playwright screenshots are saved at `/tmp/data-health-checks.png` and `/tmp/data-health-detail.png`. the watched-only result is `/tmp/data-health-watched.png`.

## port verification

ported the missing service handlers, shared GraphQL state and tests from `swarm/data-health`. main already contained Compass `namedCollections`, so it was not duplicated. `docs/todo.md` had no individual data-health port line to remove; the branch's remaining gaps are recorded there.

`bun test server/test` passes all 306 tests with 1728 assertions. `npx biome lint` passes on the three changed TypeScript files. headless Playwright used `chromium.launch()` on port 5460 with external requests blocked and server-side missing-asset fetching disabled. the startup `groupsIncludingTransitive.map` crash is gone. the missing `bde49139...js` asset still produces the same 404 seen before the port, with no new console errors on the monitoring-view and health-check list. the rendered table screenshot is `/tmp/port-data-health-passed.png`.

## re-port verification on port 5515

re-applied `todo/port-data-health` onto current main. the data-health service and test were absent from main; the gateway now has the four health-check resolvers and `groupsIncludingTransitive` without replacing its newer resolvers. there was no re-port item in `docs/todo.md` to delete. retained the source branch's unresolved service gaps and removed its missing-chunk entry because the authorized on-demand loader fetched that asset during startup.

headless Playwright with `chromium.launch()` reproduced `groupsIncludingTransitive.map is not a function` before the port at `1c39d1fc...js:341:438281`. that client code maps group IDs into a set. after the port, monitoring views and the 16-check Passed list render without console errors. Freshness detail renders its dataset, timestamp and history plot. its existing scheduler error remains in the todo list. screenshots are `/tmp/re-port-data-health-passed.png` and `/tmp/re-port-data-health-detail.png`.

all 336 tests in `bun test server/test` pass with 1892 assertions. `npx biome lint` passes on the three changed TypeScript files. Bun 1.3.11 could not read lockfile version 2, so npm installed the six exact locked dependency versions without changing the manifest or lockfile.

## monitor rules

monitor rules persist in the `data-health` kv state under `rules`, so they survive a server restart. the rule wizard calls these endpoints under `/data-health/api`:

| method | path | response |
| --- | --- | --- |
| GET | `/monitoring/v2/target-types/{targetType}/templates` | `{ availableTemplates }`, `rowCount`, `nullPercentage` and `schemaChange` templates for `DATASET` |
| POST | `/monitoring/v2/templates/latest` | `{ monitorTemplates }` keyed by template rid |
| GET | `/monitoring/v2/target-types/{targetType}/scopes` | `{ availableScopes }`, scope types for `DATASET`: `SINGLE_TARGET_SCOPE`, `PROJECT_SCOPE` and `FOLDER_SCOPE` |
| GET | `/monitoring/v2/target-types/{targetType}/exclude-scopes` | `{ availableScopes }` for `DATASET` |
| PUT | `/monitoring/v2/monitoring-view/{viewRid}/rules` | body `{ requests }`, creates one rule per request and returns `{ monitorRules }`; 404 for an unknown view |
| GET, POST | `/monitoring/v2/monitoring-view/{viewRid}/rules` | `{ monitorRules }` filtered to the view (and optional `monitorRuleRids`) |
| POST | `/monitoring/v2/monitoring-view/{viewRid}/rules/{ruleRid}` | updates a rule and re-evaluates its checks |
| POST | `/monitoring/v2/monitoring/rules/batch` | `{ monitorRules }` keyed by rule rid |
| DELETE | `/monitoring/v2/monitoring-view/{viewRid}/rules` | body `{ monitorRuleRids }`, removes those rules |

a stored rule keeps the request fields plus `rid`, `monitoringViewRid`, `name` (the request `monitorName`), `createdBy` and `createdAt`. the list endpoint returns the rule as stored, so the view shows a row for it.

the saved rule produces a check that is evaluated on save, after commits and on demand (see evaluation above).

the rule wizard completes end to end: scope (one dataset), configure monitors (Row count template), select view, save. the GraphQL `monitoringView(monitoringViewRid)` root returns the view, and its `rule(rid)` child returns `latestTemplate` from `monitorRuleView`. the client shows a Superseded tag when `latestTemplate.version` differs from the rule's `templateVersion`, so a null template would show it. verified in headless chromium: the saved rule shows in the view with no tag and survives a server restart.
