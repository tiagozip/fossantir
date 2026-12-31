# linter

`linterApi` maps to `/linter/api` in `docs/reference/endpoints.json`, and the `/workspace/linter` app also routes recommendation search and stats through `foundrySearchApi` (`/foundry-search/api/linter/...`). `server/services/linter.ts` registers both `linter` (`/linter/api`) and `linterSearch` (`/foundry-search/api/linter/...`), backed by a shared persisted store in `server/lib/linter-store.ts` (`kvGet`/`kvWriter("linter", "state", ...)`). `server/services/graphql-gateway.ts` resolves Linter GraphQL queries and mutations against the same store.

## local contract evidence

bundle `ca1f754e37c5953c99d05f0b067e2728c25a76397ff4faef8aadedc70d435bc3.js` binds five Linter Conjure services (`LinterRuleService`, `LinterSearchService`, `LinterRecommendationService`, `LinterFixService`, and `LinterSweepScheduleService`). `bundles/frontend/0835801566136bdc2e49e90f5586cbd01b8470afa710363d3089642c3dbf9817.js` and `bundles/frontend/bc64943d061981e1ad22cca8dbcf8d6e6b2cabd192a426c31a6aaad21513ad3e.js` contain the GraphQL operations for resource recommendation previews and namespace sweep schedule management:

- `LinterRecommendationsQuery` requests `linterRecommendations(limit: 5, clause: {resourceRid: [$rid]})` and reads `results`, along with `linterRulesInPreset` for `PIPELINE_COST_RULES` and `BEST_PRACTICES_RULES`.
- `SweepScheduleNameQuery` requests `linterSweepSchedule(rid: $rid)` and reads `name` and `_id`.
- `SweepScheduleContainerQuery` requests `namespace(rid: $spaceRid) { metadata linterSweepSchedules permissions }`, reading `rid`, `name`, `description`, `enabled`, `namespace { rid _id }`, and `sweeps(pageSize: 5) { values { rid status startedAt finishedAt _id } }`, plus mutations `deleteLinterSweepSchedule`, `disableLinterSweepSchedule`, `enableLinterSweepSchedule`, and `triggerLinterSweepSchedule`.

`bundles/frontend/bc64943d061981e1ad22cca8dbcf8d6e6b2cabd192a426c31a6aaad21513ad3e.js` contains the linter configuration screen. it requests `namespace(rid: $spaceRid) { metadata linterSweepSchedules permissions }`, and each sweep schedule reads:

- `rid`, `name`, `description`, `enabled`, and `_id`
- `namespace { rid _id }`
- `sweeps(pageSize: 5) { values { rid status startedAt finishedAt _id } }`

that chunk also defines these mutations:

- `deleteLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid)`
- `disableLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid enabled _id }`
- `enableLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid enabled _id }`
- `triggerLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid _id }`

`server/services/graphql-gateway.ts` resolves those fields from the persisted store. `linterSweepSchedules`, schedule lookup, enable/disable/trigger/delete and create/update mutations read and write `server/lib/linter-store.ts`. `linterSweepView` returns each sweep's real `errors`, `stats.recommendationStats`, `stats.impactStats` and `ruleStatus`. `linterRecommendations(limit, clause)` (the per-resource icon query) searches the store and hides fixed, applied and dismissed recommendations.

## analysis

`server/lib/linter-analysis.ts` derives findings from real data: the scheduler's schedules (`lintableSchedules()` in `server/services/scheduler.ts`: name, description, enabled, project, token mode, branch, `forceBuild`, `numJobAttempts`, build targets, recent runs and the number of runs in the next 30 days from the cron trigger) plus dataset files and transactions from the store. rules implemented:

- `SCHEDULE_HAS_NAME`, `SCHEDULE_HAS_DESCRIPTION`, `SCHEDULE_HAS_VALID_SCOPE` (best practices).
- `USER_SCOPED_SCHEDULE` (token mode `USER_TOKEN`), `SCHEDULE_RETRIES_DISABLED` (`numJobAttempts` null or at most 1), `SCHEDULE_UNNECESSARY_FORCE_BUILD` (`forceBuild`), `SCHEDULE_ON_BRANCH` (branch is not `master`), `SCHEDULE_POTENTIALLY_UNUSED` (enabled with no build targets), `SCHEDULE_ALWAYS_FAILS` (last three runs failed). the last four only fire for enabled schedules.
- `DATASET_CAN_BUILD_LOCALLY` (committed dataset targeted by an enabled schedule, at most 64 MiB), `INCREMENTAL_APPEND_DATASET_TOO_MANY_FILES` (1000 or more files).
- `SCHEDULE_DOES_NOT_ABORT_ON_FAILURE` (the schedule's build action has `abortOnFailure` false) and `SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED` (no `exceededDurationMode` configured). both fields come from the scheduler's `Action.runBuild` through `lintableSchedules()` (`abortOnFailure`, `exceededDurationModeEnabled`, defaulting to `false`).
- `OBJECT_TYPE_POTENTIALLY_UNUSED` (ontology scope only): an object type with no links to any other object type. `ontologyObjectTypeUsage()` in `server/services/ontology-metadata.ts` returns every object type with a `linked` flag derived from `allLinkTypes()`; the analysis flags the unlinked ones. in the current demo ontology every object type is linked, so a real ontology sweep correctly finds nothing until an orphan exists.

savings estimates are seconds of batch compute: a per-build cost (60s plus one second per 250 kB of target data) times the runs expected in 30 days, scaled by how much the fix saves. object-type findings carry no savings estimate. rules in a preset that have no analysis here (e.g. `SPARK_PLAN_POTENTIALLY_UNSTABLE`, `SCHEDULE_CAN_BE_LINTED`, `PROJECT_CAN_BE_LINTED`) report `CANCELED` in the sweep's `ruleStatus`. `monitoringView` and `portfolio` resource scopes still find nothing: fossantir has no monitor-cost analysis and no portfolio data model, so there is nothing to sweep over those scopes.

## sweeps

a sweep runs when a schedule is created (if enabled), when `trigger-sweep-schedules` or `triggerLinterSweepSchedule` is called, and every 24 hours for enabled schedules (checked every minute, and once at boot). a sweep resolves the schedule's `ruleScope` (presets plus `rules` minus `excludedRules`) and its `resourceScope` (`namespaceScope` covers the folder subtree, `projectScope` the listed projects; other scope kinds produce no findings), then reconciles recommendations by a stable hash of schedule, rule, resource and branch:

- a new finding creates an `OPEN` recommendation (`createdCount`).
- a finding that is still present refreshes text and impact and reopens `FIXED` or `FIX_PROPOSAL_APPLIED` recommendations (`updatedCount`).
- a recommendation that is no longer found becomes `FIXED` with a resolution message (`resolvedCount`) and an impact summary (`impactStats.createdCount`). dismissed ones are left alone.

each sweep is persisted on its schedule (newest first, 50 kept) with `status`, `startedAt`, `finishedAt`, `errors`, `stats` and `ruleStatus`. a sweep that throws is stored as `FAILED` with the message. state is versioned: older persisted state with the hardcoded demo recommendations and fabricated sweeps is dropped on first boot.

## fix proposals

`generateFixProposal[V2]` and `acceptFixProposal[V2]` change the scheduler through `patchSchedule()`, which writes a new schedule version: retries disabled sets `numJobAttempts` to 3 (`updateScheduleSettingsFixProposal`), force build clears `forceBuild` (`updateScheduleForceBuildFixProposal`), user scoped sets `tokenMode` to `SCOPED_TOKEN` (`updateScheduleTokenModeFixProposal`), and on-branch or potentially-unused schedules are paused (`pauseScheduleFixProposal`). accept returns `acceptModifyScheduleFixProposalResponse { scheduleRid }`. errors use the `Linter:` family: `Linter:ResourceNotFound` (404), `Linter:AutoFixNotSupported` (400, rules without a fix), `Linter:FixProposalInvalid` (400), `Linter:RecommendationAlreadyFixed` (409), `Linter:ScheduleNotFound` (404).

accepting a fix measures verified impact: `acceptLinterFixProposal` records the analyzed batch-compute savings for the recommendation's resource and rule before patching the schedule, then re-analyzes after the patch (`analyzedSavingsForResource` in `server/lib/linter-analysis.ts`), and stores the realized difference as `verifiedImpact.impactContext` on the impact summary. the same accept bumps `impactStats.verifiedCount` on the sweep's latest run for that rule. recommendations a sweep resolved on its own (the issue stopped being found) still record a null `verifiedImpact`, since no fix was applied through fossantir to measure. the LLM `rewriteCodeFixProposal` (`modelUsed`, `codeModifications[].changeSummary`/diff) is not generated: fossantir has no transform source bodies to rewrite and no language model, so there is nothing to produce a code diff from.

## validation

`server/test/linter-rest.test.ts` and `server/test/linter-graphql.test.ts` cover `GET /linter/api/linter/rules/{preset}/rules` for `BEST_PRACTICES_RULES` and `PIPELINE_COST_RULES`, recommendations search and stats on both `/linter/api` and `/foundry-search/api`, sweep schedule CRUD and automation toggles over REST and GraphQL, real sweeps (created/updated/resolved counts, rule and resource scope, rule status, impact stats), the `SCHEDULE_DOES_NOT_ABORT_ON_FAILURE` and `SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED` rules producing recommendations, an unanalyzed rule still reporting `CANCELED`, the ontology scope flagging every unlinked object type, verified impact and `impactStats.verifiedCount` after a fix is accepted, fix proposals that modify the scheduler, GraphQL sweep stats and `linterRecommendations`, and 404 responses on unknown presets and paths.

the `/workspace/linter` UI was driven with headless chromium against a local server: the landing page renders live rule and recommendation counts ("Pipeline Resilience 6 rules, View 4 recommendations"; "Resource Savings 5 rules"), the Pipeline Resilience view lists and filters real recommendations, and opening the `SCHEDULE_DOES_NOT_ABORT_ON_FAILURE` recommendation shows its suggestion text, all with no page errors. a rerun on 2026-11-26 opened the landing page, Pipeline Resilience with a recommendation selected (its context panel shows the resource, rule, assignee and suggestion), Resource Savings and Impact Tracking with stub logging on. no call hit the `{}` stub and there were no page errors. chunk 86019 is no longer requested. the only 404s are the same 7 shell chunks on every screen (`0a276f65…`, `66ed3117…`, `d4560ed7…`, `ee4bbde6…`, `36626f2f…`, `e0d8f8ef…`, `252fac13…`), and all 7 are listed in `docs/reference/unfetchable-chunks.json`. a third pass on 2026-11-26 with `scripts/r10-linter-playwright.mjs` reproduced the same result and also opened a Resource Savings recommendation, whose context panel shows the exceeded-duration suggestion. the earlier claim that six of those chunks were back in the corpus was wrong: none of the seven are in `bundles/frontend/`.

## operation verification

The REST tests now exercise the legacy `acceptFixProposal` path against an actual scheduler change, v1 recommendation search and stats with matching and non-matching clauses, plus automation PUT, DELETE, enable and disable, bulk enable, and bulk update with read-back assertions. Preset rules are lazily persisted in the existing postgres KV store under `linter-rule-presets`, so preset reads use durable state rather than a handler-local constant. Tracer verification records postgres for preset reads and persisted memory/postgres for schedule and fix operations.

## scope

status: implemented against the shared persisted store (`server/lib/linter-store.ts`). the client calls the routes below under `/linter/api` (and `/foundry-search/api/linter/v2/recommendations/*` for search and stats):

`LinterSearchService`:

- `POST /linter/v1/recommendations/search` (recommendationsSearch)
- `POST /linter/v1/recommendations/stats` (recommendationsStats)
- `POST /linter/v2/recommendations/search` (recommendationsSearchV2)
- `POST /linter/v2/recommendations/stats` (recommendationsStatsV2)

`LinterFixService`:

- `POST /linter/fix/generateFixProposal` (getOrGenerateFixProposal)
- `POST /linter/fix/acceptFixProposal` (acceptFixProposal)
- `POST /linter/fix/acceptFixProposalV2` (acceptFixProposalV2)

`LinterRecommendationService`:

- `POST /linter/recommendations/update-recommendations` (updateRecommendations)
- `POST /linter/recommendations/create-issues-from-recommendations` (createIssuesFromRecommendations)

`LinterRuleService`:

- `GET /linter/rules/{linterRulePreset}/rules` (`getRulesByLinterRulePreset`) returns `{ rules: string[] }` for all 12 presets (`PIPELINE_COST_RULES`, `BEST_PRACTICES_RULES`, `SWIFT_DEFAULT_RULES`, `UCM_DEFAULT_RULES`, `COVERAGE_RULES`, `EXPERIMENTAL_RULES`, `CRITICAL_VIOLATION_RULES`, `WARNING_VIOLATION_RULES`, `INFO_VIOLATION_RULES`, `ONTOLOGY_RULES`, `AUTO_FIXABLE_RULES`, `AIP_AUTO_FIXABLE_RULES`), or 404 `Linter:ResourceNotFound` for unknown presets.

`LinterSearchService` (served on both `/linter/api` and `/foundry-search/api`):

- `POST /linter/v1/recommendations/search` and `POST /linter/v2/recommendations/search` accept `{ clause, limit, pageToken }` with boolean (`and`, `or`, `not`) and field clauses (`rule`, `resourceType`, `projectRid`, `status`, `assignedOwner`, `sweepScheduleRid`, `recommendationRid`, `resourceRid`, `minEstimatedBatchComputeSavings`, `maxSnoozeUntilTime`) and return `{ hits: [{ recommendation }], nextPageToken: null }`.
- `POST /linter/v1/recommendations/stats` and `POST /linter/v2/recommendations/stats` accept `{ globalClause, clause, fieldNames }` and return `{ totalCount, statistics }` where each field maps to `[{ breakdownValue, breakdownCount }]`.

`LinterRecommendationService`:

- `POST /linter/recommendations/update-recommendations` accepts a map `{ [recommendationRid]: { action: { status, assignedOwner, issueRid, modificationMessage, snoozeMessage, snoozeUntilTime } } }`, updates persisted recommendation state (recording an impact summary when resolved), and returns `{ [recommendationRid]: recommendation }`.
- `POST /linter/recommendations/create-issues-from-recommendations` accepts `recommendationRids` (array or `{ recommendationRids }`), creates issues via `openIssue` in `server/services/issues.ts`, links `action.issueRid`, sets status to `UNDER_INVESTIGATION`, and returns `{ [recommendationRid]: recommendation }`.

`LinterFixService`:

- `POST /linter/fix/generateFixProposal` accepts `{ recommendationRid, regenerate }` and returns `{ fixProposal: { rid, recommendationRid, proposalContent } }` where `proposalContent` is a union (`updateScheduleSettingsFixProposal`, `updateScheduleTokenModeFixProposal`, `updateScheduleForceBuildFixProposal`, `pauseScheduleFixProposal`, or `repoSettingsFixProposal`).
- `POST /linter/fix/acceptFixProposal` and `POST /linter/fix/acceptFixProposalV2` accept `{ recommendationRid, fixProposalRid }`, mark the recommendation `FIXED`, record a resolved impact summary, and return `{ newStatus: "FIXED", modificationMessage, response: { type: "acceptModifyScheduleFixProposalResponse", acceptModifyScheduleFixProposalResponse: { scheduleRid } } }`.

`LinterSweepScheduleService`:

- `POST /linter/sweep-schedules/create-sweep-schedules`, `POST /linter/sweep-schedules/get-sweep-schedules`, `POST /linter/sweep-schedules/get-sweep-schedules-by-namespace`, `POST /linter/sweep-schedules/update-sweep-schedules`, `DELETE /linter/sweep-schedules/delete-sweep-schedules`, `POST /linter/sweep-schedules/disable-sweep-schedules`, `POST /linter/sweep-schedules/enable-sweep-schedules`, `POST /linter/sweep-schedules/trigger-sweep-schedules`, `GET|PUT|DELETE /linter/sweep-schedules/{sweepScheduleRid}`
- `POST /linter/sweep-schedules/{sweepScheduleRid}/impact-summaries` (`getImpactSummaries`) and `POST /linter/sweep-schedules/impact-summaries` (`getImpactSummariesBySweepSchedule`) return resolved `LinterImpactSummary` entries (`recommendationRid`, `hash`, `rule`, `resource`, `projectRids`, `sweepScheduleRid`, `resolutionTime`, `assignedOwner`, `estimatedImpact`, `verifiedImpact: { impactContext }`).
- `GET|PUT|DELETE /linter/sweep-schedules/{sweepScheduleRid}/automation` and `PUT /linter/sweep-schedules/{sweepScheduleRid}/automation/enable|disable` manage fix automation state.

## validation

verified with `bun test server/test/linter-rest.test.ts server/test/linter-graphql.test.ts server/test/issues.test.ts` and headless Playwright across `/workspace/linter`, `/workspace/linter/pipeline-resilience`, `/workspace/linter/resource-savings`, and `/workspace/linter/impact` (including Fix Assistant proposal generation and acceptance, issue creation from recommendations, recommendation snoozing, and Impact Tracking chart and table views).

the sweep flow was also checked in headless Playwright on a fresh database: `/workspace/linter` landing counts came from the first sweep, Pipeline Resilience listed the swept recommendations, Open Fix Assistant then Update schedule marked the recommendation `FIXED` and changed the scheduler's retries, and Control Panel `/workspace/control-panel/space/ri.compass.main.folder.0/linter-configuration` triggered a sweep that added a second `SUCCEEDED` sweep.
