# checks, code check results and monitoring views

All of these Conjure services are answered by `server/services/data-health.ts` under `/data-health/api`, on the same postgres-backed kv state (`data-health/state`) the checks, check groups and monitor rules already use. tests: `server/test/checks-service.test.ts`, `server/test/monitoring-service.test.ts`.

## ChecksService (`/checks/v2`)

- `hasManageCheckPermission`, `hasManageAllChecksPermission`, `batch/filterByManageCheck` ask authz (`compass:edit`) on the dataset resource, so unknown datasets answer false and are filtered out.
- `available` sets `isCheckCreationAllowed` from the same permission over the known datasets.
- `by-agent/{agentRid}` and `by-table/{tableRid}?branchId=` filter the live check list by subject or participant rid and branch.
- `by-dataset/bulk`, `by-schedule/bulk` group check rids per dataset or schedule rid.
- `reindex/{checkRid}` evaluates the check again and appends to its history.
- `/overview/v3/rids` returns the latest report per requested check rid.

## CodeChecksResultService (`/code-checks/results`)

The extractor explicitly binds this service to `dataHealthApi`. The r17 traced router regression reads two independently published runs individually and together, preserving the replaced first run and the independent second run. Publish traces PostgreSQL writes; run and summary reads trace shared `data-health` memory. All four assigned operations are live and verified.

`publishResults` stores a run (`runRid`, `status`, `definitions`, `results`, `inputs`, `outputs`, `retentionedResult`) keyed by registration and job rid. `getResultsForRun`, `batch/runs` (`resultsByRun`), `batch/jobs` (`latestRunResultsByJob`) and `batch/jobs/summaries` (`latestRunSummariesByJob`: total, passed, failed, status) read it back. The status is inferred from the results when the body does not carry one. Publishing the same run RID again for the same job replaces the old result (the latest job result moves to the end), instead of counting it twice; reusing a run RID for another job or registration returns 409. The summary shape is inferred; the client only uses the jobs and runs reads. `server/test/code-check-results.test.ts` exercises the router and verifies that rejecting a cross-job publish preserves both the original run and the two jobs’ summary counts.

## MonitoringService (`/monitoring`) and MonitoringServiceV2 (`/monitoring/v2`)

- v1 view create, `views/bulk`, and `check-groups/associate|dissociate` write monitoring views and the check group's `monitoringViewRid`.
- `views/{rid}/aggregate|overview` and `check-groups/{rid}/aggregate|overview` evaluate the reports of the view's checks (direct checks, associated check groups and monitor rule checks) and count them by status; aggregate takes `statuses` and `checkNames` filters.
- v2 `views/{rid}` updates name, description and checks (and the Compass resource), `severities/{severity}/actions/add|remove` keep default actions on the view, `apollo-event-receivers` lists the receivers of those actions.
- enrollment level views are views listed in `state.enrollmentViews`. Creation, RID-filtered lookup, update and deletion share the view and Compass stores. An explicit empty RID list returns no views; omitting the list returns all enrollment views.
- severity subscription removal updates persisted view subscriptions and suppresses subsequent monitor notifications. Unknown views return 404. `server/test/monitoring-v2.test.ts` exercises these flows, action receiver changes, rule edits, target queries and batch rule deletion.
- `monitoring/rules` DELETE, `target/rules/v2` and `targets/rules/v2` and `monitoring-view/{rid}/rules/targets` find rules by the datasets their scope resolves to.
- `server/test/monitoring-v2.test.ts` now exercises the real router, including deletion returning 404 on readback and batch rule deletion preserving an unrelated rule. Traced tests cover all ten enrollment/action/target-query operations with postgres writes or shared data-health memory reads. The operation inventory's unresolved/unhandled labels are stale for these routes; no duplicate service is needed.
- `can-manage` answers from authz on the view resource.
- target type templates, scopes and exclude scopes read the kv keys `monitor-templates`, `monitor-scopes` and `monitor-exclude-scopes` and fall back to the built-in set.
