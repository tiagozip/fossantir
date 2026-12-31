# models registry

`server/services/models-registry.ts` owns `/models/api/model`, the branch aware ModelService. `POST /models/api/model/v2` handles the client's `createModelV2` `byParentRidName` request by creating a model and a matching Compass resource. Legacy `ModelV2Service` calls with no `type` fall through to `models.ts` along with `/v3`, `/variant`, `/variants`, `/config` and `/version`; the unsupported `byPath` creation alternative returns an argument error rather than silently creating in the wrong folder.

## endpoints

- `POST /model` and `POST /model/v2` (`byParentRidName`) create a model with a `ri.models.main.model.` rid. `createModelV2` also adds the model to the Compass folder and rejects duplicate names in that folder with `Models:ResourceNameAlreadyExists`.
- `GET` and `DELETE /model/{modelRid}`. Delete also drops the versions and the Compass resource. Unknown `ri.` resource identifiers return 404.
- `PUT /model/{modelRid}/resolved-branch` accepts `branch` or a prioritized `branches` array and returns `branch`, `versionRid` and `modelVersionRidAndBranch` for the first branch with a version.
- `POST /model/{modelRid}/source` stores `modelCreationSource` and answers 204.
- `POST /model/{modelRid}/versions` and `/versionFromReference` create a version on `branch` with a generated semver, returning the version and `{modelVersion}` for client destructuring. A copied version inherits the source branch by default, and adapter-reference calls with no top-level `branch` fall back to the branch inside the client's `modelAdapterReference.registeredAdapter` union member, each getting a fresh semver on the destination branch unless one is explicitly provided.
- `GET /model/{modelRid}/versions`, `GET .../branch/{branch}/versions` with `pageToken` and `pageSize`, ordered newest first even when created in the same millisecond.
- `GET` and `POST /model/{modelRid}/versions/{versionRid}` read a version or set its stage.
- `POST /model/promote/{sourceVersionRid}/model/{targetModelRid}/branch/{targetBranch}` copies a version to another model with a fresh semver on the target branch.
- `POST /model/versions/batch` returns `{modelVersions: {rid: version}}`.
- `PUT /model/model-version-search` finds a version by `modelRid`, `branch` and `semver`.
- Environment, conda solve results, container config, artifact files and layer blobs are read from version metadata. Binary fields accept strings or `{base64}` and layers are keyed by Docker name then digest.
- LMS eligibility and MICE compatibility are derived from whether both a container configuration and artifact file exist. Build status reads the version's `miceBuildStatus`, defaulting to `NOT_STARTED` when no build has been recorded.
- `PUT /model/{versionRid}/usage` finds versions created with `referenceVersionRid`, optionally filtered by `modelRid`.

## verification

`server/test/models-registry.test.ts` dispatches every route under `/models/api/model`: it creates models via `/model/v2`, checks Compass and PostgreSQL persistence, verifies legacy variant fallthrough, creates and paginates branch versions, stages and promotes versions, resolves branches, stores creation sources, copies versions from a reference, reads binary and environment metadata, computes MICE compatibility and LMS eligibility, searches versions and usages, and deletes models. The traced run records PostgreSQL writes, shared memory reads and input-dependent compute across all 25 `ModelService` operations. The saved inventory misses 14 `{modelRid}`-rooted operations. A fresh targeted extract, probe and build resolves all 14 to `models` and reports them handled, tested, live and verified. The deletion regression checks that Postgres removes the original versions but keeps the version promoted to a different model.

## inferred shapes

`createModelV2`, `resolveModelBranch`, `setModelCreationSource` and `createModelVersionFromAdapterReference` were aligned with the client calls in `bundles/frontend/`. The remaining version fields (`rid`, `modelRid`, `branch`, `semver` and `stage`) are our representation.
