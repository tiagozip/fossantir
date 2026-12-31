# WriteModeService

The legacy client in `bundles/frontend/9da0042b...js`, module 881986, is constructed with `flowApi` (also used by the legacy loader in `d9f96823...js`). Its base is `/flow/api/workflow-builder`. `/workflow-builder/api/workflow-builder` is an alias. The modern `/workflow-builder/api/workflow` API remains unchanged.

Both bases use the existing `workflow-builder/state` PostgreSQL kv record, resource list, commit ancestry, release store and execution engine. No separate workflow store or table is introduced. New legacy resource rids use `ri.flow.main.workflow-edit`, the format the bundled legacy loader detects.

## Operations

- `POST /create`: `{name, parentFolder?, ontologyRids?}` creates a Compass resource and initial main commit, returning `{workflowDetails}` with metadata and sandbox ids.
- `GET /{workflowRid}`: returns `{workflowDetails}` including existing sandbox ids.
- `GET /{workflowRid}/{sandboxId}`: returns `{sandboxDetails: {id, workflowRid, version}, versionDetails: {id, graph, snapshot}}` from that sandbox's head commit.
- `POST /{workflowRid}/{sandboxId}`: accepts `{snapshot?, graph?, expectedHead?, message?}`. At least a complete snapshot or a graph with a nodes array is required. Creates a commit and, for a new sandbox, forks main. The snapshot uses the modern `{definition, display}` format. Legacy graphs are retained verbatim. Returns the same shape as the sandbox read. Stale expected heads return 409.
- `POST /{workflowRid}/when`: reserves and persists a unique when node id in that workflow, returning `{whenNodeId}`.
- `POST /publish`: `{workflowRid, sandboxId?, versionId?, version?}` releases a saved sandbox head through the existing engine. `versionId`, when supplied, must equal the head hash; otherwise 409. Returns `{versionId, release}`. Release labels default to the next `0.0.N`; duplicate labels return 409.
- `GET /{workflowRid}/versions/{versionId}/history`: resolves a commit hash or release label, walks parents, returns `{versions: [{id, hash, parentHashes, message, attribution, tag?, tagOutcome?}], nextPageToken}`. `pageSize` is bounded to 1–100, `pageToken` is an offset.
- `POST /latestObjectRunForWhenNode`: `{workflowRid, whenNodeId, startTime?, objectRids?}` selects the newest recorded execution per object for a node, with optional time and object filters. Returns `{objects: [{objectRid, status, executionId, startTime, versionId}]}`.
- `POST /latestObjectRunForWhenNodeByVersion`: additionally requires `versionId` (commit hash or release label), and filters runs to that published commit. Unknown versions return 404.

New executions record their released commit hash, allowing historical queries after later publishes. Existing executions without a version hash remain visible in the unversioned query only. Unknown workflows, sandboxes and versions return 404.

## Contract confidence and limits

Methods, paths, path argument order, endpoint key, legacy rid recognition, `workflowDetails.sandboxes`, `sandboxDetails.version` and `versionDetails.graph.nodes` are grounded in the bundled client. No matching captured response exists. Other request and response fields are inferred local semantics, not claimed tenant captures. The old client methods survive but most call sites were replaced by the modern API.

Snapshot saves validate the required definition arrays and arguments and display arrays, including when a graph is also supplied, so a malformed snapshot cannot later crash trigger execution. Graph-only saves preserve legacy graph data but do not translate embedded legacy logic snapshots into the modern executable definition. To execute triggers, callers supply the modern snapshot definition; both APIs then share the existing workflow engine and its documented limits. The legacy when allocation reserves identity only; trigger configuration is supplied by a later sandbox save.

`server/test/write-mode.test.ts` calls all nine operations, asserts persistence, branch isolation, concurrency rejection, publication, paged ancestry, and real object-edit executions across two released versions. A traced run reports PostgreSQL state for writes and workflow memory/computation for reads. The tests use literal Conjure path templates and full `/flow/api` paths so the static endpoint-test scanner can associate all nine operations with the tests. The r12 verification reuses the existing implementation from `b80848bc`; the older operation inventory still marks it unhandled because its probe verdicts were empty. A focused router probe now answers all nine paths. History pagination is also tested using a release label rather than only a commit hash.

The r14 verification confirms all nine operations return 2xx with real work through the real router: create, save, publish and when allocation report PostgreSQL state; workflow, sandbox and history reads report shared workflow memory; both object-run queries report memory and computation. The tests additionally assert release-label run lookup, workflow isolation and ancestry isolation after main and a sandbox diverge. `scripts/operations/extract.ts` now carries the bundle-grounded `WriteModeService` to `flowApi` mapping, so extraction and probing resolve the formerly unresolved operations instead of leaving their verified traces unscored. No duplicate implementation or migration was needed.

The r15 focused run confirms the same nine operations against an isolated database and the tracer. Legacy saves now update the Compass resource timestamp; history pages walk parent commits starting at the requested version, independent of timestamp collisions between rapid saves. The r16 focused router test again traces all nine as state, memory or compute and checks that a malformed snapshot cannot replace a saved sandbox head. The r17 test additionally verifies that a published graph remains in the persisted commit when the main sandbox and an experiment subsequently diverge.
