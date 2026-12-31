# jemma

`jemmaApi` maps to `/jemma/api`. the `BuildService` table is in bundle `fdad6ed22f9421020af06aab66084cb4d0a810870223dad3a39fd875216977d5.js`.

the module handles all eight recovered routes:

- `GET /builds/graph`, with repositoryRid, ref and commitHash filters.
- `POST /builds/batch/status-report`.
- `POST /builds/batch/builds-for-jobs`.
- `GET /builds/{buildRid}/full-summary`.
- `GET /builds/{jobRid}/{stepNumber}/logs`.
- `GET /builds/{jobRid}/code-scan-report`.
- `POST /builds`.
- `POST /builds/{buildRid}/abort`.

builds, jobs and statuses persist in Postgres KV through the existing persistent maps. the queued CI executor runs repository checks and stores each step's output. summaries expose `build`, `buildStatus`, `allJobs`, and `allJobStatusReports`, which the monitored-items client reads. abort cancels queued or running checks. unfinished jobs become CANCELED on restart.

graph pages use `{values, jobs, jobStatus, nextPageToken}`, newest build first, and support pagination via `startBuildRid`, `pageToken` and `pageSize`. `jobStatus` maps each job rid to a plain status string. status batch responses are `{buildStatusReports: {[buildRid]: {buildStatus, jobStatusReports: {[jobRid]: {jobStatus, jobCustomMetadata}}}}}` and omit unknown ids. `allJobStatusReports` in a summary uses the same job report. the client enum spells success `SUCCEEDED`, so responses translate the stored `SUCCESS`, except `/tests/{jobRid}`. `builds-for-jobs` accepts `{jobRids}` and returns `{buildRidsByJobRid}`, mapping each known job to its owning build RID as consumed by the client. those response shapes and the creation response are inferred local defaults; no captured Jemma response exists. log requests return the requested CI step's stored log as an octet-stream, or 404 for an unknown job or step. status reports resolve requested build IDs against the current job statuses. unknown build summaries and abort requests return `BuildService:BuildNotFound`. both use Conjure NOT_FOUND errors and HTTP 404.

validation in `server/test/jemma.test.ts` covers creation, job-to-build lookup and stored CI step log reads, including successful operation tracing. no browser rendering was verified.

the job tracker (`/workspace/job-tracker`) does not use this service. its bundle has no `jemmaApi` or `/jemma/api` reference, and its builds, logs and schedule attribution come from `job-tracker`, `build2` and `scheduler`. see `docs/data/job-tracker.md`.

## security

`SecurityService` maps to `/jemma/api/security`, in `server/services/jemma-security.ts` with the logic in `server/lib/code-security.ts`. the contract is in bundle `ebf4c9e405954f0713741209eaacd3cc19de01dbcc9c9853ad913318cc76a2ba.js`. every route needs a `code-repository` resource and answers `Default:NotFound` otherwise.

- `GET /security/is-migration-started` reads the persisted security-modes map and reports whether any repository has begun adopting enforcement. It is false on a new database and becomes true after an enforced-mode write.
- `GET /{repositoryRid}/mode` returns the persisted mode, `UNSET_MODE` until one is set. modes live in kv namespace `jemma`, key `security-modes`, and are dropped when the repository is deleted.
- `PUT /{repositoryRid}/enforced-mode` takes a bare mode string (`INSECURE_MODE`, `INPUT_SECURE_MODE`, `PROJECT_RESTRICTED_MODE`, `SECURE_MODE`). `UNSET_MODE` and unknown values are 400 `Default:InvalidArgument`. only an admin or the repository creator may set it (403 `Default:PermissionDenied`), and a mode the default branch already violates is 409 `Default:Conflict`.
- `GET /{repositoryRid}/{refName}/summary` returns `{inputsOutsideProject: {[rid]: {hasPermissionToImport, codeFilePaths}}, outputsOutsideProject: {[rid]: codeFilePaths}, paths: {[rid]: path}}`.
- `GET /{repositoryRid}/recent-branches/summary` returns the same summary for up to ten branches, keyed by branch name.
- `GET /{repositoryRid}/enforceable-mode-by-branch?branches=` returns, per requested branch, the strictest mode the branch already satisfies.
- `GET /{repositoryRid}/should-prompt-to-enforce` is true while the repository sits in a project and has not been set to `INSECURE_MODE`. it is the flag that makes the editor fetch the master summary and show the banner.

summaries are computed, not stubbed. the repository's project is the nearest `compass-project` ancestor. at the requested ref every file is scanned for `Input("...")` and `Output("...")` literals, either a compass path (a leading `/Foundry` is ignored) or a resource rid. a target that resolves to a resource outside the project is reported. an input is not reported when it has been imported into the project through `/compass/api/projects/imports/{project}/import`. paths that do not resolve, and arguments that are not string literals, are not seen, so a transform that builds its dataset path at runtime escapes the scan.

enforcement: `POST /stemma-work-state/api/work-states/{rid}/push` computes the violations the pushed head would add compared with the branch it updates, using the stored mode. `POST /stemma/api/repositories/{rid}/refs` checks branches created directly against the base repository. inputs count in `INPUT_SECURE_MODE` and `SECURE_MODE`, outputs in `PROJECT_RESTRICTED_MODE` and `SECURE_MODE`. a push that adds one answers `{result: "REJECTED_OTHER_REASON", message}` and leaves the branch untouched, which the editor shows as "Commit failed". direct branch creation that violates scope returns a 400 Bad Request. violations already on a branch do not block later pushes. `hasPermissionToImport` is true for every reported input, because compass does not model per-resource view rights locally.

`server/test/code-security.test.ts` calls all seven operations through their complete `/security/...` Conjure paths and asserts persisted mode transitions, computed branch summaries and enforcement decisions. Tracing records PostgreSQL, repository-memory or code-repository computation for every successful operation.

browser check: a repository in its own project, with a branch that reads a dataset from another project and mode `INPUT_SECURE_MODE`, shows "This branch's inputs do not comply with the project scope rules enforced by this repository." on `/workspace/code/repos/{rid}/contents/refs%2Fheads%2F{branch}`. the master summary banner and the import button were not exercised in the browser.

