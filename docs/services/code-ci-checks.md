# code ci checks

`server/services/jemma.ts` runs real checks on a repository ref instead of returning one canned SUCCESS job. the check runners live in `server/lib/ci-checks.ts`.

## build request

`POST /jemma/api/builds` takes `repositoryRid`, optionally `ref` or `commitHash` (default HEAD), and `jobs` (also read from `jobSpecs` or `jobNames`). each job is `{ name, type }` or a bare name, where type is `Checks`, `Build` or `Test`. a bare name infers its type from the words test, build or check and falls back to `Checks`. with no jobs the build gets one `build-job` of type `Build`. the files come from `filesAt` in `server/lib/code-repo.ts`. the request returns at once with `buildStatus: RUNNING` and every job in `WAITING_FOR_RESOURCES`. an in-process queue runs two builds at a time and the jobs of one build in order. pass `?wait=true` to get the final status in the response, which the tests use.

`POST /builds/<buildRid>/abort` drops a queued build or kills the process group of the running job through an `AbortSignal`, then marks every unfinished job and the build `CANCELED`. jobs left unfinished by a restart load as `CANCELED`.

## job types

- `Checks`: python-syntax, json-validity, yaml-validity and lint steps.
- `Build`: python-syntax, json-validity and yaml-validity.
- `Test`: runs the command from `.fossantir-ci.yml`, or succeeds with a "no test command configured" log.

python syntax runs `python3 -m py_compile` in a scratch directory. lint flags trailing whitespace per line and files above `maxFileBytes` (default 1 MiB). every subprocess uses `Bun.spawn` with a kill timeout and a scrubbed environment, and runs inside a bubblewrap sandbox (`server/lib/sandbox.ts`) with no network, a read-only system runtime and the throwaway scratch directory bound as `/workspace`. without bubblewrap the steps fail instead of running on the host.

## .fossantir-ci.yml

```yaml
test: bun test
maxFileBytes: 500000
```

or `test: { command: "...", timeout: 120 }` with the timeout in seconds, capped at 300. the default is 60.

## results

a job is FAILED when any step is FAILED, and a build is FAILED when any job is. steps are `{ name, stepStatus }` on the wire. `BuildService.getJobStepLogs` is served by `GET /builds/<jobRid>/<stepIndex>/logs` as `application/octet-stream`; the bytes come from the requested executed step, and an index past the last step returns all step logs joined. `server/test/jemma.test.ts` creates and waits for a build, resolves its generated job, and asserts the executed step's exact log text. A traced run records shared Jemma state on the successful log read. `code-scan-report` returns the step issues as `{ path, line, message }`. jobs persist under the `jemma/jobs` key through `persistent-state`. builds created before this change get a synthesized single job.

`GET /builds/graph` filters by `repositoryRid`, `ref` (short and full ref names match) and `commitHash`, and returns every job of each page of builds. `GET /builds/latest?repositoryRid=&ref=` returns the newest matching build summary.

## graphql

`ciBuilds` on `GitBranch` and `GitTag` in the gateway lists the jemma builds whose `ref` matches the branch or tag name, newest first, as `CiBuild` with `rid`, `status`, `startedAt`, `finishedAt` and `jobs`. statuses map `SUCCESS` to `SUCCEEDED`, the other values pass through, matching the client enum (`SUCCEEDED`, `FAILED`, `CANCELED`, `RUNNING`, `WAITING_FOR_RESOURCES`). each `CiJob` carries `type`, `status`, `steps`, `commit`, `ref`, `repository` and `ciBuild`. `checkResults` on a branch wraps the jobs of the newest build. `ChecksPageGetBuildsQuery` and `BranchListItemQuery` read these.

## not covered

the build request and job shapes are inferred, the client bundles were not found to constrain them. the queue lives in memory, nothing triggers a build on push, and the CiJob `type` strings are guesses.
