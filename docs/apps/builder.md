# builder

## covered endpoints

`server/services/eddie.ts` implements the Spark editor's bootstrap contracts. `/transformations/all` returns definition arrays and `backendInformation.Spark` capability arrays, including `supportsUnitTests`. unsupported transformations remain empty. user settings default to curved edges and retain updates. logical types, external functions, feature flags, markings and proposals return the collection shapes the client reads.

`POST /pipelines-v2/create-with-initial-display` reads the nested `createRequest` name and parent folder and registers an `eddie-pipeline` resource. pipeline metadata includes the backend and published sandbox. `/all-information` preserves that metadata instead of overwriting it with a version object.

`POST /pipelines-v2/get-sandboxes-with-snapshots` accepts `requests` containing pipeline and sandbox IDs. each result has `pipelineRid`, `sandbox`, `version`, `snapshot`, `display`, `unitTests` and `evalSuites`. `POST /pipelines-v2/{rid}/sandboxes/{sandbox}/push` stores the supplied graph and returns `newVersionId`. `GET /pipelines-v2/{rid}/versions/{version}` returns the stored content and `details`, which the client reads after saving. work-state GET, POST and DELETE retain or clear the draft under the pipeline and sandbox pair, and the draft is persisted in `kv`.

`POST /input-resolution/resolve-v2` resolves a dataset to its latest seeded transaction. each result contains `unresolvedInput` and a tagged `resolvedInput.dataset` with branch, end transaction and schema identifier.

`server/services/graphql-gateway.ts` resolves `eddiePipeline` against the same state. history has actual version IDs, attribution timestamps and users. absent deployments and proposals remain null instead of becoming synthesized objects. the builder query fallback includes definitions missing from this checkout's manifest. a hash-specific `DataConnectionSourceQuery` variant distinguishes its pipeline metadata operation from the unrelated source operation with the same name.

small shared changes provide project import permissions, ontology creation permissions, child-name validation, pipeline resource links, Compass resource locations and the project import context used by the dataset picker.

## verification

headless Playwright opened the creation wizard, created `Orders pipeline` in Demo Project, opened the graph, browsed Samples in the dataset picker, selected orders and saved it. reloading restored the dataset node. the dataset About panel showed seven columns and 24 rows from the demo data. history displayed the branch creation event and proposals displayed its empty list. user preferences opened with the edge-style controls.

`bun test server/services/eddie.test.ts` checks nested creation, metadata preservation, draft round trips, saved version details, saved graph reloads, null deployments, history timestamps and empty proposals. Biome checks the changed service files and query fallback.

this worktree predates the builder shell and missing-chunk fetch support already present in the main checkout. browser verification temporarily used those existing main-checkout files on port 5203 with the chunk fetch enabled. those infrastructure files are not part of this commit. the final browser check used the original persisted-query manifest plus the builder fallback.

## remaining failures

deployment, execution and transform definitions are not implemented. `POST /instantiated-transforms/check-buildable-compacted` validates against the logic transform catalog (`_pipeline-validation.ts`). a known transform id with all required arguments returns a `success` entry whose `contracts` map each output to its structural type, an unknown id returns `transformNotFound`, a missing required argument returns a `generic` error and a `transformOutput` reference to a missing transform returns `transformOutputDoesNotExist`. any failing transform turns the whole result into `{type:"error", error:{transforms, targets, argumentErrors, ...}}`. it only checks the shape of the graph. nothing is executed.

`/diff-tests/compute` (stored versions), `compute-for-versions` and `compute-for-snapshots` (inline sides) and `proposal/compute` run `_pipeline-diff.ts`, which compares two snapshots: transforms, groups, grouped expressions, targets and pipeline arguments by id (`transformAdded|Deleted|Modified` with parameter modifications, and so on), display datasets, media sets and text nodes into `displayDiff.modified`, unit tests and packaging input datasets. identical sides return the empty `none` shapes. nested modification detail (group inner transforms, target sub-kinds, expression implementations) is reported as an empty list, so the client still marks those items as changed but cannot show what changed inside.

`create-with-initial-display` stores `initialDisplay.initialDisplay` as the display of the first version, `initialBackendSettings` as `snapshot.backendSettings` and uses `initialDisplay.message` as the version message. the supplied display graph is returned by `get-sandboxes-with-snapshots`.

the orders node schema requests are implemented. builder reads `POST /foundry-metadata/api/metadata/batch/namespaced-dataset-view-metadatas` through its dataloader, and the direct `GET /foundry-metadata/api/metadata/datasets/{rid}/branches/master/view` path returns namespace maps for preview sidebars. dataset preview data comes from `GET /contour/api/dataset-preview/v2/{rid}/branches/master/async`.

comments WebSocket subscriptions fail the handshake. deployment target status, ontology loading and several auxiliary shared endpoints remain stubs. not every dialog or filter has been exercised.

## port verification

ported `swarm/builder` onto the current main code. the gateway keeps main's hash manifest lookup and existing child-name resolver, with the builder name checks added to that resolver. the resource type union retains `opus-map`. this checkout had no builder port item in `docs/todo.md` to remove.

before the port, clicking New pipeline on `/workspace/builder` showed "Failed to initialize Pipeline Builder application". after the port, the landing page and creation wizard rendered with no console errors in headless Playwright on port 5443. a pipeline created through the service opened its graph editor. the editor still reports the comments WebSocket handshake failure already recorded above. the check initialized the session through multipass because the fresh development cookie triggers the existing invalid JWT error. no requests to Foundry were allowed.

`bun test server/test` passed all 280 tests. the ported Eddie regression test also passed, and `npx biome lint` passed on all six changed code and query files. the browser check did not repeat the earlier dataset save and reload flow.

## re-port verification

re-applied `todo/port-builder` onto current main. retained main's Compass location and project-import handlers, child-name validation, query variants and Logic handlers. builder snapshots and work states have separate stores, and Logic keeps its main sandbox metadata and saved versions. no matching port task line existed in `docs/todo.md`; the two remaining builder failures are retained there.

headless Playwright with `chromium.launch()` on port 5505 reproduced "Failed to initialize Pipeline Builder application" before the port. afterward, the creation wizard opened without console errors. a service-created pipeline opened its graph editor and survived browser reload. the only editor console error was the existing comments WebSocket handshake failure. `scripts/builder/verify.cjs` repeats these checks with `VERIFY_PORT=1`.

confirmed the create endpoint in bundle `88c51e3036da6a550bbdd8d8979b474f375bacc017f87297cc82ddee74bc7c3a.js`. the source branch's query fallback and bootstrap response shapes are retained. no bundles or captured files were edited.

`bun test server/services/eddie.test.ts` covers builder save/reload and preserved Logic metadata, drafts and snapshots. `npx biome lint` passes on changed code and query files. `bun test server/test` has 310 passes and one pre-existing Contour failure at `server/test/contour.test.ts:70`, where an invalid filter returns 404 instead of 400. the Contour handler is unchanged, and this failure was already recorded in `docs/todo.md`.

## current main re-port

re-applied `todo/re-port-builder` on current main and retained its query variants, Module and Insight integration, resource types, Logic state and comments WebSocket support. no matching re-port item existed in `docs/todo.md`; the pipeline entry now records working creation and retains the execution gap.

headless Playwright with `chromium.launch()` on port 5622 reproduced a pipeline opening failure before the port. the nested create request lost its name and parent folder, and opening the result threw `Cannot read properties of undefined (reading 'publishedSandboxes')` at `dd5d5b17...js:17:7439676`. that client code reads `getPipeline().pipeline.publishedSandboxes`, confirming the required response envelope. the create and snapshot endpoint contracts are in `88c51e30...js`.

after the port, the wizard, service-created pipeline editor and browser reload pass without console errors. the browser check initializes the session through multipass. main's comments WebSocket support remains intact, so the earlier handshake failure no longer occurs in this check. dataset editing and execution were not exercised by this re-port check.

`bun test server/test` passes all 347 tests. both Eddie regression tests pass too, covering saved graph versions, drafts and preserved Logic state. `npx biome lint` passes on every changed code and query file.

the repeat browser check also exposed missing pipeline attribution on the populated home page. the list reads `pipeline.attribution.user` at `dd5d5b17...js:17:2981299`. pipeline metadata now returns the creator and creation time in that attribution envelope, and the browser check returns home after reload to cover the populated list.

## branches, proposals and merge

each pipeline keeps independent sandboxes. a sandbox has a `head` version and every version records its `sandboxId` and `parentId`, so history, the timeline and `versions/lowest-common-ancestor` walk real chains. the lowest common ancestor request body is `{left, right}` and the response key the client reads is `commonAncestor`. `sandboxes/create-v3` rejects duplicate names with `Default:Conflict`. archive, unarchive, set-published, publish, unpublish, hard-reset and fast-forward update the same records. sandbox details carry `version`, `attribution`, `backingBranch`, `isArchived`, `isPublished` and `globalBranchRid`, and the Manage branches dialog fails without them. the dialog also reads the approval policy from `/eddie/api/{pipelineRid}/approval-policy`, which has no `pipelines-v2` prefix, and crashes on an empty response. the published main branch displays as "Main".

`sandboxes/{id}/rebase-v2` creates a version whose parent is `versionIdToRebaseOn` and whose content is `rebaseResult.snapshot`, which makes the branch up to date with its target. input resolution falls back to `master` for branches without their own transactions, and `supportsFallbackBranches` is true, so a branch shows the same dataset schemas as main.

proposals are stored on the pipeline. list items are flat objects with `id`, `proposalRid`, `version`, `status`, `details` and `attribution`, and the list response uses `pageToken`. `GET /pipelines-v2/proposal/{proposalRid}` returns the proposal with its `pipelineRid`. close, reopen, rename and `merge-v2` change the status, and merging creates a version on the target from the source head. `PUT /diff-tests/proposal/compute` returns `{diff, reviewedChanges}` where `diff` is the same empty diff the other compute routes return. `check-status-compacted` reports a passing deployable check. diffs are always empty because the graph is not diffed.

work state autosave is persisted per pipeline and sandbox in the `kv` table (`eddie/pipeline-work-states`), so a draft survives a server restart. a push clears the draft. `scripts/builder/autosave.cjs` adds a dataset in the editor, waits for the autosave POST, reads it back and reloads. the gateway resource metadata exposes the permission fields that enable Move, Share and Trash, and `renameResource` falls back to a generic rename for resources without a dedicated renamer. small handlers were added for `namespaced-dataset-view-metadatas`, monocle `POST /links`, data health `code-checks/results/batch/jobs`, the language model `config/v1` enabled flags, and Compass all-project navigation (`/hierarchy/organization-rids`, `/batch/groups/members`, `/hierarchy/projects/favorites-rids` and `/hierarchy/projects/favorites`).

## client-side failures

the chunk `c0d523903bb84a933b62b285cdf4c8a73c15a1720940c17fcc354d33a5472344.js`, which backs the Merge proposal dialog, the Archive branches confirmation and the branch protection save, is in the current bundle corpus. the Move and Share dialog chunks `d61b0a578b41a5b0dc5813c382e50e93b9b68b436c196ee8db53a78ae9e827df.js` and `e145a1601122eada5e13e1e9c34df5c1495b212a1701324793b4a2cec4fc3710.js` are still missing from the corpus (checked 2026-11-26), so those two dialogs cannot load without fetching from pltcorp.

## still open

the transform palette is empty because no transform definitions exist. marketplace example images show "Image not available". the outputs, deploy, Export code and Marketplace validation dialogs are covered by the next section. transform and output node previews call `POST /eddie/api/preview/request-v5`, which is still a stub, so those previews fail with "Cannot read properties of undefined (reading 'type')". dataset node previews work.

on 2026-11-26 a headless check on port 6500 opened a pipeline seeded with `orders`: the node shows 7 columns and the preview shows all 24 rows, so the old "No schema" failure is gone. `scripts/builder/dialogs.cjs` now also checks that the deployed target reports `deployed`, and it passed.

## wizard create project

the New pipeline wizard Create project button opens `/workspace/compass/projects/new` in a popup. saving it sends `POST /compass/api/hierarchy/v2/projects-from-template` and the popup posts `compass::project-created` with the new `projectRid` back to the wizard, which then enables Create pipeline. `node scripts/builder/wizard-project.cjs` (needs `playwright` resolvable, `BASE` and `FOSSANTIR_ADMIN_PASSWORD`) drives this end to end and opens the new pipeline. the Compass handler is covered by `server/services/compass.test.ts`.

`scripts/builder/seeded-diff.cjs` is the browser proof for the three behaviours above. it seeds a pipeline with an `orders` dataset through `create-with-initial-display`, opens it, then adds `orders` to an empty pipeline and checks that View changes lists it under Dataset inputs through a real `compute-for-versions` response. run it with `BASE`, `FOSSANTIR_ADMIN_PASSWORD` and playwright on `NODE_PATH`.

## outputs, deploy, export and marketplace dialogs

`scripts/builder/dialogs.cjs` drives these in a browser against a running server (`BASE`, `FOSSANTIR_ADMIN_USERNAME`, `FOSSANTIR_ADMIN_PASSWORD`). it adds a pipeline output to a seeded `orders` node, deploys, opens Export code, and toggles Marketplace validation, then reloads and checks that the setting stuck.

- the check-buildable response for a passing graph must be the unwrapped form: `result.success.transforms[id]` is the transform's `{contracts, warnings, children}` and `result.success.targets[id]` is `{warnings}`. wrapping each entry in `{type: "success", success}` made the client read `undefined` in `isSuggestionOnly` and crash the editor the moment an output was added. only the `error` form keeps the tagged entries.
- `GET /pipelines-v2/{rid}/all-information` carries `availableBackendSettings` with a single default compute profile (`fossantir-default`). without it the Build settings panel crashed.
- `POST /deployment/{rid}/sandboxes/{sandbox}/check-deployable` and `check-proposed-deployable` return `{type: "deployable", deployable: {supportedStateOverrides: {supportedStateStrategyOverrides: []}, targetBuildConstraints: {targetsRequiredToBuild: []}, sandboxDeployWarnings: []}}`. the Deploy panel's Save and deploy button stays disabled until the pipeline has an output connected to a node.
- `POST /deployment/{rid}/sandboxes/{sandbox}/deploy` and `deploy-v2` deploy `currentVersionId` (or the sandbox head). every dataset target with a source gets an output dataset: a new target has only `relativePathToCreateAt`, so deploy creates a dataset with that name in the pipeline's folder, remembers it per target id in `outputDatasets` and writes the rid into the stored snapshots. each output then builds through `build2.startRun` on the sandbox's backing branch, and the deployment (version, builds and their status) is stored on the pipeline, 50 per pipeline. the answer is `{versionId, result: {type: "succeeded", succeeded: {}}}`.
- `POST /deployment/{rid}/sandboxes/{sandbox}/version/{version}/targets/status` returns `{type: "dataset", dataset: {type: "deployed", deployed: {}}}` for each target of the sandbox's latest deployment.
- `POST /pipeline-export/{rid}/sandboxes/export` with an `authoring` config and an `existingRepository` commits `src/main/resources/pipelines/<name>.json` (pipeline rid, sandbox, version and snapshot) to that branch of the code repository and answers `{type: "success", success: {type: "authoring", authoring: {repositoryRid, branch}}}`. Java transform code is not generated. other export types answer `exportTypeNotSupported` and an unknown repository a `generic` failure.
- `PUT /marketplace/check-publishable-to-marketplace/{rid}/{sandbox}` (and the edge variant) answer `{type: "publishable", publishable: {}}`.
- `POST /pipelines-v2/{rid}/settings` stores `{version, settings}` on the pipeline (persisted in `eddie/pipeline-state`) and returns `{newVersion}`. all-information reads it back, so the Marketplace validation mode (`marketplaceLinterMode`) survives a reload.
- the Pipeline outputs toolbar button opens the outputs panel and calls nothing.

## lineage view

the lineage view of a pipeline is Monocle's `/workspace/monocle/builder/{pipelineRid}/{sandboxId}` route. it calls `GET /eddie/api/pipelines-v2/{rid}/all-information?sandboxId=` and reads `sandbox.backingBranch`, then graphs the datasets behind the snapshot's targets and transform inputs. `all-information` now honours `sandboxId` (snapshot, version and display come from that sandbox's head) and returns a `sandbox` entry shaped like the `sandboxes` items. Monocle's `/monocle/ws/graphql` socket stays open for the whole view: the raw `ping` keepalive is ignored and query frames are answered by id. the 4400 close was the raw `ping` keepalive being parsed as JSON, fixed in `8a48a2ea`. what still failed was the route itself (`Cannot read properties of undefined (reading 'backingBranch')`) and the editor, which crashed on `canCreateLinkTypes` because the bulk gateway resolved `OntologiesQuery` by name to the foundry-rules variant (no `permissions`) before trying the persisted hash. hash lookups now run first. `scripts/builder/lineage-socket.cjs` pushes a dataset target, opens the lineage route, waits for the `orders` node and asserts the socket never closes. `server/test/builder-lineage.test.ts` covers the hash order and the sandbox lookup.
