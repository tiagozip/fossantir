# stemma

service key `stemmaApi`, prefix `/stemma/api`, file `server/services/stemma.ts`. stemma backs code repositories. the only bundle that calls it is the external agent source viewer (the conjure class is `tnI` in bundle `fdad6ed2...`), so the contract below comes from that client code and from foundry's conjure naming. the other stemma keys (`stemmaGit`, `stemmaPullRequestApi`, `stemmaWorkStateApi`) have different prefixes and are not covered.

repos are the entries of `store.resources` with `type: "code-repository"`. the seed has none, so the list is empty until one is created with `POST /repos`, which pushes a resource into the store.

## endpoints

- `GET /repos` returns an array of repositories.
- `POST /repos` takes `{ name, description?, parentRid? }`, creates a repository and returns it.
- `GET /repos/{rid}` returns one repository, 404 with a conjure error body when unknown.
- `DELETE /repos/{rid}` removes it, returns 204.
- `GET /repos/{rid}/forks` returns `[]` (the UI doesn't expose repository forking).
- `GET /repos/{rid}/branchStatus` returns the head commit of every branch, keyed by full ref name. The code repositories app reads `committer.date` and offers to propose changes for a branch pushed in the last hour. A branch without commits is left out.
- `GET /repos/{rid}/blame/{path}` returns `{ blameRows }` or 204.
- `POST /repos` takes `{ name, path?, description?, parentRid?, parent? }`, creates an empty repository without seeding files.
- `GET /stemma/git/*` returns 501 Not Implemented because the Git HTTP server is not implemented and Conjure is used instead of `git clone`.

## repository contents

Repository content endpoints read the existing commit and ref store. Search returns matching paths or `{ results: [{ filePath, matches: [{ lineNumber, lineContent, matchStart, matchEnd }] }] }`, filtered by ref and requested prefix/extension. Branch and tag v2 lists provide `values` and `nextPageToken`; path metadata and trees reflect the chosen commit. Batch resolve and head lookups return maps, while bulk contents return a gzip-compressed tar archive over `application/octet-stream`. Batch and bulk shapes are inferred rather than captured.

The contents test also creates two commits and verifies `/repos/commits/{gitRevRange}` excludes the base commit and filters by path, and `/repos/v2/diff/{gitRevPair}` identifies the modified file. Revision pairs use `repositoryRid:commitish..repositoryRid:commitish`, as built by the client. All thirteen RepositoryContentsService operations are exercised against committed files and real refs in `server/test/stemma-contents.test.ts`. The r13 verification makes operation paths explicit for the coverage scanner and confirms shared repository-state activity for all eleven assigned content operations, including file, directory and missing-path metadata. No canned metadata handler replacement was needed: it already derives metadata from `filesAt` through `codePathContents`.

## commit and required checks

Required check names are stored per repository and branch. PUT and DELETE on `/repos/{rid}/branches/{branch}/checks/required` add and remove names from a JSON array; GET reads them. `/repos/{rid}/checks/required` returns the branch map and POST `/repos/{rid}/batch/checks/required` accepts branch names and returns their lists. Commit check results are stored by resolved hash, keyed by name, and can be read by branch, tag or hash. `/checks/known` lists recorded names. POST `/repos/checks/batch` accepts a map from repository rid to commitish arrays. These batch shapes are inferred; no captured responses exist.

`server/test/stemma-checks.test.ts` verifies all eight CheckService operations by writing required names and commit results, reading them back, removing a name, resolving a branch to its commit, and filtering results by check name. The operation tracer confirms PostgreSQL writes and shared repository-state reads.

## fallback branches

`GET /repos/{rid}/fallbacks` returns `{ [branch]: { names: string[] } }`. `PUT /repos/{rid}/fallbacks` merges per-branch fallback lists and removes branches sent with an empty `names` list. `GET` and `PUT /repos/{rid}/branches/{branch}/fallbacks` read or replace a single branch's `{ names }` list. The four `FallbackService` bridge calls use `/stemma/api`; encoded `refs/heads/feature/dev` is normalized to `feature/dev`. `server/test/stemma-fallbacks.test.ts` exercises all four through the router and checks the persisted repository setting; traced GETs read shared repository state and PUTs write PostgreSQL.

## repository settings

`GET /repos/{rid}/settings` reads the repository settings. The eight settings endpoints (`datasetDisplayMode`, `deleteBranchWhenMergedByDefault`, `requireCommitMessage`, `setAllowBetaOsdkTemplateGenerators`, `setDisplayValidateMarketplaceBlockVersionButton`, `setMergeWhenReadyByDefault`, `setTagOnlyProtectedBranches` and `upgradePrAutoMergeEnabled`) accept a JSON string (`PATH` or `RID`) for `datasetDisplayMode` or a JSON boolean for the other settings, and return 204. Settings persist in the existing `code_repo_meta` store and are verified by `server/test/stemma-settings.test.ts`. Invalid values return 400.

## inferred repository shape

`{ rid, name, description, defaultBranch: "refs/heads/master", createdBy, createdAt, updatedAt, forkedFrom: null, archived: false }`. the bundle never reads these fields, so this is a guess to be reworked once a screen (code repositories app) reads them.


