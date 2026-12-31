# eddie

`InstantiatedTransformsService` validates instantiated graphs through `check`, `check-v2`, `check-buildable-v2`, `check-buildable-v3` and `check-testable`, computes expression output types and metadata-expression column matches, and expands composite transform definitions. Expansion substitutes each supplied transform argument into nested argument references and returns the expanded child transform graph, so output changes with the definition and arguments rather than returning a fixed envelope.

service key `eddieApi`, prefix `/eddie/api`, code in `server/services/eddie.ts`. eddie backs pipeline builder and logic (aip logic functions). conjure services share the prefix, including `PipelineBuilderServiceV2` under `/pipelines-v2`, `LogicBuilderService` under `/logic`, `LogicProposalService`, `LogicDiffService`, `LogicChecksService`, `LogicWorkStateService` and `NaturalLanguageConverterService`. the paths and argument names come from the client in `88c51e30...js` and `fdad6ed2...js`. no captured bodies exist, so every response shape is inferred from the fields the client reads. endpoint config also advertises `arthurNaturalConverterWebsocket` at `/eddie/ws`; no bundle opens it or contains a frame contract, so `server/index.ts` upgrades it with the shared inert websocket shim that answers pings.

logic state is saved in the `kv` table under namespace `eddie`, key `logic-state`. it holds the logic files, their sandboxes and versions, each version's content and the drafts from `logic-work-state`. boot loads it, and every logic write saves the whole object. pipeline state is saved in the same table under `pipeline-state`, and pipeline work-state drafts are saved under `pipeline-work-states`, so saved graphs, versions and sandboxes survive restart. an unknown rid is created on first read as an empty entity, named after the compass resource when one exists.
logic state is saved in the `kv` table under namespace `eddie`, key `logic-state`. it holds the logic files, their sandboxes and versions, each version's content and the drafts from `logic-work-state`. boot loads it, and every logic write saves the whole object. pipeline state is saved too, under `pipeline-state` (pipelines, versions, snapshots, proposals and settings) and `pipeline-work-states` (the builder's autosaved drafts, keyed `{pipelineRid}/{sandboxId}`), and both survive a restart. an unknown rid is created on first read as an empty entity, named after the compass resource when one exists.

## pipeline builder operation state

`server/test/pipeline-builder-ops.test.ts` and `server/test/pipeline-builder-v2-065.test.ts` exercise pipeline creation followed by enrollment setting updates, state metadata reads across branches and backends, sandbox heartbeat and session heartbeat reads, fallback branch updates, branch lookup/removal, version history, configuration, display, lightweight and bulk reads, target ownership changes (`disown-targets` and `reclaim-ontology-targets`), rebase, archive/unarchive, unpublish, schedule validation and creation per sandbox through the scheduler service, job grouping computation, compute profile import, owner removal and permanent deletion. All state lives in the existing `eddie/pipeline-state` kv record; schedules are also created in the scheduler's own store. Metadata reads, schedule validation/creation, profile selection, owner removal and branch detachment reject missing pipelines rather than implicitly recreating a permanently deleted pipeline. The ten assigned operations returned successful traced responses with Postgres or shared pipeline memory activity. A sandbox heartbeat retains the last 100 submissions and session heartbeats retain the latest submission per session. `resolve-job-groupings` groups graph targets by identical input references. Responses for operations with no captured body remain inferred from client access sites.

## covered

pipelines
- `GET /pipelines-v2/{rid}` returns `{ rid, name, parentFolder, createdAt, createdBy, latestVersion, sandboxes }`
- `GET /pipelines-v2/{rid}/all-information` returns `pipeline`, `settings`, `availableBackendSettings`, `availableInstalledTransforms`, `sandboxes`, the selected `version`, and the saved `snapshot`, `display`, `unitTests` and `evalSuites`
- `POST /pipelines-v2/get/by-created-at` returns `{ pipelines: [...], nextPageToken: null }`, empty until something is created
- `POST /pipelines-v2/get/by-rids` returns `{ pipelines: { [rid]: pipeline } }`
- `POST /pipelines-v2/create` and `create-with-initial-display` return `{ pipeline, initialSandbox, initialVersion }`
- versions (`/versions/{id}`, `/history`, `/lowest-common-ancestor`), sandboxes (`get/all`, `get/user`, `create-v3`, heartbeats, timeline), `schedules`, `downstream`, `settings`, enrollment settings and flags all return typed builder payloads. schedules and downstream stay empty lists on a local instance, but the surrounding envelope now matches the client reads.
- `GET /pipeline-backend-feature-flags/{pipelineRid}`, `POST /pipeline-backend-feature-flags/{pipelineRid}/{flag}/enable` and `POST /pipeline-backend-feature-flags/{pipelineRid}/{flag}/disable` (`server/services/eddie-flags.ts`, mounted at `/eddie/api` and `/ai-fde/api`) read and update per-pipeline feature flag lists in Postgres KV.

logic
- `POST /logic/create` returns `{ logic, initialSandbox, initialVersion }`
- `POST /logic/get/by-rids` returns `{ logics: { [rid]: meta } }`, accepting `{ rids }` or `{ logicRids }`
- `GET /logic/{rid}/versions/{id}` returns `{ version, logic: { functions: [] }, tests: { testsPerFunction: {} }, display: { displayPerFunction: {} }, configuration: {} }`
- `GET /logic/{rid}/sandboxes/get/all`, `/sandboxes/{id}/latest` (`{ sandbox, version }`), `create`, `create-v2`, `push` (`{ newVersionId }`, appends a version), `rebase`, `merge`, `merge/checkConflicts` and `archive`
- `GET /logic/{rid}/versions/{id}/history?limit=` (newest first, walking `parentId` back to the `Root` version), `POST /versions/lowest-common-ancestor`, `GET /logic/{rid}/settings` and `POST /logic/{rid}/settings`
- `POST /logic/checks/check` executes the local text logic transforms, and `POST /logic/checks/check-publishable` returns publishable results per function
- `POST /logic/diff/compute` and `/logic/diff/compute-for-snapshots` return empty diff collections rather than a stub
- `GET /logic/{rid}/version/{versionId}/logicFunction/{logicFunctionId}/getResources` returns `{resources, directDependencies, transitiveDependencies}` as rid lists. direct dependencies are the rids in the stored function definition. transitive ones come from the published Logic functions it calls, read at their latest published version, and `directDependenciesOnly=true` skips them. rids the caller cannot read are left out
- `POST /logic/{rid}/sandboxes/{sandboxId}/replaceResources` takes `{replacements: {oldRid: newRid}, logicFunctionId?, currentVersionId?}` and saves a new version on the sandbox with the rids swapped. it needs write access to the logic and read access to every new resource, and answers `{resources, newVersionId}`, or `{resources: []}` when nothing matched
- `POST /logic/{rid}/sandboxes/{sandboxId}/validateModelSwap` takes `{modelRid, logicFunctionId?}` and answers `{result, errors}`, invalid when the model is not in the catalog or the functions use no model
- no shipped screen calls these three operations, so the bodies above are ours and not matched to a client. `server/lib/logic-resources.ts` holds the shared code
- `LogicProposalService` covers global get, get many, list by created-at, events, check status, create, update, close, review, reset and global branch lookup with persisted proposal metadata
- `logic-work-state` persists drafts in kv with a generated `stateVersion`
- `GET`, `POST`, and `DELETE /work-state/{pipelineRid}/{sandboxId}` and `GET .../v2` read, write and clear pipeline drafts. POST accepts `workState` and an optional `previousStateVersion`; stale versions return 409. `server/test/work-state-operations.test.ts` checks round trips, sandbox isolation and conflicts.

`eddie-logic-executor` is a separate prefix. `push` stores the snapshot, display, tests and config it receives.

## input resolution

`POST /input-resolution/resolve-v2` resolves dataset inputs against the shared catalog resources, schemas and committed transactions. The requested branch wins over fallback branches and master. Open transactions are ignored; the latest committed transaction is selected by close time rather than insertion order. Unknown resources and missing committed branches produce typed errors instead of empty error lists. `server/test/input-resolution.test.ts` verifies a non-master fallback and an unknown input, and the operation tracer records shared store reads.

## not covered

Logic diffs are structural empty diffs only, resource replacement does not yet rewrite function bodies, proposal review/reset do not create audit events, and checks only execute the local text transform subset.

## builder startup sweep

`GET /transformations/all` now returns the full local logic transform catalog in the same envelope as Foundry's builder bootstrap call, plus typed Spark backend capability metadata. there is still no captured or bundle-defined dataset-transform definition payload in this corpus, so the palette remains limited to the logic transforms already inferred in `server/services/_logic-contracts.ts`, but the response is no longer empty. `POST /instantiated-transforms/check-buildable-compacted` returns a success envelope for the graph ids the client submits instead of a 501, so saved graphs with transforms can pass the builder validation step. `POST /natural-language-converter/aip-enabled` reports AIP enabled when a local provider exposes at least one model. Regex (`query`), timestamp (`timestamps`) and coordinate-system (`{type: "query", query: {query}}`) helpers return tagged `success` or `error` responses. The success payloads contain `regex` and `explanation`, `formats`, and `crs`, respectively. Expression and function searches return `results`; pipeline search returns `matches` with typed `nodeId`s. Proposal descriptions summarize changes between the old and new graph snapshots. REST generation, next-transform prediction and the data generator now call configured non-echo providers through the shared completion engine. Metadata suggestions inspect selected graph nodes, and error enhancement diagnoses common schema, type, permission and cycle failures. See [natural-language-converter.md](natural-language-converter.md) for contracts and limits. `GET /pipeline-builder-settings` returns the curved edge preference.

headless Playwright Chromium on port 6220 opened `/workspace/builder/create-pipeline` with no Eddie `[stub]` calls, then captured the real bootstrap requests (`GET /eddie/api/transformations/all`, `POST /eddie/api/natural-language-converter/aip-enabled`, `GET /eddie/api/pipeline-builder-settings`). creating a pipeline from that screen also proved `POST /eddie/api/pipelines-v2/create-with-initial-display` and the follow-up reads still work, although the route then trips a separate client-side GraphQL bug (`TypeError: Cannot read properties of undefined (reading 'canCreateLinkTypes')`) outside Eddie.


## pipeline sweep re-merge

headless Playwright with `chromium.launch()` on port 5500 reproduced the initialization failure before the port. after the port, the creation form renders with no console errors. main's newer logic work-state and transformation handlers remain intact. pipeline execution still needs an executable backend.

## websocket

`/eddie/ws` now upgrades to the `arthurNaturalConverterWebsocket` handler. it sends a `ready` frame on open and answers JSON requests with a disabled deterministic-converter frame, so the frontend sees a real websocket instead of falling back to the generic stub path.

## merge and rebase

pipeline merging lives in `server/services/_eddie-merge.ts`, a three-way merge of two version snapshots against their lowest common ancestor. objects merge per key, arrays whose items carry an `id`, `rid`, `datasetRid` or `definition.id` merge per item, and anything else that both sides changed differently is a conflict listed by path.

- `POST /pipelines-v2/{rid}/sandboxes/{id}/rebase` and `rebase-v2` take `{currentVersionId, versionIdToRebaseOn, rebaseResult, message, squash}`. they return `{newVersion, newOntologyVersion}`. a `rebaseResult` with a `snapshot` is the client's resolution and is stored as is, otherwise the server merges the base into the sandbox. errors are `SandboxEditConflict` (stale `currentVersionId`, 409), `VersionNotFound` (404), `NothingToRebase` (the base is already an ancestor, 400), `RebaseTooLarge` (more than 100 versions without `squash`, with `numberOfVersionsToBeRebased` and `maxNumberOfVersionsToRebase`) and `RebaseConflicts` (409, `parameters.conflicts`), all prefixed `PipelineBuilder:`. the new version's parent is the base version.
- `fast-forward` and `hard-reset` return `{newVersionId}`, check `currentVersionId`, and fail with `VersionNotFound`. a fast-forward to a version that does not descend from the sandbox head fails with `CannotFastForward`.
- `proposals/{id}/merge` and `merge-v2` three-way merge the source head into the target head and add a merge version on the target. they refuse a closed proposal (`ProposalNotOpen`), a stale `oldVersion` (`ProposalOutOfDate`) and conflicts (`MergeConflicts`, the proposal stays open). the response is `{proposal, versionId}`.

not covered: ontology versions on rebase (`newOntologyVersion` is null) and the logic equivalents beyond the earlier simple handlers. the pipeline conflict-resolution screens were browser-checked locally: `server/services/eddie.test.ts` proves the `RebaseConflicts`, `MergeConflicts`, `NothingToRebase`, `SandboxEditConflict`, `ProposalOutOfDate` and `ProposalNotOpen` shapes, and the 2026-11-24 Playwright pass exercised the builder create flow against the live UI until a separate GraphQL crash took over. the remaining gap is that we still have no captured tenant API bodies for those conflict errors, so the exact field casing is inferred from bundle error handlers rather than captures.

## pipeline metadata and scheduling

`server/test/pipeline-builder-v2-065.test.ts` verifies enrollment-setting writes, backend/branch head metadata, global-branch detachment, per-sandbox scheduler creation and validation, compute-profile selection, service-owner removal and permanent deletion. Writes use the existing pipeline Postgres KV store; schedule creation delegates to the shared scheduler. Missing pipelines return `Compass:NotFound` with the requested pipeline RID instead of a generic catch-all-compatible error. A scratch-database traced run returned successful state or shared-memory activity for all ten operations in the r16 ops-050 assignment. The operation inventory's older probe predates these handlers and needs regeneration. State metadata resolves both sandbox identifiers and the backing branch names advertised in sandbox details (for example `Feature Branch` maps to `feature-branch`), without falling back to the master head for unknown branches.

## proposal check status

`GET /pipelines-v2/{rid}/proposals/{id}/check-status` (and `check-status-compacted`) three-way merges the source and target sandbox heads and reports a `deployable` check. a clean merge is `success`. conflicts make the status `failure` and list each path as an `unfixableErrors` entry of type `mergeConflict`, the same conflicts `merge` refuses with a 409. `contributors` carries the proposal author. `server/test/ops-131-pipeline.test.ts` covers review, review-v2, review-v3, events paging, close, reopen, reset-to-prior-version, merge and the conflicting check.

## Pipeline shapes the builder reads

These come from the call sites in bundle `dd5d5`, and `server/test/audit-pipeline-contract.test.ts` asserts them.

- `GET /pipelines-v2/{rid}/downstream` returns `{ downstreamPipelines: [{ pipelineRid, ontologyRid, isTrashedInCompass }] }`, the readable pipelines whose graph reads one of this pipeline's output datasets.
- `GET .../session-heartbeats` returns `{ heartbeats: { [sessionId]: [{ type, timestamp }] } }`.
- `GET .../schedules/{sandboxId}` returns `{ schedules: { [scheduleRid]: configuration } }`.
- `POST .../disown-targets` returns `{ type: "success", success: newVersionId }`, or `{ type: "error", error: [{ type: "versionIsNotLatestSavedOnSandbox" }] }` for an old version. Reclaiming or pushing against an old version is a 409 `PipelineBuilder:SandboxEditConflict`.
- `POST /pipelines-v2/resolve-job-groupings` returns `jobGroupings` as a `userDefined` or `backendDefault` union. We group ungrouped targets by shared input, which is our own choice.
- Unknown pipelines and sandboxes answer 404, and `get/by-rids` omits unknown rids. Only an admin can write enrollment settings.

## pipeline builder branches, settings and schedules

- `create-v3` reads `sandboxBranchConfig` as `{type: "existingGlobalBranch", existingGlobalBranch: {globalBranchRid}}` or `{type: "noGlobalBranch", noGlobalBranch: {backingBranch}}`. The backing branch is stored on the sandbox. Clashes answer `PipelineBuilder:BackingBranchConflict` and `PipelineBuilder:SandboxAlreadyExistsForGlobalBranch`.
- Enrollment settings are `{currentVersion, newSettings: {pipelineSettings, userSettings}, newFeatureFlags: {featureFlags}}` in both directions. A stale `currentVersion` is a 409.
- `get-sandbox-with-snapshot-for-global-branch` answers `null` when the pipeline has no branch for that global branch.
- `GET schedules/{sandboxId}` lists the scheduler's schedules that build the pipeline's outputs on that sandbox's backing branch, because the builder creates schedules in the scheduler directly.
- Pushing answers `PipelineBuilder:SandboxIsProtected` when the pipeline settings turn direct pushes off for a published sandbox, and `PipelineBuilder:SandboxIsArchived` for an archived one.
- Disowning and reclaiming ontology targets works on published sandboxes only.
- A viewer can send `VIEWING` heartbeats. Any other heartbeat needs write access to the pipeline.
- `compute-profile-selection` takes `{sandbox, preview}` and returns `{imported}`, the compute profile chosen in that sandbox's backend settings. This is inferred, since the client only shows where the names end up.
