# BranchService live branch operations

`server/services/branch.ts` serves the `branchApi` client at `/branch-service/api`. Created branches, proposals, and deployment records persist in Postgres through the shared `kv` store.

The update and lifecycle operations read and change stored branch records. Parent lookup and dataset-branch-id lookup derive their answers from those records; the `-for-user` variant finds branches the caller created or holds a role grant on. Versions and deployment parameters use the latest committed catalog transaction for each resource, falling back to the resource version. Backend information includes counts derived from the stored state.

Validation, deployability, and previewability compute from resource, branch, and proposal state. Deploying with `{ "defer": true }` creates a pending deployment. Aborting it persists `ABORTED` and a finish timestamp. A normal deployment records resource versions, deploys the proposal, and closes the branch.

`server/test/branch-service-live.test.ts` covers dataset branch ID lookup (including misses), both legacy deployability checks before and after deployment, and the three lifecycle flags with reload and PostgreSQL readback.

The Compass `BranchService` operations at `/compass/api` persist per-resource records in the `compass-branches` kv namespace. Single create/patch/delete and batch set/patch/delete feed `POST /resources/batch/branches-by-name/v2`; batch set replaces the resource's set while patch merges by rid or name. The response shapes are inferred from the bundled Conjure clients because there is no captured branch response body.

A branch, its proposals and its deployments are shown to administrators, the creator, people and groups in `roleGrants`, and anyone who can read one of its resources. Everyone else gets a 404 or an omitted entry. Administrators, the creator and `OWNER` or `EDITOR` grants can change it. Resource lists leave out resources the caller cannot read, and return up to 1000 entries when the request has no `pageSize`, because the client reads one page.
