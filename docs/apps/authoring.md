# authoring (code workspace)

service key `authoringApi`, prefix `/code/api`, files `server/services/authoring.ts` and `server/services/code-local-dev-access.ts`.

## conjure services

the authoring bundles (`ebf4c9e405954f07`, `059513698b6349b6`, `00fc584ca9f58ba1`, `e402ce6947a592a0`) bind eight Conjure services to `authoringApi` (`/code/api`):

- **`StatusService`**:
  - `POST /status`: `{ status: "READY", defaultBranchStatus: "IN_SYNC", remoteBranchStatus: "IN_SYNC" }`.
  - `POST /syncStatus`: compares the repository's branch and default branch heads against the active work state (`localHead`) and returns `{ defaultBranchStatus, remoteBranchStatus }` (`"IN_SYNC"` or `"OUT_OF_SYNC"`).
- **`UserSettingsService`**:
  - `GET /settings`, `PUT /settings`: reads and merges user editor preferences (`syntaxTheme`, `showVerticalRuler`, `showLineBlame`, `shouldRenderWhitespace`, `vimMode`, `aipFeatures`).
- **`SecurityService`**:
  - `POST /security/gitToken`: returns `{ gitToken }` for cloning and local development.
  - `POST /security/superRepoToken`: returns `{ gitToken }` for super-repo access.
  - `POST /security/token/store`, `POST /security/token/store/projects`, `POST /security/token/retrieve`: stores and retrieves local development tokens keyed by secret.
- **`LocalExtensionService`**:
  - `GET /extension`: serves the VS Code extension `.vsix` payload (`application/octet-stream`).
  - `GET /extension/latest-version`, `GET /extension/version`: `{ version: "0.24.0", latestVersion: "0.24.0" }`.
  - `POST /extension/is-supported`, `GET /extension/supported/{version}`: `{ isSupported: true, supported: true }`.
  - `GET /extension/install-bat`, `GET /extension/install-script`: platform CLI install scripts.
- **`LocalDevAccessService`** (`server/services/code-local-dev-access.ts`):
  - `GET /local-dev-access/refresh-token/{repositoryRid}`
  - `GET /local-dev-access/preview/{repositoryRid}`
  - `GET /local-dev-access/extension/{repositoryRid}`
  - `GET /local-dev-access/palantir-mcp`, `GET /local-dev-access/palantir-mcp/v2`
  - returns `{ type: "allowed", allowed: {} }`.
- **`LmsTokenService`**:
  - `POST /lms-token`: returns a token string for LMS template substitution.
- **`DatasetsInfoService`**:
  - `POST /datasets-info/directly-affected-datasets`
  - `POST /datasets-info/immediate-downstream-datasets`
  - `POST /datasets-info/affected-intermediate-datasets`
  - `POST /datasets-info/repository-outputs`
  - returns `{ datasets: [] }`.
- **`AuthoringBranchService`**:
  - `PUT /branching/check-global-branchable`: `{ isBranchable: true }`.
  - `POST /branching/{repositoryRid}/create-branch`: creates a branch in `code-repo` and returns `{ repositoryRid, branchRid, branchName, head }`.
  - `POST /branching/{repositoryRid}/create-tag`: creates a tag in `code-repo` and returns `{ repositoryRid, name, hash, message }`.
  - `POST /branching/{repositoryRid}/add-to-branch`, `DELETE /branching/{repositoryRid}`: manages repository membership on a branch.
  - `GET /branching/check-deployable/repository/pull-request/{pullRequestRid}`: `{ isDeployable: true }`.
  - `GET /branching/get-stemma-pull-request-for-branch/repository/{repositoryRid}/branch/{branchRid}`: `null`.
  - `GET /branching/get-stemma-pull-requests-for-branch/branch/{branchRid}`: `{ pullRequests: [] }`.
  - `GET /branching/version-target/repository/{repositoryRid}/branch/{branchRid}`: `{ repositoryRid, branchRid, versionTarget: "0.1.0" }`.
  - `POST /branching/functions-rebase/repository/{repositoryRid}/branch/{branchRid}`: `{ status: "SUCCESS" }`.

## workspace and repository endpoints

- `GET /templates`, `GET /repository-templates`: array of repository template descriptors from `listCodeTemplates()` (`jupyter-workspaces`, `transforms`, `typescript-functions`, `python-functions`, `python`).
- `POST /templates/batch`: map of `{ [id]: template }` for the requested template IDs (or all templates when none are specified).
- `GET /languages`: `["python","java","sql","mesa"]`.
- `GET /workspace`, `GET /workspace/metadata`: `{ defaultBranch, languages, templates, user, features, repositoryCount }`.
- `GET /repos` (alias `/repositories`): array of repository views. `POST` creates one from `{ name, description?, parentRid? }`.
- `GET /repos/{rid}`: repository view. `DELETE` removes it. unknown rid returns 404 `Authoring:RepositoryNotFound`.
- `GET /repos/{rid}/branches`: `[{ name, head, createdAt }]`.
- `GET /repos/{rid}/metadata`: repository view plus branch names and languages.
- `GET /repos/{rid}/files`: `[{ path, type }]`.
- `GET /repos/{rid}/contents/{path}`: file text, 404 when missing.
