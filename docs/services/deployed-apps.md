# deployed apps (deployedAppsApi)

prefix: `/contour-backend-multiplexer/api`, taken from the shell's `deployedAppsApi` service map.
module: `server/services/deployed-apps.ts`. the compute-module app is the only client. see `docs/apps/compute-module.md` for the screens.

## storage

each compute module is a Compass resource of type `deployed-app` with the rid `ri.foundry.main.deployed-app.<uuid>, the shape the client parses as a foundry deployed-app. modules created with the older `ri.deployed-apps.main.app.` shape are renamed to it when the service loads`, plus one record in `kv` (`deployed-apps` / `apps`) that holds the configuration, run state and history. the Compass resource persists through the normal store flush. the kv record is written after every change.

a compute module must live in a project. creating one under a folder that has no project ancestor returns 400 `Default:InvalidArgument`, because the client reads `projectRid` from the resource and shows "Failed to load Project" without it. a sibling with the same name returns 409 `Compass:DuplicateName`.

## rest endpoints covered

the client contract is the `DeployedAppsService` conjure client in the compute-module bundle.

- `POST /deployed-apps` creates the resource and returns `{ deployedAppRid }`. body: `parentFolderRid`, `displayName`. a duplicate name in the same folder returns 409. `server/test/deployed-app-create.test.ts` verifies the Compass record, subsequent GET and PostgreSQL configuration record; the full endpoint path is used for coverage discovery.
- `GET /deployed-apps/{rid}` and `/v2` return `{ rid, computationParameters: { type, computationParamsV1 }, runtimeParameters: { type, runtimeParamsV1 } }`. `computationParamsV1` carries `runtime`, `authMode`, `foundryDataAccess`, `expectedMaxResultSizeMb`, `forwarderSidecarResources`, `computeModuleInputsV2` / `computeModuleOutputsV2` (also mirrored as `inputs` / `outputs`), `securityScopes`, `externalSources`, `ontologyRid`, `target`, `foundryContainerizedApplication.{containers,volumes}` (also mirrored flat as `containers` / `volumes`) and `serverEndpointsSpec.specFileContents`. `runtimeParamsV1` carries the full `scalingConfig`, `maxAllowedDurationMinutes`, `backendGroupTerminationConfig`, `foundryServiceAccess` and `networkPolicies`.
- `PUT /deployed-apps/{rid}` merges a configuration. it accepts the same shape the GET returns, or the flat form the client builds. unknown fields are ignored. see "configuration wire shape" below.
- `POST /deployed-apps/{rid}/start` and `/stop` move the run state and add history entries.
- `GET /deployed-apps/{rid}/{branch}/status` returns `currentReplicaSet` and `targetReplicaSet`. `targetReplicaSet` is always null, since fossantir never performs a rolling upgrade, and the client shows an "Upgrading" tag and a second target panel whenever it is set. the stopped state has no `state` field, which the client treats as stopped.
- `GET /deployed-apps/{rid}/{branch}/{moduleId}/diagnostics` returns `{ replicas: [] }`.
- `POST /deployed-apps/running-paginated` lists modules with a current run. the page token is an offset.
- `GET /deployed-apps/{rid}/deployed-app-run-status` returns `STOPPED`, `RUNNING`, or `FAILED` when a replica's process exited with an error.
- `GET /deployed-apps/{rid}/`allowed-auth-modes` (admin-aware), `resource-profiles` (container resource configs), `client-id` (and `/v2`, 404 until configured), `{branch}/function-schemas`, `{branch}/candidate-backends` (container runtime availability), `{branch}/deployment-connection-info` (container images and active `runRid`).
- `PUT /deployed-apps/{rid}/{branch}/dev-mode` stores `automaticUpgradesUntil`. `POST /deployed-apps/{rid}/{branch}/history` and `replica-history/{runRid}` return paged history.
- `POST /deployed-apps/{rid}/permissions` stores or mints an oauth `clientId`. `PUT /deployed-apps/bulk`, `bulk/update`, `bulk/telemetry-info` (active run session and container telemetry rids) and `source-change` (increments config version) are served too.
- `GET /module-group-multiplexer/schemas?rid=<rid>` returns the schemas the running module posted to `/interactive-module/api/internal-query/schemas`, or `[]`. the functions tab runs `forEach` on the result, so the old `{}` stub threw. `GET /deployed-apps/{rid}/{branch}/function-schemas` returns the same list.
- `POST /module-group-multiplexer/jobs` and `/module-group-multiplexer/deployed-apps/jobs` enqueue an asynchronous module job and return `{ id }`; `GET /module-group-multiplexer/jobs/{jobId}/status` and `PUT /module-group-multiplexer/jobs/status/{v2,v3}` return Conjure union status (`queued`, `inProgress`, `succeeded`, `canceled`); `GET /module-group-multiplexer/jobs/{jobId}/result` and `PUT /module-group-multiplexer/jobs/result/{v2,v3}` stream the recorded result body; `DELETE /module-group-multiplexer/jobs/{jobId}`, `PUT /module-group-multiplexer/jobs/{jobId}/soft-cancel`, `DELETE /module-group-multiplexer/jobs` and `DELETE /module-group-multiplexer/jobs/v3` cancel jobs in `interactive-module`. `server/test/deployed-apps-operations.test.ts` dispatches the routes through the router and verifies queue, worker result and cancellation transitions. Jobs and results are in-memory and do not survive a restart; the request shapes are inferred because there is no captured body. r17 targeted probe and traced router tests verify all twelve asynchronous job operations under `deployedAppsApi`: worker results, isolated queues and cancellation transitions use shared `interactive-module` memory. The inventory's unhandled entries were stale probe verdicts, not missing handlers; regenerate extract, probe and build together after merges.
- `POST /module-group-multiplexer/deployed-apps/jobs/execute` and `/compute-modules/jobs/execute` run one function call on a running module. the paths come from `ModuleGroupMultiplexingService` in the bundles, but no screen calls them, so the body is our own: `{ deployedAppRid | computeModuleRid, queryType, query, timeoutMillis }`. the call queues a job for that module only, waits for the module to post its result, and returns the raw result body with the module's content type. a stopped module answers 409 `ModuleGroupMultiplexing:ComputeModuleNotRunning`, and a call that gets no result in time answers 504 `ModuleGroupMultiplexing:JobTimedOut`.
- `GET /interactive-module/api/internal-query/job`, `POST /interactive-module/api/internal-query/results/{jobId}` and `POST /interactive-module/api/internal-query/schemas` are implemented in `server/services/interactive-module.ts` for custom container clients. they require `Module-Auth-Token`, return the documented `computeModuleJobV1` envelope, accept octet-stream results, and store the latest schemas in memory.
- the old guessed `GET /deployedApplications` list and `/deployedApplications/{rid}` still answer, now from the real records.

unknown rids return the conjure error `DeployedAppsService:ComputeModuleNotFound` with 404, which the status poller in the client treats as "no module".

The multiplexer tests also check that jobs are isolated by module token, both submission routes carry the supplied query to the worker, results from each result API reflect worker computation, and cancelling a completed job removes its result.

## configuration wire shape

the client's `updateDeployedApp` payload was recovered from the compute-module bundle (webpack modules `778009` and `934791`) and confirmed against the configure tab's real PUT. the server accepts it verbatim and echoes it back on GET.

- a container is `{ name, image: { name, tagOrDigest: { type: "tag" | "digest", tag | digest }, imagePullMetadata: { type: "foundryArtifacts", foundryArtifacts: { artifactsRepoRid } } }, additionalConfig, telemetrySpec, validation }`. the client writes `artifactsRepoRid`; `artifactsRepositoryRid` is also accepted, since the graphql fragment spells it that way.
- `additionalConfig` is `{ env: [{ name, value }], resources, volumeMounts: [{ volumeName, mountPath }], commands, arguments, sharedMemory: { limit }, kubernetesReadinessProbe, kubernetesLivenessProbe }`. the graphql side renames `env` to `environmentVariables`.
- `resources` is a list of `{ request, limit, resourceType }` where `resourceType` is `{ type: "cpu", cpu: {} }`, `{ type: "memory", memory: {} }` or `{ type: "gpu", gpu: { vendor, type } }`. graphql splits the same values into `cpuResource`, `memoryResource` and `gpuResource`. gpu types are T4, V100, A10G, A16, A100, B200, B300, H100, H200, L4 and L40S.
- a probe is `{ type: "execProbe", execProbe: { command, timeoutSeconds } }` or `{ type: "httpProbe", httpProbe: { path, port, header: { name, value }, timeoutSeconds } }`. graphql returns them as `ContainerizedApplicationExecProbe` and `ContainerizedApplicationHttpProbe`.
- `telemetrySpec` is `{ logFormat: { type: "sls" | "plaintext" | "slsOrPlaintext" }, logOutputSource: { type: "stdout", stdout: { includeStderr } } | { type: "logFiles", logFiles: { directoryPath, filePathPatterns } } }`. graphql flattens `logFormat` to the `SLS` / `PLAINTEXT` / `SLS_OR_PLAINTEXT` enum and renames the file source to `directory`.
- a volume is `{ name, type }` where `type` is `{ type: "contentDirectory", contentDirectory: { files: { "<name>": { type: "plaintext", plaintext } } } }`, `{ type: "persistentVolume", persistentVolume: { storageSize } }` or `{ type: "emptyDirectory" }`. graphql turns the file map into a `[{ fileName, fileContent }]` list.
- `scalingConfig` is `{ minReplicas, maxReplicas, concurrencyLimit, scaleUpDelay, scaleDownDelay, scaleUpLoadThreshold, scaleDownLoadThreshold, timeBasedMinMaxReplicaOverrides }`. an override is `{ minReplicas, maxReplicas, days, timeRange: { zoneId, startInclusive: { hour, minute }, endExclusive: { hour, minute } } }`. graphql wraps the list in `timeBasedMinMaxReplicaOverrides.overrides` and returns null when it is empty.
- `backendGroupTerminationConfig` is `{ moduleUnresponsiveTerminationThreshold, runningModuleUnresponsiveThreshold, runningModuleResponsivenessPeriod }` over REST and the same three names suffixed with `Minutes` over graphql. the client's defaults are 10, 1 and 3.

## graphql

the compute-module screens read everything through the gateway. `deployedAppGraphql(rid)` builds the `DeployedApplication` object and `resourceMetadata(rid).resource` returns it for `deployed-app` resources. the gateway's synthesizer fills the fields the module does not set.

- `DeployedApplication`: `computationParameters` (auth mode, inputs, outputs, security scopes, containers), `runtimeParameters.scalingConfig`, `externalSources`, `availableAuthModes`, `defaultBranch` and `branch(name)` with `status`, `history(pageSize, pageToken)` and `jobSpec`.
- `jobSpec` is null until a container exists. the client disables Start with "specify the container that should be run" while it is null.
- the artifacts repository on a container always returns a `LocalArtifactsRepository` when a rid is stored. known rids use their resource name. dangling rids use the rid as the metadata name and set repository permissions to false, so the deployment specification keeps rendering instead of showing "Unknown repository".
- `defaultBranch.status` is null when stopped. a running module has `jobReport.status = RUNNING` and one `ACTIVE` replica set. `targetReplicaSet` stays null, because the client shows "Upgrading" whenever it is set.
- `updateDeployedApplicationConfiguration(rid, containers, authMode, inputsV2, outputsV2, securityScopes, scalingConfig)` is the wizard mutation. inputs look like `{ alias, input: { catalogBranch | stream | mediaSetBranch | objectTypeBranch | linkTypeBranch } }` and outputs like `{ alias, output: { catalogDataset | stream | mediaSet } }`. security scopes arrive wrapped in `build2ResourceWithAlias`.
- `modifyDeployedApplicationMagritteSourceImports(deployedApplicationRid, magritteSourcesToImport, magritteSourcesToRemoveImportOf)` keeps an imported or removed flag per source rid.
- `renameResource` renames a module, with the same duplicate-name rule as Compass.
- `recents(filter: { resourceTypes: [DEPLOYED_APPLICATION] })` lists opened modules through the shared view tracking.

## runtime

`server/lib/container-runtime.ts` picks a runtime with `FOSSANTIR_CONTAINER_RUNTIME` (`docker`, `bwrap`, `process` or `off`). without it the order is docker when `docker info` works, then bubblewrap, then the process fallback.

- docker: the image tar from the artifacts repository goes through `docker load`, then `docker run --rm --name fossantir-<pod>-<container>` with the configured env, volume mounts, `--memory`, `--cpus`, and `--add-host host.docker.internal:host-gateway`. a configured command replaces the entrypoint. stop runs `docker rm -f`. memory comes from `docker stats`, cpu is not sampled.
- bwrap: the image is unpacked into a rootfs and run in a bubblewrap sandbox with cgroup limits. linux only.
- process: the image is unpacked and its entrypoint is run on the host when the program is `bun`, `node`, `python3`, `python`, `sh` or `bash`. absolute paths in arguments and env that exist in the rootfs are rewritten to it, and volume mounts become symlinks. there is no isolation. any other entrypoint fails with `CreateContainerError`.

every runtime streams stdout and stderr into the replica's logs, which the diagnostics endpoint and graphql already return, and the replica phase comes from the real process: `RUNNING` while it lives, `FAILED` when it exits non zero.

each start issues a module token. the container gets `GET_JOB_URI`, `POST_RESULT_URI`, `POST_SCHEMA_URI`, `MODULE_AUTH_TOKEN` (a file path, `/etc/fossantir/module-auth-token`, mounted read only) and `FOSSANTIR_MODULE_AUTH_TOKEN` (the raw value). the job server answers only jobs queued for the module that owns the token. the base url is `FOSSANTIR_MODULE_ORIGIN`, or `http://127.0.0.1:$PORT`, with the host swapped to `host.docker.internal` under docker. stop and server shutdown revoke the token and kill the containers.

`server/test/compute-module-runtime.test.ts` runs a python worker on the process runtime and a busybox worker on docker, calls a function on each through the execute endpoint, checks logs, schemas, `FAILED` after a crash, and that the docker container is gone after stop.

## supervision

`server/lib/compute-module-pods.ts` runs a supervisor tick every second (`FOSSANTIR_POD_TICK_MS`).

- restart policy is always. an exited container shows `WAITING` / `CrashLoopBackOff` with the last exit code, and the replica phase is `FAILED`. it is relaunched after a backoff that starts at 10 seconds (`FOSSANTIR_RESTART_BACKOFF_MS`) and doubles per restart up to 5 minutes. logs from earlier attempts stay in the diagnostics, up to 500 lines.
- `kubernetesReadinessProbe` gates readiness. until it passes the container is `RUNNING` with reason `ContainersNotReady` and the replica phase is `PENDING`, which the client shows as `STARTING`. a container with no readiness probe is ready as soon as it starts.
- `kubernetesLivenessProbe` kills the container after 3 failures in a row and records reason `Unhealthy` with exit code 137, then the restart backoff applies.
- exec probes run through `docker exec` under docker, a second bwrap over the same rootfs under bubblewrap, and a host child process with the rootfs working directory under the process runtime. http probes hit `127.0.0.1:<port>` under the process runtime and the port docker publishes for each probe port under docker. bubblewrap runs with its own network namespace, so http probes are skipped there and count as passing.
- autoscaling uses the queued plus in-flight `jobs/execute` calls for the module. utilization is that load divided by `replicas * concurrencyLimit` (a missing limit counts as 1). at or above `scaleUpLoadThreshold` (default 0.75) for `scaleUpDelay` (default 0) one replica is added, up to `maxReplicas`. at or below `scaleDownLoadThreshold` (default 0.25) for `scaleDownDelay` (default 60 seconds) the newest replica is removed, down to `minReplicas`. delays accept seconds, `30s`/`1m`/`500ms` or ISO 8601 like `PT30S`. time based overrides are not applied yet.
- cpu and memory metrics: the process runtime reads cumulative cpu time and resident memory of the child from `ps`. docker integrates `docker stats` cpu percent over the sample interval. restart counts and readiness are reported as `kube_pod_container_status_restarts_total` and `kube_pod_container_status_ready`.

## limits

- the execute body shape is a guess, since no client screen calls it. function registration with the functions registry is not wired, so ontology functions cannot call a module yet.
- starting a module hands the run to the pod supervisor in `server/lib/compute-module-pods.ts`, which launches one pod per `minReplicas` and runs each container's docker-archive image from the artifacts repository under bubblewrap, with cgroup v2 limits when the host allows them. replica lists, container statuses, diagnostics and captured stdout and stderr logs come from those pods, and cpu and memory samples go to the telemetry service every 10 seconds. see `docs/services/contour-backend-multiplexer.md`.
- the sandbox only exists on Linux. on a host without `bwrap`, such as a macOS dev laptop, or with `FOSSANTIR_CONTAINER_RUNTIME=off`, every container reports `RuntimeUnavailable` in diagnostics and nothing executes. a container whose image has no matching artifact reports `ImagePullBackOff`.
- the sandbox unshares the network, so a module cannot serve `serverEndpointsSpec` endpoints or reach Foundry services from inside the container, and there is no autoscaling between `minReplicas` and `maxReplicas`.
- the wizard mutation `updateDeployedApplicationConfiguration` only takes `containers`, `authMode`, `inputsV2`, `outputsV2`, `securityScopes` and `scalingConfig`; that is the client's own schema. volumes, environment variables, probes and per-container resources are edited through the configure tab, which saves over the REST PUT instead.
