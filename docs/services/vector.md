# vector

the endpoint key is `vectorApi`, with prefix `/vector/api`. endpoint config also advertises `vectorWebsocket` at `/vector/ws`; the bundle references are feature-gate reads and do not include a frame protocol, so `server/index.ts` upgrades it with the shared inert websocket shim that answers pings.

## contract evidence

`bundles/frontend/1332710eb45d4ec3e12405598c489f763ad257405b869e8c34b7f6ae8c91f8ec.js` contains the WorkbookV2Service, WorkbookBranchService, LogicNodeService, DisplayNodeService, EnvironmentService and ProfileService request tables.

the Quiver adapter calls `createWorkbook({parentFolderRid,name})` and reads `response.workbook.rid`. it checks branch protection at `decoratedBranchDetail.detail.protectionSettings.isProtected` and reads `displayNodes[].options.position` and `options.dimensions` before creating a Python node. those shapes are preserved. other response fields are local inferences, with no captured vector responses available.

## implemented routes

all paths below are relative to the prefix.

- POST `/workbooks` creates a workbook with a master branch. GET `/workbooks/{rid}` reads it.
- POST `/workbooks/{rid}/outputFolder` changes its output folder after checking the shared store. `comparisonParentFolder` validates and saves `folderRid`, `pathAutoLayout` saves `shouldAutoLayout`, and `enableProjectScope` enables scoping when the parent is inside a project. These settings are persisted with the workbook and visible on GET; scoping does not yet check individual branch resources.
- GET and POST `/workbooks/{rid}/branches` list and create branches. the list returns `{values,nextPageToken:null}`.
- GET and DELETE `/workbooks/{rid}/branches/{branch}` read and delete a branch.
- POST branch suffixes `globalCode`, `openLocation`, `workbookInputs` and `protectionSettings` retain their request values.
- POST branch suffixes `logicNodes-batchGet`, `displayNodes-batchGet` and `dataNodes-batchGet` return named arrays. optional `nodeIds` filter the arrays. data nodes are placeholder records keyed as `${logicNodeId}-data` with `alias` and `info` fields the client already materializes locally for unresolved code/template/manual-entry nodes: `datasetRid`, `shouldCache`, `shouldPreview`, `shouldRowCount`, `shouldSever` and `shouldPersist`.
- POST branch suffix `logicNodes` creates a logic node, its placeholder data node and its display node. PUT and DELETE `logicNodes/{id}` update and remove them.
- GET `logicNodes/{id}/buildOutputs` and POST `logicNodes/buildOutputs-batchGet` return unredacted build output envelopes with table previews for manual-entry and imported dataset nodes, while code nodes return `unknown` previews until code execution exists.
- POST branch suffixes `dataNodes/{id}/shouldSever`, `/shouldPreview`, `/shouldRowCount`, `/shouldCache`, `/shouldPersist` and `dataNodes-batchSetShouldPersist` update those placeholder flags and return 204.
- GET and POST `/profiles` list and create profiles. GET and DELETE `/profiles/{rid}` read and remove profiles.
- GET `/profiles/{rid}` returns the decorated shape the client reads: `{orgMarkings, ownerRoleGrants, viewerRoleGrants, profile: {profileRid, profileName, environmentConfig, sparkConfig}}` next to the stored fields. The enrollment listing carries `decoratedProfiles` and the project listing carries `profiles`.
- POST `importToProjects` takes `{targetProjects}`. The caller needs edit access to each target and must manage the profile or hold an owner or viewer grant on it. `server/test/profile-client-contract.test.ts` covers both.
- GET `/getDefaultPins` returns an empty map. GET `/required-backing-repos` returns an empty array. GET `/packages` returns `{packageInfos:[]}` and GET `/getUnpinnableCondaPackages` returns `{specs:[],unpinnableCondaPackages:[]}`; the client destructures both fields from the response object and crashes on `forEach` of `undefined` if either call returns a bare array, which is what the 2026-11-24 "Failed to load available packages" browser error was.
- POST profile suffixes `config`, `permissions` and `importToProjects` retain request values. GET `projects-without-import-permissions` returns `{ projects: [] }`.
- GET `/getDefaultPins` returns `{ packageMatchSpecs: {} }`. GET `/getUnpinnableCondaPackages` returns `{ specs: [], unpinnableCondaPackages: [] }`. GET `/packages` returns `{ packageInfos: [...] }` with minimal `packageName`/`packageVersions` entries, and `/required-backing-repos` returns `{ repositories: [] }`.
- GET `/useProfileV2` checks for stored profiles and `/artifacts-backed-profiles-enabled` checks for registered artifact repositories.

unknown workbook, branch, node and profile identifiers return Conjure-style NOT_FOUND errors. folder validation and authorship use the shared store. workbook, branch, profile and node writes live in module maps and disappear on restart.

## limits and verification

branch creation starts empty. it does not copy a source branch. no code executes, and profiles do not provision environments. creating a workbook adds a `vector-workbook` resource to its folder in the Compass tree. workbooks, branches and nodes are saved to the `vector-workbook` kv namespace after each write and reload on start. the Compass file list still shows "-" as the type of a workbook, because the captured compass shell lists `/vector` in its disabled application routes and the client hides types of disabled apps. removing it from `server/shells/compass.html` makes the label "Code Workbook", but `/workspace/vector` has no shell in this checkout, so the link would open the wrong page. other routes fall through.

curl checks on port 5424 passed workbook creation and retrieval, branch protection retrieval, node creation, both node list shapes, deletion, empty profile pages and missing resource errors. the router loaded the module without a skip line or a stub line for these requests. a 2026-11-24 Playwright check of `/workspace/vector` confirms the landing page renders with zero console errors after the `/packages` and `/getUnpinnableCondaPackages` response-shape fix; `server/services/vector.test.ts` covers both shapes directly.
curl checks on port 5424 passed workbook creation and retrieval, branch protection retrieval, node creation, both node list shapes, deletion, empty profile pages and missing resource errors. `server/test/vector.test.ts` now also proves the environment/package envelopes and placeholder data-node updates. a 2026-11-24 Playwright check on `/workspace/vector/splash` against port 6245 confirms the vector router now serves the inferred package envelope and no longer returns a bare array for `GET /vector/api/packages`, but the splash still throws a separate client-side `map` error inside package normalization, so browser verification remains incomplete.

## workbook editor

on 2026-11-26 `/workspace/vector/view/{workbookRid}` failed with "Code Workbooks encountered an error". the client loads a workbook in `eJO` in bundle `0fe9dd38...` and reads more than the handlers returned. these routes and shapes now answer it:

- the workbook object carries `repositoryRid`, derived from the workbook uuid as `ri.stemma.main.repository.<uuid>`, and `useProjectScope: false`. the client throws "repository RID is null" without it.
- GET `/workbooks/{rid}/merges` returns `{merges: []}`. GET `/workbooks/{rid}/projectScopeMigrationStatus` returns `{status: "SHOULD_NOT_MIGRATE"}`.
- branch detail adds `type: "WORKBOOK"`, `colorGroups`, `environmentSettings`, `globalCodePerLanguage`, `openLocation {left, top, scale}`, `parameters` and a `permission` object. GET `/workbooks/{rid}/branches` adds `decoratedBranchDetails` next to the old `values`.
- branch suffixes: GET `lock` reads a PostgreSQL-backed edit lease and returns `UNLOCKED`, `LOCKED_BY_ME`, or `LOCKED` with `lockOwner`. Local HTTP PUT renews or acquires a 60-second lease; DELETE releases the caller's lease. This does not wire the Vector websocket shim to edit leases. Other suffixes: POST `paths-batchGet` returns `{paths: []}`, POST `templateGroup-batchGet` returns `{templateGroups: []}`, POST `get-running` returns `{nodeBuilds: {}}`, GET `environmentv2` returns an empty `condaEnvironmentDefinition`, and POST `pingSession` returns `{frontendPingTimeoutInSeconds: 30, statusDetailByLanguage: {}}`.
- `logicNodes-batchGet` and `dataNodes-batchGet` return the list as `nodes`, which the editor reads, and keep the old named key.
- Vector code templates persist in postgres. `POST /templates` creates version 1, `POST /templates/{rid}` creates the next immutable version, GET routes read the latest or requested version, and DELETE removes all versions. `/templates-batchGetVersions` returns the requested version map, recent/list aliases read the live templates, status updates persist, `can-export` depends on stored templates, and render substitutes `{{parameter}}` values in `contents.code.codeTemplate`.
- Session history keeps session records in PostgreSQL under `vector:sessions` and pages them by workbook branch or by profile. A session lookup checks that the session belongs to the workbook and branch. `pinSession` validates the session against the branch and saves `pinnedSessionRid` in the stored workbook; `unpinSession` clears it, and `getPinnedSession` reads it. `server/test/vector-session-history.test.ts` and `server/test/vector-session-rollback-ops.test.ts` read the stored rows back, and the tracer shows `pg` activity for all five assigned operations.
- `server/index.ts` upgrades `/vector/ws/{workbookRid}/{branch}` with the inert websocket shim, as it already did for `/vector/ws`.

a headless chromium check on port 6510 opened a workbook created in Demo Project. the editor showed the project breadcrumb, the workbook name, the master branch and the first-run tutorial, with zero console errors. `server/test/vector.test.ts` covers every route above. with an empty `statusDetailByLanguage` the session status is `NOT_STARTED`, so the header reads "Waiting for resources".

## operation verification

`profile-operations.test.ts` also verifies POST `/profiles`, enrollment-scoped listing, default-profile write/read, enrollment-manager access and artifacts-backed availability changing after an artifacts repository is inserted. All five assigned ProfileService operations show PostgreSQL activity in the operation tracer.

`server/test/vector-logic-node-ops.test.ts` verifies batch create, update and delete, individual update and delete, job-spec status filtering and code readback. A traced run shows postgres state for writes and shared Vector memory for code reads.

## batch editing and environment settings

added on 2026-11-26. the editor's batch writers now have handlers. POST `logicNodes-batchCreate` takes `{requests: [...]}` and returns `{responses: [{logicNode, dataNode, displayNode}]}`, which is what the dataset import flow destructures. POST `logicNodes-batchUpdate` takes `{requests: {nodeId: request}}` and POST `logicNodes-batchDelete` takes `{nodeIds}`. GET `logicNodes/{id}/getCode` returns `{code}` from `spec.code.code`. PUT `displayNodes/{id}/displayOptions` takes `{options}` and POST `displayNodes-batchUpdateDisplayOptions` takes `{requests: {displayNodeId: {options}}}`, which is how dragged node positions are saved. the client always sends the full options, so they replace the stored ones. a bare options object is still merged. PUT `percents` takes `{logicNodePercent, dataNodePercent}`. no caller of `show-descriptions` is in the bundles, so its body is a guess and accepts a boolean or `{showDescription}`.

the workbook graph indexes its nodes by `logicNode.output` (the data node id) and `displayNode.displaySpec.collapsed.{logicNode: {logicNodeId, percent}, dataNode: {dataNodeId, percent, showDescription}}`, and reads `dataNode.info` as a union keyed by `type`. all three are derived when a node is returned, so workbooks stored earlier get them too. new nodes name their inputs by alias and send code as `{type: "unresolvedCode", unresolvedCode: {code, language, inputSpecMap}}`. the server resolves both to data node ids and stores `{type: "code", code: {code, language, inputSpecs}}`. node updates carry only `spec` and `inputs`, so a missing `outputAlias` keeps the current alias. `dataNodes-batchSetShouldPersist` was unreachable before, because the logic node path match returned first; it now runs.

environment setters `sparkProfile`, `profile`, `vectorEnvironment`, `environment`, `toggleCondaDocker` and `enableOptionalPersistence` store their body in branch settings, and the reset routes clear them. `canEnableOptionalPersistence` derives its boolean from the persisted project-scope flag and branch settings instead of returning a fixed capability. Profile choices and resolved environments derive from stored profiles and package metadata; see [environment-service.md](environment-service.md). The response shapes of the batch update, `artifactsBackingRepoStatuses` and `profilesIneligibleForCondaDocker` are guesses. The client's configured languages come from the shell's `vector.languages` setting (`pyspark`, `spark_sql`), so a runtime would need to report `READY` under `PYTHON` and `SQL` in `pingSession`.

Data node cache, row-count and sever flags accept the client’s boolean bodies and persist independently in the workbook branch. `server/test/data-node-operations.test.ts` verifies those three flags and batch persistence by changing each value and reading it back through `dataNodes-batchGet`.

Session rollback pinning is stored per branch. The listed logic-node, display-node, and branch settings operations now mutate persisted workbook state and are covered by focused operation tests. `server/test/display-node-service.test.ts` exercises filtered display-node reads, individual option updates and batched updates, including persisted workbook state.

Python 3 code migration uses Python 3.12’s lib2to3 engine to convert Python code nodes and global code into a cloned branch, leaving the original unchanged. Set `FOSSANTIR_VECTOR_MIGRATION_PYTHON` to an interpreter with lib2to3; Python 3.13 removed it. Poll reads the request-id keyed result from PostgreSQL. The local uv Python 3.12 installation supplies this engine in the verification environment.
- `GET /access/{enrollmentRid}/enrollment-profile-manager` checks enrollment identity and admin status.
- `GET /required-backing-repos` and `GET /artifacts-backed-profiles-enabled` read `artifacts_repositories`, and `importToProjects` persists imported project rids.

## VectorSparkConfigService

`server/services/vector-spark-config.ts` resolves effective Spark settings from state instead of returning a fixed map. profiles come from the `spark-configuration-service` store (`listSparkProfiles`), vector profiles from `vector:profiles`, and workbook branches from the shared `workbooks` map.

- POST `/resolve-spark-config` takes `{sparkProfiles, overrides?, executionMode?, profileRid?}` or a profile-shaped `{sparkConfig:{type:"profiles",profiles:{sparkProfiles}}}` and returns `{config}`. each named profile's `overrides[{key,value}]` are applied in order, later profiles win, then `executionModes[mode].config`, then request `overrides`. an unknown profile name is 404 `VectorSparkConfigService:SparkProfileNotFound`.
- POST `/resolve-resource-config` resolves the same way and returns `{resources}`: profile `resources` merged, `cpu` from `spark.executor.cores`, `memoryMb` from `spark.executor.memory` (`m`/`g`).
- GET `/resolve-spark-config/profile/{profileRid}/execution-mode/{mode}` uses the stored vector profile's `sparkConfig` (404 `ProfileNotFound`).
- POST `/resolve-spark-config-with-overrides/profile/{profileRid}` takes `{executionMode, sparkProfiles, overrides?}` (the client's Spark settings preview) and replaces the profile's selection.
- GET `/resolve-spark-config/workbook/{rid}/branch/{branch}/execution-mode/{mode}` reads the branch's `profile`/`sparkProfile` settings (as set by `POST .../branches/{branch}/profile`) and resolves its `profileRid`. The optional `profileOverride` query parameter selects a different stored Vector profile for this resolution without changing the branch.

the response field names `config` and `resources` are our choice; the client screen only renders the resolved `config` key/value pairs. tests: `server/test/vector-spark-config.test.ts`.
`server/test/vector-branch-ops.test.ts` spells out all eight branch setting and migration paths for operation coverage. It asserts migrated code, unchanged original code, poll readback, settings readback and PostgreSQL persistence. Traced calls record PostgreSQL work, with subprocess execution for migration.

`server/test/vector-build-output.test.ts` spells out the full `WorkbookBuildOutputService` single-get and batch-get paths for operation coverage.

`GET /access/{enrollmentRid}/enrollment-profile-manager` is true only for an admin on the local enrollment, and unknown enrollments return false. `server/test/profile-operations.test.ts` checks both answers and checks that `GET /artifacts-backed-profiles-enabled` changes after an artifacts repository row is inserted.
## node execution

added on 2026-11-28. `run-build` (and the `/ai-fde/api/workbooks/.../run-build` bridge) now evaluates the selected nodes and their selected descendants with `server/lib/workbook-runtime.ts`. a node's inputs resolve to the output tables of the nodes they reference, exposed under each source node's `outputAlias`. `manualEntryDataset` and `importedDataset` nodes read their rows, `code` nodes run by language: `PYTHON` runs under `uv run` with pandas and the node's output alias (or `result`) must be a DataFrame, `SQL` is rewritten by the Spark compatibility layer and runs in duckdb with the inputs as temp tables, and `R` runs through `Rscript` with the inputs as data frames. a python or R run is killed after `FOSSANTIR_WORKBOOK_TIMEOUT_MS` (default 120000, long enough for `uv` to resolve pandas on a loaded host). stdout and stderr of the run come back in `logicNodeOutput.streams`, results back the table preview in `buildOutputs`, and a failing node returns a `failed` preview with the error. code outputs not marked `DO_NOT_PERSIST` commit as a snapshot of a dataset in the workbook output folder and fill the data node's `datasetRid`. node code runs unsandboxed on the host, so enable this only for trusted users. `server/test/code-workbook.test.ts` chains python, sql and r nodes and reads the persisted dataset back.
`dataNodes/{id}/shouldPreview` takes the client's boolean body, writes the flag to the branch's data node and persists the workbook under `vector-workbook`. `server/test/vector-data-nodes-ops.test.ts` reads the stored row back and checks that a non-boolean body is rejected with 400.
The logic-node contract test spells out the workbook and branch paths so the coverage inventory recognizes all five operations.

`GET /packages` and `POST /packagesV2` list conda packages only from artifact repositories the caller can read. The built-in packages are always listed.
