# code workspaces (foundry-container-service)

code workspaces (jupyterlab, rstudio, vscode) are resources of type `container`, backed by the foundry container service. the app now loads with the authorized on-demand chunk fetcher. `server/services/code-workspaces.ts` serves `ContainerService` under `/foundry-container-service/api`. Jupyter workspaces get a local notebook runtime that renders the bootstrapped `.ipynb` file and can execute Python cells against a temporary copy of the repository files. VS Code (`CODE`) and RStudio (`RSTUDIO`) workspaces get a local editor runtime too: a file tree, a text editor and a console, served by the same proxy and dispatched on the container `kind`. see `local editor runtimes` below.

state is in memory in the service file. container creation also registers a Compass resource with type `container`.

## endpoints

- `POST /containers` creates a container. reads `name`, `type` (or `imageType`), `repositoryRid`, `parentRid`, `licenseRid`, defaults to a `jupyter` kind. returns `{ rid, name, imageType, repositoryRid, parentRid, licenseRid, status: "STOPPED", defaultBranch, createdBy, createdAt, updatedAt }`.
- `GET /containers/{containerRid}` returns the container, or a 404 conjure error `Default:NotFound`.
- `GET /containers/repository/{repositoryRid}` returns an array of containers.
- `PUT /containers/{containerRid}/license` stores the body, 204.
- `POST|GET /containers/{containerRid}/versions` creates or lists versions. list takes `branch`, `limit`, `pageToken` and returns `{ values, nextPageToken }`, newest first.
- `GET /containers/{containerRid}/versions/{versionId}`, 404 `VersionNotFound` when missing.
- `POST /containers/{containerRid}/deployments` takes query `branch`, `versionId`, `checkpointId`, `externalId` and returns a deployment `{ deploymentRid, containerRid, branch, versionId, checkpointId, externalId, status: "RUNNING", url, ... }`. the `url` carries a `session_token` query parameter, which custom widgets read to get `sessionToken` and `containersOrigin`. the url points back at this server and serves the local runtime.
- `GET /deployments/{deploymentRid}/status` returns `{ deploymentRid, containerRid, status: "RUNNING", statusV2, flags: [] }` for the deployment polling client.
- `GET /containers/{containerRid}/deployments` and `/external-deployments` return paged deployments.
- `GET /containers/external-deployments?externalAttributionId=` returns an array.
- `POST /containers/agent-deployment` returns a deployment for the named container or the first one.
- `GET /containers/{containerRid}/checkpoints/{type}` returns an empty page (`{ checkpoints: [] }`).
- `GET /containers/projects/{projectRid}/recommended-resource-constraints` returns `{ cpu: 1, memoryGb: 4, gpu: 0 }`.
- `POST /containers/importResourceProfile` returns 204.

## local notebook runtime

the exact response field names for the container and deployment types are inferred from the shipped client. the client reads `url` from a deployment, `rid` from a container and polls or subscribes to the running deployment status.

`GET .../proxy/{deploymentRid}?session_token=` is served before auth. it validates the token because the iframe runs on the other loopback hostname and does not have the main app cookies. for a repository with a bootstrapped notebook it returns a small notebook page with a `Run all` button. `POST .../proxy/{deploymentRid}/execute?session_token=` accepts `{ code }`, writes the repository files to a temp directory, runs `python3` over that directory inside a bubblewrap sandbox (`server/lib/sandbox.ts`: no network, no host filesystem beyond a read-only system runtime, the scratch directory bound as `/workspace`), captures stdout and the repr of the final expression, and removes the temp directory. without bubblewrap the run fails instead of falling back to the host. failed session tokens return 403.

## deployment readiness

the workspace page waited on a deployment status subscription, not on the REST response. the client opens that subscription (`ReadWriteAppDeploymentStatusSubscription`) through the websocket transport only when the `2a9dd198-4df2-48f8-bdca-7059c8284427` feature flag is on and the page is served over HTTP/1. `server/index.ts` adds that flag to the `code-workspaces` and `code` shells. the subscription arrives at `/graphql-gateway/ws/subscription` (`server/services/graphql-subscriptions.ts`), which answers that one operation with `{ type: "subscribed" }` and a single `{ data }` frame. other operations stay silent, as before. `resolveQuery` in the gateway builds the frame from `containerDeployment` and `containerDeploymentStatusUpdated` resolvers that read the deployments store.

- `POST .../deployments` returns `deploymentRid` (`ri.foundry-container-service.main.deployment.<uuid>`) and `status: "RUNNING"`.
- the gateway resolves `container.deployments` and `containerDeployment(rid)` from the same store. the status typename is `ContainerDeploymentStatus_Running`, and `aliasesV2` is an empty list.
- the deployment `url` points at `127.0.0.1` when the request came in on `localhost`, and the reverse. the client rejects an iframe whose hostname matches `window.location.hostname` with "Invalid hostname".
- `GET .../proxy/{deploymentRid}?session_token=` is served before auth and returns the local notebook runtime when the token matches the deployment. the iframe has no cookies on the other loopback host, so the token is the only credential it can send.
- container `kind` is normalized to upper case (`JUPYTER`). the client's `assertNever` logs `Unknown image type` for lower-case kinds.

verified on port 5302 with headless Chromium: a new container and a reloaded container both show the Jupyter tab without "Loading deployment", and the console has no errors.

## browser creation and remaining startup gap

on port 5521, the real client now opens the home screen, selects the Jupyter template, configures its name and location, and creates the repository, container and version. `scripts/code-workspaces/check.ts` exercises this flow with `chromium.launch()`, reads the repository files, and reloads the container page. screenshots and request evidence are written under `/tmp/code-workspaces-*`.

the home requires `RunningWorkspacesQuery.buildsV2.values`. its definition is in `65045a6b3bc5a57d0ea98a1c2eeaf2ab82c7a54cc0708fee121735a529cec81a.js`. the configuration queries share hash `042bc61a...` and need different definitions for `ConfigureAndSaveQuickSaveLocationsQuery` and `ConfigureAndSaveStepPanelFolderResourceQuery`. their fragments read `project.containerProfileResourceThresholds.codeWorkspaces.maxCpu` and `containerRecommendedResourceConstraints`. the implementation uses one CPU and eight GiB as the local configuration defaults, without provisioning compute.

`b0ba1a41c4ef8b17989273234652e2558323e4d5eb4e722975480af6e7316869.js` supplies the template contract. `GET /repository-bootstrapper/api/templates` now lists `jupyter-workspaces`, with `title`, `description`, `displayInFrontend`, `recommendedIde`, `repositoryCategory` and `languages`. its file-template list is populated with `flights.ipynb`. `POST /repos/{repositoryRid}/bootstrap` accepts that parent template and writes `flights.ipynb` plus the local flights CSV into the repository. it creates the initial commit and records the template configuration. unknown repositories, unsupported templates and nonempty repositories fail without overwriting files.

container creation registers a Compass resource under the repository. `container(rid)` resolves that record, repository, metadata and versions. `operationsFor` supplies `foundry-container-service:view-container` and `foundry-container-service:edit-container` only for containers. bundle `408ac0f7...js`, module `743694`, checks those exact operation identifiers. without them the client shows "Permission denied".

the earlier "Loading deployment..." stall is resolved by the deployment status subscription described above and by the REST deployment status endpoint used by the polling client. the REST client reads `{ deploymentRid, url }` from createDeployment, which the endpoint list above now matches.

creation and notebook execution are verified. on port 6339, headless Playwright created a Jupyter workspace, loaded the iframe runtime, clicked `Run all`, and observed the executed `flights.ipynb` output with the three local flights CSV rows. the page no longer shows "Loading deployment...". the page logs the pre-existing comments WebSocket warning on HTTP/1, and the home Marketplace examples card remains unavailable. all new state uses the existing in-memory stores and resets on server restart. targeted repository, GraphQL and runtime tests pass, and Biome reports no errors on the changed files.

## port verification

reapplied `todo/code-workspaces` onto main and verified on port 5583. the creation form previously crashed at `b0ba1a41...js:3:183231` because `containerProfileResourceThresholds.codeWorkspaces.maxCpu` was missing. the port preserves main's health-check and language-model resolvers and its filtered `buildsV2` implementation, without adding the older empty resolver.

headless Playwright created a Jupyter workspace, checked its notebook and three-row flights CSV, and reopened the container without console errors. a later port 6339 check created a fresh workspace, opened the local runtime iframe, clicked `Run all`, and verified the Python cell output. the regression check now uses port 5583 and prints browser diagnostics on failure.

all 349 server tests pass. `npx biome lint` passes on the seven changed TypeScript files with three existing explicit-any warnings in `code-workspaces.ts`. the installed Bun cannot parse the repository's lockfile version, so dependencies were installed with `npm install --no-package-lock --ignore-scripts` without changing the manifest or lockfile.

## local editor runtimes

- `rstudio-workspaces` (recommended ide RSTUDIO) bootstraps `analysis.R` and `flights.csv`; `vscode-workspaces` (recommended ide VSCODE, button "Open in VS Code") bootstraps `main.py`, `README.md` and `flights.csv`. both are in `server/services/repository-bootstrapper.ts` and show up in the New Workspace template picker.
- the proxy serves `editorRuntimeHtml` for `RSTUDIO` and `CODE` containers and the notebook runtime otherwise. the page lists the repository files, edits them in a textarea and posts `{ path, contents }` to `.../proxy/{deploymentRid}/execute`.
- `/execute` with a `path` writes the files of the deployment's branch to a temp dir, overrides the posted file's contents, and runs it with `python3` (`.py`), `Rscript` (`.R`), or `node` (`.ts`, `.js`, `.mjs`). `FOSSANTIR_RSCRIPT` overrides the R interpreter path. a missing interpreter returns `ok: false` with "X is not available in this local runtime". a non-zero exit returns `ok: false` with stderr.
- `POST .../proxy/{deploymentRid}/commit?session_token=` takes `{ path, contents, message? }` and commits the file to the deployment's branch (or the repository's default branch if that branch does not exist) through `commitToBranch`, keeping every other file. the response is `{ ok, changed, path, branch, commit, message }`. identical contents return `changed: false` without a commit. an empty path, a `..` segment or missing contents gives 400, and a bad token gives 403. the editor has a commit-message box and a `Commit` button. `prompt()` cannot be used because the client's iframe sandbox has no `allow-modals`.
- file runs (`{ path, contents }`) use the same sandbox: the interpreter sees only the workspace snapshot, and a path with a `..` segment is refused.
- R execution was verified with a conda-forge `r-base` (R 4.5) installed under `/tmp` and passed in through `FOSSANTIR_RSCRIPT`. on a host without R, the test still checks the missing-interpreter message.
- the client hardcodes that only `RSTUDIO` needs a license on create. the license modal runs `LicenseSelectorQuery` (`containerImages(filter)` returns a list of `ContainerImage` with `licenses { values { name rid expiresAt } nextPageToken }`); the gateway answers with one `<TYPE> developer license` per requested image type, and `POST /containers` stores the chosen `licenseRid`.
- the RStudio container page also runs `EnvironmentYmlMigrationBannerQuery`, which needs `containerDeployment.filesV2` to be an array and `warnings`; `deploymentView` now returns both.
- `scripts/code-workspaces/editor-check.cjs <template title> <rstudio|vscode> <file>` creates a workspace through the UI, picks the RStudio license, runs the file, runs an edit, commits it, reads it back from `/stemma/api/.../paths/contents`, and reloads the page. on port 6256 both RStudio (`analysis.R`, real `Rscript`) and VS Code (`main.py`) passed with no console errors and no stub calls.
- verified with headless Playwright on port 6287: Jupyter, VS Code and RStudio templates each create a workspace through the UI, render the runtime iframe without an error page, and VS Code `Run file` prints the three flights rows. covered by `server/test/code-workspaces.test.ts`.

## notebooks against datasets

`server/lib/notebook-runtime.ts` runs a whole notebook in one `python3` process, so later cells see variables from earlier ones. `POST .../proxy/{deploymentRid}/execute` with `{ cells: [...] }` returns `{ ok, cells: [{ ok, stdout, result, error }], published }`. a run stops at the first failing cell. the older `{ code }` body still works and returns the first cell's fields plus `published`. the run has a 60 second limit, set by `FOSSANTIR_NOTEBOOK_TIMEOUT_MS`.

cells get four helpers without an import:

- `read_dataset(ref)` (alias `dataset`) returns rows as a list of dicts, or a pandas DataFrame when pandas is installed. `ref` is a dataset rid, a Compass path, or a dataset name, and a name in the workspace's own folder wins. values are cast from the dataset schema.
- `list_datasets()` lists the refs the run loaded.
- `publish_dataset(name, rows)` takes a list of dicts or a DataFrame. after the run the server writes each published output as a SNAPSHOT transaction with a `data.csv` file and an inferred schema (LONG, DOUBLE, BOOLEAN or STRING). an existing dataset with that rid, path or name is overwritten; otherwise a new dataset is created in the container's Compass folder.

datasets are loaded before python starts, by matching `read_dataset("...")` and `dataset("...")` string literals in the cell source. a ref built at runtime is not loaded and raises `dataset not found`.

`POST .../proxy/{deploymentRid}/save` with `{ path, cells, message? }` writes an nbformat 4 `.ipynb` into the repository as a commit and registers a Compass resource of type `jupyter-notebook` (rid `ri.foundry-container-service.main.notebook.<repo id>.<path>`) next to the container. paths that do not end in `.ipynb` get a 400.

the runtime page now has editable cells, `Add cell`, `Run all` (one request for all cells) and `Save`, and lists the datasets a run published. `server/test/notebook-runtime.test.ts` covers shared state, reading a seeded dataset, publishing a new dataset, republishing into the same dataset, failure tracebacks and saving.
