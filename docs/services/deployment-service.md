# Deployment service

The client has two distinct sets of `DeploymentService` operations, both resolved by the `eddieApi` and `foundryContainerServiceApi` clients in this corpus.

## Pipeline deployments

`server/services/eddie.ts` implements the `/deployment/...` operations below `/eddie/api`. They reuse Pipeline Builder's persisted pipelines, sandboxes, version snapshots and the real `deployOutputs` build execution:

- deployability checks reject a stale version, an archived sandbox or an unknown build selection as `{type: "notDeployable", notDeployable: {errors, supportedStateOverrides}}`. The deploy panel calls `errors.find` and reads `supportedStateOverrides`, so both fields are always present;
- `targetsRequiredToBuild` lists only outputs that are not datasets. A listed output cannot be deselected in the panel, and a dataset output can be deployed without a build;
- `deploy` answers the bare result union and `deploy-v2` answers `{versionId, result}`. The client reads `type` from the first and `result.type` from the second;
- both accept `targetBuildSelection`, one of `all`, `none` or `jobGroupings: {jobGroupings, ungroupedTargets}`. Outputs outside the selection are deployed with the status `NOT_BUILT`, and an unknown id returns 400;
- `acknowledge`, current changes, current deployment, target statuses, deployment batch reads and cancellation all read or update that persisted deployment state.

Target statuses cover every dataset output of the requested version. An output that was never deployed is `notDeployed`. A deployed one carries `outputDatasetStatus: {datasetRid, jobSpecLogicStatus, buildStatus}`, where the logic status is `upToDate` when the deployed transforms and target equal those of the requested version, and `buildStatus.batch.lastSuccessfulBuild` has its own logic status. `includeWorkState` is ignored: statuses compare saved versions only.

`POST /pipelines-v2/resolve-job-groupings` returns the `userDefined` and `backendDefault` unions the output selector filters on.

Current changes are computed from the deployed and head snapshots with the existing pipeline diff engine. Response unions are inferred from client branches such as `result.type === "failed"` and `deployment.status.type === "succeeded"`.

## Workspace deployments

`server/services/code-workspaces.ts` implements `/deployments/{deploymentRid}` below `/foundry-container-service/api`. Get/delete, pause, session get/update, latest startup event, live deployments, feature flags, lineage, repository backing refresh and path statuses all derive from and update the existing persisted workspace deployment/container store. Pause also prevents further proxy access. Backing refresh reuses the artifacts repository store and path statuses reuse the code repository store.

`server/test/deployment-service.test.ts` exercises all 23 listed operations with write/readback or meaningful computed assertions. A traced run on 2026-11-28 confirmed PostgreSQL or shared deployment-store work for every operation. Path statuses test both an existing committed notebook and a missing path. Missing deployments use the client-known `Compass:NotFound` error so operation probing can distinguish them from an unknown route. Existing Eddie and code workspace suites cover compatibility.

The lifecycle test also checks that cancellation is persisted and deleting a workspace deployment removes access to its session.

## r16 recheck

A 2026-11-29 probe through `dispatch` resolved all 24 `DeploymentService` operations and `POST /batch/descriptions` to real handlers; the checked-in `operations.json` still lists them as unresolved from before the path-based endpoint mapping, so the next regeneration should score them. A third test covers the failure and filter paths: a stale `currentVersionId` on deploy returns 409 and leaves no deployment, `changes/current` diffs the deployed version against a newer head, `check-deployable` rejects the stale version while `check-proposed-deployable` accepts the head, `deployments` and `deployments/v2` filter by `deploymentIds`, target statuses are per version, and unknown sandboxes or deployments return 404.
