# upgrade-assistant

`/workspace/upgrade-assistant` is the Upgrade Assistant (`upgrade-assistant-app`, shell `server/shells/upgrade-assistant.html`, entry bundle `145f1dcc65a0f2f79cd5d2ff72ea94a57f6c3ca516e94afe50e98e426c5467dc.js`). It tracks platform deprecations, breaking changes, security remediations, and resource migrations ("interventions") across Compass resources and dataset branches.

## routes

The client router (`gc` in module `396003`) defines six views under `/workspace/upgrade-assistant`:

- `/workspace/upgrade-assistant/` (`INTERVENTIONS`): assignee dashboard with Active, Past due, and Archived tabs, search and upgrade-type filters, and per-intervention progress bars.
- `/workspace/upgrade-assistant/details/:interventionRid/overview` (`INTERVENTION_DETAILS`, tab `overview`): intervention overview with Impact, Required actions, Impacted resources, Context markdown sections, progress summary card, and Maintenance Operators modal (`GetInterventionKeyUsers`).
- `/workspace/upgrade-assistant/details/:interventionRid/resources` (`INTERVENTION_DETAILS`, tab `resources`): impacted resources table with filter controls (Pending, Completed, Not ignored, Ignored, Trashed, Assignee filter), resource context and history timeline drawer (`GetInterventionResourceTimeline`), ignore/unignore (`SetResourceIgnored`), status updates (`SetResourceStatus`), and assignee reassignment (`ReassignResourceAssignees`).
- `/workspace/upgrade-assistant/operator` (`OPERATOR_VIEW`): maintenance operator view across organizations (`GET /interventions/api/operators/organizations` and `OperatorViewInterventionsQuery`).
- `/workspace/upgrade-assistant/operator/details/:interventionRid/overview` (`OPERATOR_VIEW_INTERVENTION_ORG_SUMMARY`, tab `overview`): operator overview and organization-wide aggregate progress.
- `/workspace/upgrade-assistant/operator/details/:interventionRid/resources` (`OPERATOR_VIEW_INTERVENTION_ORG_SUMMARY`, tab `resources`): hierarchical organization -> resource type -> Compass project drill-down (`POST /interventions/api/operators/interventions/:rid/organizations-summary/v3/...`) and CSV export (`POST /interventions/api/operators/interventions/:rid/export`).

## backend services

- `server/services/interventions.ts` (`/interventions/api`): Conjure endpoints for `OperatorsService`, `ResourcesService`, `TypedCompassResourcesService`, `UpgradeService`, and `UserVisitRecordingService`, plus exported GraphQL resolvers (`interventionResolvers`).
- `server/services/graphql-gateway.ts` (`/graphql-gateway/api`): wires `interventionResolvers` and `resolveInterventionChild` for `interventions`, `intervention`, `interventionKeyUsers`, `interventionResource`, `ignoreOrUnignoreInterventionResources`, `setStatusForInterventionResources`, and `reassignInterventionResources`.

## persistence and upgrades

- `server/services/interventions.ts` hydrates intervention definitions, user visit state, resource status changes, ignore/unignore events, and reassignment timeline entries from the `kv` namespace `interventions/state`, and writes each mutation back so the Upgrade Assistant dashboard survives server restarts.
- `UpgradeService` routes under `/interventions/api/upgrade/...` create or reuse real Stemma pull requests in `stemma_pull_requests`. Upgrade submissions create an `upgrade-assistant/<intervention-key>` branch in the target repository, commit an upgrade note, and return the Stemma pull request RID for follow-up status lookups.
