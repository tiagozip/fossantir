# code repositories

the original branch verification below used `/workspace/code` on port 5204 and the unmodified authoring client. the port uses the current main checkout's shells and chunk loader.

## repository list

`server/data/code-queries.json` contains the code app's missing persisted operations and their fragment dependencies, extracted from the authoring bundles. the GraphQL gateway and fragment reader load these definitions alongside the shared manifests. existing shared definitions stay unchanged.

`RepositoriesListAllRepos`, `RepositoriesListRecentRepos`, and `RepositoriesListFavoriteRepos` return resource metadata for repository resources. `STEMMA_REPOSITORY` is an alias for the store's `CODE_REPOSITORY` type. short search terms use `nameStartsWith`; longer terms use `nameOrDisplayNameContains`. favorites use the existing shared favorite mutations.

`stemmaRepository` resolves the real resource rid and metadata. its default branch and branch list use `GitBranch`, and commits use `GitCommit`. these names matter because the client selects fields through typed fragments. pull-request collections contain no records.

verified in headless Chromium: the all-repositories list renders demo-transforms, favoriting it includes it in Favorites, name filtering hides it for zz and restores it for demo, and the pull-request list shows its empty state.

## repository reads

- `GET /stemma/api/repos/{rid}/head` returns `commitish` and `commitHash`. the client reads `commitish` to select the default branch.
- `GET /stemma/api/repos/{rid}/branches` and `/v2/branches` return records with `name` and `commitHash`.
- `GET /stemma/api/repos/{rid}/resolve/{ref}` returns `peeledCommitHash` alongside the reference and hash.
- `GET /stemma/api/repos/{rid}/paths/contents/{path}` returns file metadata and base64 `fileContents`, or a directory with `directoryContents`. the recursive directory array includes intermediate directories. file data comes from the authoring seed rather than a separate empty Stemma store.
- `GET /stemma/api/repos/{rid}/settings` supplies the initial repository settings. `/fallbacks` returns an empty map.
- commit-check matching accepts slash-containing refs after the server decodes the request path.
- the pull-request service returns arrays for enabled checks and protected branches, and `{ mergeModeStates: [] }` for merge-mode settings.
- `GET /repository-bootstrapper/api/templates` returns `{ parentTemplates: [], childTemplates: [] }`, and the repository's `taskRunnerEnabled` endpoint returns false.
- `GET /jemma/api/builds/graph` includes `jobs` and `jobStatus`; the authoring client filters the jobs array while loading checks.
- `POST /monocle/api/table/repo` returns `{ rids: [] }` because no transforms have executed.
- `GET` and `PUT /code/api/settings` read and replace in-memory user settings.

## work states

`GET /stemma-work-state/api/repos/{rid}/work-states/{branch}` returns a stable work-state rid, repositoryRid and branch. work-state path reads start with a copy of the repository's seeded files. status returns the current version and added, modified, deleted and renamed file collections derived from that draft. recent-user lookup returns `{ recentUsers: {} }`. `POST /code/api/syncStatus` reports the shared repository view as in sync.

`POST /work-states/{rid}/paths/contents` accepts an array of paths and returns `{ pathContents: [...] }`. the editor uses this batch endpoint when opening file tabs.

`POST /work-states/{rid}/paths/files/{path}` saves a plain-text draft file. `POST /work-states/{rid}/paths/bulkFiles` accepts `{ files: [{ path, base64Contents }] }` and validates the whole batch before writing. `DELETE /work-states/{rid}/paths/contents/{path}` deletes a draft file or subtree. drafts do not modify committed repository files. paths the client never calls return HTTP 501 `Stemma:WorkStateOperationNotImplemented`; every work-state operation in the client bundle is handled.

verified in the browser: expanded the Python source tree and opened flights.py, created swarm-demo.py through the new-file dialog, typed into Monaco, and reloaded the page. the saved text remained. draft data and user settings are in memory and reset when the server restarts.

`server/test/code-workstate.test.ts` checks draft isolation, single and bulk saves, batch reads, deletion, atomic rejection of invalid paths and intermediate directory metadata.

## remaining work

`POST /jemma/api/builds` always fakes a single generic `build-job`/`SUCCESS` response regardless of the requested job's `name` and `type` (for example a `Checks` job request from the Build panel's "Retrigger build" link gets back a job literally named `build-job`), and it never executes the repository's committed Python or Java source. confirmed concretely: triggering a build repeatedly on the seeded `demo-transforms` repository's `flights.py` transform (which declares `Output("/Foundry/Home/Demo Project/datasets/flights_clean")`) never creates a `flights_clean` dataset in compass. the Checks tab also always shows "No checks to display" because the `ciBuilds` field on `GitBranch` and `GitTag` in the GraphQL gateway is hardcoded to an empty page and `checkResults` has no resolver at all; a real implementation needs both a runner that executes transform code and a `ciBuilds`/`checkResults` resolver backed by its results. see `docs/services/jemma.md` and `docs/data/build2.md` for the build and job-graph plumbing that a real runner would plug into.

branch mutations and execution are not implemented end to end. repository creation supports the built-in Empty repository template; other bootstrap templates remain unavailable. the comments websocket still needs a handler. the code-assist workspace is covered in `docs/services/code-assist-proxy.md`. `POST /code/api/security/gitToken`, `/code/api/extension/*`, and `/code/api/local-dev-access/*` serve the Work Locally modal, including the local development token gate under `GET /code/api/local-dev-access/refresh-token/{repositoryRid}`. security summaries and project scope enforcement are real, see `docs/services/jemma.md`. Branches renders master as the default branch; Checks and Tags render empty lists. repository-level pull-request lists render their filters and empty state. the code-specific resource response suppresses a synthesized Marketplace installation for the local seed.

## settings and secondary tabs

missing operations for Branches, Checks, Tags, Settings and the Spark and Libraries panes are included in the code query definitions. the code-specific `ArtifactsRepositoryFragment` has a separate name because the shared manifest already uses that name for an unrelated container-image type.

repository settings support `POST /stemma/api/repos/{rid}/settings/{setting}` for the boolean preferences and the PATH/RID dataset display mode. unknown settings and invalid values return 400. values remain scoped to the repository in memory. the browser retained Disable automatic commit messages after a page reload. the vertical ruler preference also survived a browser reload.

`GET /repository-bootstrapper/api/repos/{rid}/pythonLibraries` returns `{ libraryNames: [] }`; the client checks this array for foundry_ml. there are no configured Spark profiles or backing artifact repositories, so their read collections are empty. backing repository management remains unavailable.

Preferences, Branches, Repository, Spark, Libraries and Project scope were opened during the browser pass. the security summary and project scope enforcement are computed from the code (`docs/services/jemma.md`), so an empty result there means the scan found nothing, though runtime-built dataset paths are invisible to it.

validation: Biome and four Bun tests pass. screenshots captured the repository list, the seeded Python file, a newly saved draft after reload, and the repository settings after reload.

## repository creation and commits

`resourceMetadata.childNameValid(name)` checks sibling names in a real folder. the wizard treated a missing value as permission denied. the added code-templates query definitions supply the destination folder and project.

`POST /stemma/api/repos` accepts the client's `{ path }` request, resolves the parent folder, rejects duplicate names and creates an empty repository. only demo-transforms receives the seeded Python files. `POST /stemma-work-state/api/repos` creates the default branch work state.

`POST /work-states/{rid}/commit` accepts `commitMessage` and `filePatterns`, snapshots the named files and returns `{ gitStatus }` with a new version hash. exact file paths and `*` are supported. unselected draft files remain uncommitted. `POST /work-states/{rid}/push` publishes the snapshot to the repository and returns `{ result: "OK", gitStatus }`, or `UP_TO_DATE` with no pending commit. HEAD and commit lists read the published history. this is an in-memory implementation with a single master branch, not a Git server. restart discards repositories, drafts, history and settings.

headless browser verification created swarm-empty through the wizard, ran its initial empty commit and push, and opened its empty editor. `/tmp/code-new-repository.png` records the result. the code-assist workspace now starts with no endpoints, so the editor shows "Workspace connected" and no language server runs. see `docs/services/code-assist-proxy.md`.

backend tests also check that a push publishes selected files while leaving an unselected draft unpublished.

the browser also committed swarm-demo.py through the source-control pane. the client called commit and push, then showed no uncommitted changes. a separate repository contents request returned the exact saved text. `/tmp/code-published.png` records the editor after publication.

## port to current main

ported the missing `swarm/code` handlers and query definitions. the gateway keeps main's shared mutable persisted-query manifest, admin resolvers and folder-name validation. code definitions also load into the fragment reader. no duplicate resolver declarations were added.

`bun test server/test` passed all 284 tests, and `npx biome lint` passed for every changed TypeScript and JSON file. headless Playwright used `chromium.launch()` on port 5444. the code landing page and its All list rendered with `demo-transforms` and no console errors after the port. no Foundry requests were allowed.

`docs/todo.md` had no separate code-port item to remove. its general branch-merge item still covers other branches.

## empty template initialization

fixed the creation loop on port 5523. the built-in Empty repository template in `b0ba1a41...js` calls Stemma create, head, work-state create, empty commit and push. it does not call the bootstrap endpoint. initialization succeeded, but the editor returned to the template wizard because `/stemma/api/repos/{rid}/head` lacked `peeledCommitHash`.

module 589003 in `ebf4c9e...js` checks `head.peeledCommitHash` to identify an uninitialized repository. the head handler now supplies the published hash after a push, including an empty initial commit. new repositories omit it until publication; the seeded repository resolves its existing files.

`scripts/code/verify.cjs` uses headless Playwright on port 5523 to create through the default template, open the editor, create and edit hello.txt, commit through the source-control pane, compare the published contents and reopen the file after reload. the run passed with no errors beyond the existing code-assist workspace 501 and comments websocket failures. these remain in `docs/todo.md`. the work-state regression test checks that the resolved head appears only after the empty initial commit is pushed. repositories still reset when the server restarts.

## history, blame and revert

`GET /stemma-work-state/api/work-states/commits/{unreachable}..{reachable}` takes `rid:ref` operands, where the rid is a repository or a work state. it returns `{ values, nextPageToken }` newest first, honouring `path` and `rangeMax`. a work-state operand also sees its unpushed commits.

`GET /work-states/{rid}/blame/{path}` returns `{ blameRows: [{ commit, rawText }] }`, one row per line, attributed by a line-level diff walk through the history. lines that differ from the work-state head carry the dirty marker (hash of zeros, author `ptdocker`, message "dirty working state"). an unknown path is 404 `Default:NotFound`. `GET /stemma/api/repos/{rid}/blame/{path}?commitish=` gives the same for published history.

`POST /work-states/{rid}/revert` with `{ commitish }` three-way reverts the commit onto the work-state head and records a pending "Revert ..." commit. it returns `{ revertStatus, revertSuccessful, revertConflictFiles, gitStatus }` where the status is `REVERTED`, `ALREADY_REVERTED`, `FAILED` or `CONFLICTING`. uncommitted changes give 409 `Stemma:UncommittedChanges`, an unknown commitish 404 `Stemma:RefNotFound`. the response shape is inferred; the bundle was not seen reading more than these fields.

`server/test/code-workstate.test.ts` covers the log ranges and path filter, committed and dirty blame, published blame, revert and the dirty and unknown-ref rejections. the code editor was opened on `demo-transforms/flights.py` in headless chromium and requested blame and history with 200 responses and no page errors.
