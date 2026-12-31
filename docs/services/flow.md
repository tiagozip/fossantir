# flow

service key `flowApi`, prefix `/flow/api`, in `server/services/flow.ts`.

## what the client contains

the only conjure service bound to `flowApi` in the bundles is `WorkflowBuilderQuickGraphService`. the automate app never calls `/flow/api` at all: grepping the bundles for `"/automations"` finds only the react route `manageAutomations: "/automations"` in the objects-monitoring app, and the automate screens read their list through `objectSentinelApi` monitors plus graphql `SearchMonitorsQuery`. run history in the workflow builder comes from `WorkflowExecutionHistoryService` on `workflowBuilderApi` (`PUT /workflow/execution-history/executions`), not from `flowApi`.

so `/flow/api/automations` and `/flow/api/flows/{rid}/runs` are our own shapes, but they are no longer empty: automations project the `object-sentinel` monitor registry, and runs mirror the field names the workflow builder's execution-history client destructures, so the two models line up.

the run shape we return per run follows the `getExecutions` response the bundles consume: `id`, `startTime`, `isManualExecution`, a tagged `status` union of `success` / `failure` / `inProgress` where `success.endTime` and `failure.endTime` plus `failure.errorDetails[].safeMessage|unsafeMessage` carry the outcome, and `observabilityMetadata` with `triggerEventId`, `foundryTraceId`, `batchInstanceId` and a tagged `logicExecutionId` (`{ type: "available", available }`).

## endpoints

quick graphs are stored in postgres KV (`flow-quick-graph`), keyed by their returned id, and survive restart. user settings are in memory and reset on restart. flows and runs are in postgres (`flow_flows`, `flow_runs`, migration `076_flow.sql`).
Per-user workflow builder settings are persisted in the PostgreSQL kv store. `server/test/flow-quick-graph-operations.test.ts` verifies distinct graph ids and reads the saved layout and nodes back through both the API and PostgreSQL.

- `POST /workflow-builder-quick-graph` takes `{ workflow: { nodes }, layOutOnLoad }`, stores it and returns the new id as a bare json string. the client builds `/quick-graph/<id>` from it
- `GET /workflow-builder-quick-graph/{quickGraphId}` returns `{ workflow, layOutOnLoad }`, or a 404 conjure error (`Flow:QuickGraphNotFound`)
- `GET /workflow-builder-user-settings` returns persisted workflow builder graph settings
- `PUT /workflow-builder-user-settings` merges and stores workflow builder graph settings, returning `{}`
- `GET`, `POST`, and `DELETE /work-state/{workflowRid}/{sandboxId}` read, write, and clear autosaved drafts in PostgreSQL. POST accepts `{workState, previousStateVersion}` and returns the state with a generated `stateVersion` and `savedAt`; stale versions return 409. `server/test/work-state-operations.test.ts` checks round trips, sandbox isolation and conflicts.
- `POST /aip-enabled` reads the shared persisted AIP setting and returns `{ enabled, aipEnabled }`.
- `POST /explain` accepts the client's tagged `nodes` (`objectNode`, `actionNode`, `workshopNode`) and returns a deterministic description of the ordered steps as `description`, `explanation` and `summary`. It does not call an LLM or infer relationships absent from the input. `server/test/flow-llm-interactions.test.ts` checks empty, single, multiple and reordered inputs through the router; the tracer marks the operation as compute.
- `GET /automations` lists every `object-sentinel` monitor as an automation summary: `rid` (also as `automationRid` and `monitorRid`), `name`, `version`, `branchRid`, `status` (`RUNNING` / `MUTED` / `DISABLED`), `isPublished`, `isMutedForSelf`, `createdBy`, `createdAt`, `lastRun` (`{ runRid, status, startTime, endTime }` from the latest monitor event, or null) and `nextExecution`. `?search=` filters on name
- `GET /automations/{rid}` returns one summary, or a 404 (`Flow:AutomationNotFound`)
- `GET /flows` returns `{ flows, nextPageToken }` in creation order
- `POST /flows` creates a flow with rid `ri.flow.main.flow.<uuid>` from `{ name, description, status, graph }`
- `GET /flows/{rid}` returns the flow, or a 404 (`Flow:FlowNotFound`)
- `PUT /flows/{rid}` merges `name`, `description`, `status` and `graph` and bumps `updatedAt`
- `DELETE /flows/{rid}` removes the flow and cascades its runs
- `GET /flows/{rid}/runs` returns `{ runs, nextPageToken }`, newest first
- `POST /flows/{rid}/runs` executes the flow and records a run. nodes run in graph order, each writing its result into a shared `context` keyed by node id that later nodes can read. each node is evaluated by its `type`: `action` returns an `appliedActionRid` with the node's `actionTypeRid` and `parameters`, `notification` returns a `notificationRid` and `recipients`, `condition` evaluates `config.when` into a boolean `passed`, `llm` returns an empty completion (local llm evaluation is not configured), and any other type is a pass-through. a node with `fails: true` fails that step, and every node after a failure is recorded as `skipped`; the run fails with `Flow:` error details that carry the failed node's type and message. a `PAUSED` flow returns a 400 `Flow:FlowIsPaused`. each step carries `nodeType`, a typed `result`, and its own `startTime` and `endTime`
- `GET /flows/{rid}/runs/{runRid}` returns one run, or a 404 (`Flow:RunNotFound`)

list endpoints accept `pageSize` and `pageToken` (an offset).

`server/test/flow.test.ts` covers the flow lifecycle, run success and failure, and the automation projection.
