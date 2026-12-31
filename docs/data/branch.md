# branch service (`branchApi`)

base path: `/branch-service/api` (from `docs/reference/endpoints.json`, `branchApi`).

this is the resource-level branching api. dataset branches live in `foundry-catalog` (`/catalog/datasets/{datasetRid}/branches`), which is a separate service. the branch records here are derived from `resources` in `server/lib/store.ts`, so every existing resource has exactly one branch, `master`.

## endpoints

### list branches for a resource
`POST /branch-service/api/resources/{rid}/branches-by-name`

the body is an array of branch names (`["master"]`), or `{ "branchNames": [...] }`. an empty body lists `master`. the response is keyed by name, each entry wrapping the branch record:

```json
{ "branchesByName": { "master": [ { "branch": { "...record..." } } ] } }
```

a name that does not exist maps to `[]`. an unknown resource returns 404 with a conjure-style error (`BranchService:ResourceNotFound`).

### get branch
`PUT /branch-service/api/branch/load/{branchRid}`

returns `{ "branchRecord": { ...record... } }`. the client reads `branchRecord.displayName` (`fdad6ed22f9421020af06aab66084cb4d0a810870223dad3a39fd875216977d5.js`, the `branchApi` getBranch call). unknown branch rids return 404 `BranchService:BranchNotFound`.

### branch graph
`PUT /branch-service/api/branch/dependency-graph/{branchRid}`

the foundry method is `getResourceDependencyGraph`, but no bundled screen calls it. the response is the branch lineage instead:

```json
{
  "rootBranchRid": "...",
  "nodes": [{ "rid": "...", "name": "master", "resourceRid": "...", "parentBranchRid": null }],
  "edges": []
}
```

`edges` holds `{ from: parentBranchRid, to: rid }` for every branch with a parent. every branch is `master` today, so the graph has one node and no edges.

## record shape (inferred)

```json
{
  "rid": "ri.branch-service.main.branch.<resource rid with dots replaced by dashes>-<name>",
  "name": "master",
  "displayName": "master",
  "description": "",
  "resourceRid": "ri.foundry.main.dataset.flights",
  "resourceRids": ["ri.foundry.main.dataset.flights"],
  "parentBranchRid": null,
  "isDefault": true,
  "state": "OPEN",
  "active": true,
  "dataCanBeDeleted": false,
  "markings": [],
  "roleGrants": [{ "role": "OWNER", "principal": { "type": "USER", "id": "<user id>" } }],
  "createdBy": "<user id>",
  "createdAt": "<resource createdAt>",
  "updatedAt": "<resource updatedAt>"
}
```

the record is not a verified foundry type. only `displayName` is confirmed by the client. every other field is our own shape.

## two kinds of branch

- derived branches: every resource has `master` (datasets also list their catalog branches). they are computed from `resources` and are read-only. closing, renaming or editing one returns 409 `BranchService:DefaultBranchImmutable`.
- created branches: `POST /branch/create` and `/branch/create-v2` store a record in the `kv` table (`branch-service/state`). the body takes `name` (or `displayName`), optional `description`, `resourceRids` and `parentBranchRid`. the rid is `ri.branch-service.main.branch.<uuid>`. a duplicate name or `master` returns 409 `BranchAlreadyExists`, an unknown resource or parent 404, an empty name or one with `/` 400.

## write and batch endpoints

all paths are under `/branch-service/api`, and the method list comes from the `BranchService` client in `799297461721bff87d908f6384554c1e1deb66e2ba928bfb2dc48c40e544f629.js`. every request and response shape below is inferred, no screen calls them.

| area | endpoints |
| --- | --- |
| branch | `PUT /branch/update/{rid}`, `/branch/rename/{rid}`, `/branch/close/{rid}`, `/branch/open/{rid}`, `/branch/mark-active/{rid}`, `/branch/mark-inactive/{rid}`, `/branch/mark-data-can-be-deleted/{rid}`, all answer `{ branchRecord }` |
| batch | `PUT /branch/batch-get-branches` (`branchRids` to `branchRecords`), `/branch/branch-parent-rids`, `/branch/dropdown-search` (`query`, optional `resourceRid`), `GET /branch/branch-from-dataset-branch-id/{name}` and `-for-user/{name}` (`{ branchRid }` or `{}`) |
| resources | `PUT /branch/add-resources` and `/remove-resources` (`branchRid`, `resourceRids`), `/branch/branch-resources/{rid}`, `/branch-resources-v2/{rid}`, `/branch-versions/{rid}` |
| validation | `PUT /branch/validate-resource`, `/validate-create-branch-with-resources`, `/validate-add-resources-to-branch`, `/validate-can-remove-resources-from-branch` answer `{ valid, errors }` |
| proposals | `POST /branch/proposal/create` and `/create-v2`, `PUT /branch/proposal/update/{rid}`, `/update-v2/{rid}`, `/load/{rid}`, `/batch-get`, `/close/{rid}`. a proposal is `{ rid, branchRid, title, description, status: OPEN or CLOSED or DEPLOYED }` wrapped in `{ proposal }` |
| deployments | `PUT /branch/check-deployable/...`, `-v2`, `-v3`, `/check-previewable/branch/{rid}`, `/compute-deployment-parameters/{rid}`, `POST /branch/deploy-proposal/...` and `-v2`, `PUT /branch/deployment-record`, `/deployment-history`, `/abort-deployment`, `GET /branch/deployment-build/{buildRid}`. deploying an open proposal on an open branch marks the proposal `DEPLOYED`, closes the branch and records a `SUCCEEDED` deployment immediately. nothing is merged into master, because created branches hold only a resource list. a second deploy returns 409 `ProposalNotDeployable`. an abort always returns 409 because every deployment is already finished |
| markings and roles | `PUT /branch/markings/{rid}` (`markings`), `GET /branch/markings/{rid}`, `PUT /branch/roles/{rid}` (`roleGrants` as `{ role, principal }`), `GET /branch/roles/{rid}`. stored on the branch and not enforced |
| other | `GET /branch/backend-information` |

## graph

`PUT /branch/dependency-graph/{branchRid}` is `getResourceDependencyGraph` in the client, but its real response type is unknown and no screen calls it, so it returns the branch lineage: the branch and its ancestors as `nodes` and `{ from: parent, to: child }` `edges`, rooted at `rootBranchRid`.

## what is not covered

- `compassApi` hosts a second `BranchService` client with `getBranchesByName` (`POST /compass/api/resources/{rid}/branches-by-name`). this service does not answer that path, `server/services/compass.ts` does, and it knows only catalog branches.
- created branches do not hold their own copy of data. a resource on a branch reads the same master data, and deploy changes nothing but the records.
- markings and role grants are stored, not enforced.

## live operations (r12)

- `PUT /branch/update/{rid}`, `mark-active`, `mark-inactive`, `mark-data-can-be-deleted` change the stored record and the change shows on the next `load`.
- `PUT /branch/branch-parent-rids` reads each branch's parent, `GET /branch/branch-from-dataset-branch-id/{name}` and `-for-user/{name}` look created branches up by name, the second only for the current user. an unknown name answers `{}`.
- `PUT /branch/branch-versions/{rid}` and `compute-deployment-parameters/{rid}` report, per resource, the head committed catalog transaction on the branch (falling back to master, then the resource version). the parameters add `targetBranchName`, the parent branch name or `master`.
- `POST /branch/deploy-proposal/...` takes `defer: true` to record a `PENDING` deployment that does not close the branch. `PUT /branch/abort-deployment` moves a `PENDING` deployment to `ABORTED` and sets `finishedAt`. a finished deployment still answers 409 `DeploymentNotInProgress`. a branch allows one pending deployment.
- `check-deployable`, `-v2`, `check-previewable`, `proposal/update-v2`, `proposal/batch-get` and the four `validate-*` operations compute from the stored branch, proposal and resource state.
- `GET /branch/backend-information` adds `branchCount`, `openBranchCount` and `pendingDeployments`.
- `POST /branch-service/api/resources/batch/branches-by-name` takes `{ rids, names }` and answers `{ branchesByName: [{ rid, branchesByName }] }`.

## compass branch records (`/compass/api`)

`POST /resources/{rid}/branch`, `POST|DELETE /resources/{rid}/branch/{branchRid}`, `POST /batch/branches`, `POST /batch/branches/patch` and `DELETE /batch/branches` store records per resource in the `compass-branches` kv namespace (`{ rid, name, resourceRid, classification, markings, created, modified }`). a body naming an existing branch (by rid or name) patches it. deleting a branch that does not exist answers 404, an unknown resource 404. `POST /resources/batch/branches-by-name/v2` returns the stored records, with their markings, ahead of the catalog branches.
