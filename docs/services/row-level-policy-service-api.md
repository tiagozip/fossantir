# row level policy service

## verified policy state and user views

`server/test/row-level-policy-operations.test.ts` exercises all 29 assigned RowLevelPolicyService operations. Policies, namespaces, groups, enable flags and dataset configuration use the existing PostgreSQL-backed persistent maps. Batch writes now save those maps, including policy RID allocations and deletions.

The five `/views/...` operations now compute user views. Allowed policies evaluate stored `condition`/`rules` with `callerForUser` and `evaluatePolicy`; exemption uses the existing administrator/bypass-marking logic. Column views resolve `columnToPolicyMap`, `defaultColumnPolicy` and `nonRestrictedColumns` against dataset schema fields. Row-policy columns conservatively produce `PARTIAL` metadata for non-exempt users; these metadata routes do not themselves filter rows. Permissioned transaction views validate dataset and transaction, honor `branchId`, and authenticate `User-Bearer-Token` when supplied (otherwise use the request caller).

No captured response pins the missing view shapes. Local conventions are `{ userId, allowedPolicies, values, exempt }` for user views, `{ allowedPolicies, values }` for allowed policies, and `{ views, commonAllowedPolicies, equal }` for comparisons taking `{ userIds }` (also tolerates an array or `firstUserId`/`secondUserId`). Dataset views retain `{ datasetPolicyInfo, viewType, allowedColumns }`. These changes supersede the historical canned-view and restart-only storage descriptions below. Traced tests show PostgreSQL writes and shared policy/evaluator memory reads for every assigned operation.

## client contract

- `POST /restricted-view/create` carries the wizard's policy as `initialPolicy: { "gps:view": policy }`. It is attached to the new view before the response is sent.
- `clear` takes `{ type: "clearOperationRequest", clearOperationRequest: { granularOperation } }` and removes that operation only. An empty body still clears the whole resource.
- An operation with no policy reads as `null`. The client treats `null` as "using file permissions".
- `POST /granular-permissions/policy/has-operation` returns 400 when a field used by the policy has no value, which the client shows as "not enough information".
- `GET /groups` and `GET /policies` accept `pageToken` and `limit`.
- Dataset policies saved in the policy dialog are enforced on reads. `policyColumn` holds a policy name or rid per row, and a row is visible when the caller passes that policy. Columns named in `columnToPolicyMap`, or covered by `defaultColumnPolicy` and not listed in `nonRestrictedColumns`, read as null for callers who do not pass. A dataset whose `aclGroup` is disabled reports `ROW_OR_COLUMN_POLICY_DISABLED` and is not filtered. A group counts as enabled until it is disabled.

`rowLevelPolicyServiceApi` uses `/row-level-policy-service/api`. the contract is `RowLevelPolicyService` in bundle `dfdd79d2b756a9c237a6d73764c186e1c962202b405ffa375cd6a3bc1c98b49a.js`. no captured responses exist for this service.

implemented routes:

## restricted view service

the granular-permissions-app restricted view flow calls `RestrictedViewService` under `/restricted-view` (bundle `granular-permissions-app.html` + `restricted-view.html`). fossantir implements these routes with in-memory storage:

- `POST /restricted-view/create`
- `POST /restricted-view/views/{restrictedViewRid}/updated-assumed-markings`
- `PUT /restricted-view/views/{restrictedViewRid}`
- `POST /restricted-view/views/{restrictedViewRid}/branch/rebase`
- `POST /restricted-view/views/{restrictedViewRid}/transactions`
- `GET /restricted-view/views/{restrictedViewRid}/metadata`
- `GET /restricted-view/views/{restrictedViewRid}/branch?branchRid=...`
- `GET /restricted-view/views/{restrictedViewRid}/schema?restrictedViewTransactionRid=...`
- `GET /restricted-view/views/{restrictedViewRid}/transactions/{restrictedViewTransactionRid}/metadata`
- `GET /restricted-view/views/{restrictedViewRid}/history?pageSize=...&pageToken=...&state=...`

history uses an offset `nextPageToken`.

## row level policy service api

- `GET /datasets/{datasetRid}`, `PUT /datasets/{datasetRid}`, and `POST /datasets/remove/{datasetRid}` read, replace, and clear dataset policy configuration.
- `GET /groups`, `GET /datasets/groups/v1/{groupName}`, and `PUT /datasets/groups/v1/{groupName}` store dataset groups in memory. `GET` and `PUT /datasets/group/{groupName}` store the group enable flag.
- `GET /policies`, `POST /search/policies`, and `GET`, `POST`, and `DELETE /policies/{policyName}` provide policy storage and search. `POST /policies/rid/{policyName}` allocates a stable rid and `GET /policies/{policyName}/exists` returns it or null.
- `GET` and `POST /namespaces`, plus `GET` and `PUT /namespaces/{namespaceRid}`, provide namespace storage.
- `GET /users/{userId}/exempt` returns false for a known principal.
- `GET /resources/{rid}/role-grants` returns `{ rid, roleGrants }`. Each grant follows the compass `roleGrants` fragment: `principal`, `roles`, and `access.satisfiesMandatoryControls`. This endpoint is a fossantir addition to feed compass permission checks.
- Restricted-view Conjure routes under `/restricted-view` and `/row-level-policy-service/api/restricted-view` share persisted state: `POST /create`, `PUT /views/{rid}`, `POST /views/{rid}/updated-assumed-markings`, `POST /views/{rid}/branch/rebase`, `POST /views/{rid}/transactions`, `GET /views/{rid}/metadata`, `GET /views/{rid}/schema`, `GET /views/{rid}/branch`, `GET /views/{rid}/history`, and `GET /views/{rid}/transactions/{txn}/metadata`. Unknown restricted-view rids use the seeded flights dataset on metadata/schema/history reads so deep-linked `/workspace/restricted-view/preview/<rid>` renders without hitting `{}` stubs.
- Granular-permission routes under `/granular-permissions` cover the restricted-view client calls: latest version lookup returns `"latest"`, policy reads return null when no policy is set, writes and clears are persisted, operation checks evaluate the stored policy, and batch attributes return an empty values map.
- `/workspace/granular-permissions-app` redirects to `/workspace/granular-permissions-app/restricted-view/create/ri.foundry.main.dataset.flights` and renders the three-step Restricted View creation wizard (`ComposePolicyPage`, `Review access requirements`, and `Summary`) plus the `InlineSaveLocationSelector` folder dialog. `server/lib/granular-permissions-chunks.ts` aliases the missing shell chrome chunks (`91423`, `96855`, `92582`) and restricted-view creation chunks (`24618` and `19912`).
- `GET /dataset/{datasetRid}/transactions/{endTransactionRid}/info` and `GET /users/{userId}/datasets/{datasetRid}/transactions/{endTransactionRid}/info` return metadata for a known transaction.

the dataset policy dialog reads `aclGroup`, `policyColumn`, `columnToPolicyMap`, `defaultColumnPolicy`, `nonRestrictedColumns`, `showPolicyColumn`, `usesColumnAcls`, and `datasetPolicyStatus`. its group selector reads `groups` as a name-keyed map. policy search reads `policies[].name` and `limitedResultsReturned`. those shapes are visible in the same bundle and in `c89ecf5bf77456751f1af055c3a63f78533c138a6c3489cbf8881a0bd4be7c37.js`.

empty listings include `values: []` and `nextPageToken: null`; groups and policies also expose their named maps. namespace response fields and policy write response fields are local conventions inferred from the endpoint names. dataset lookup uses the shared store. unknown datasets, transactions, namespaces, policies, groups, and principals return Conjure-style 404 errors.

batch methods are implemented. the `RowLevelPolicyService` contract exposes sixteen `/batch/...` endpoints, each the batch form of a single method already handled here. no code in the bundles calls them, so no caller pins their exact shapes; the single-method shapes are known, and since fossantir owns the data model the batch shapes follow a sane, backwards-compatible convention:

- keyed lookups take a list of identifiers and return a map keyed by identifier, omitting unknown ids: `POST /batch/datasets` (dataset policy info), `POST /batch/datasets/groups/v1` (acl groups), `POST /batch/policies` (policies), `POST /batch/policies/exists` (rid or null), `POST /batch/policies/rid` (allocate rid), `POST /batch/users/exempt` (false per known principal).
- bulk writes take a map keyed by identifier and return `{ updated }`, `{ removed }`, or `{ deleted }`: `PUT /batch/datasets`, `POST /batch/datasets/remove`, `PUT /batch/datasets/groups/v1`, `PUT /batch/datasets/groups`, `POST /batch/policies/create-or-update`, `DELETE /batch/policies/delete`.
- view-metadata batches take a list of requests and return a map keyed by the dataset rid (or by user id then dataset rid): `POST /batch/datasets/info`, `POST /batch/views/datasets`, `POST /batch/users/datasets/info`, `POST /batch/views/users/allowed-policies`. each reports the columns the user may read. the list extractors tolerate either a bare list or a wrapper object (`values`, `datasets`, `policies`, `requests`, ...) so a caller shape mismatch degrades gracefully instead of erroring.

writes last until the server restarts.  browser rendering for `/workspace/restricted-view/preview/<rid>` reaches these handlers, but the app still cannot be marked renderable with this corpus because unavailable frontend chunks and a client-side null access error stop the preview tree after the backend stubs are gone.
writes last until the server restarts, except restricted views, which persist in the `row-level-policy-service/restricted-views` state map. `POST /restricted-view/create` returns 404 for an unknown `datasetRid`. otherwise it registers the view as a Compass resource of type `restricted-view`, named after `name` (or `<dataset> (restricted view)`) and parented on `folderRid` or the dataset's parent, so `resourceMetadata`, the graphql `RestrictedViewBranch` and the contour `restrictedView` description all resolve it. `restrictedViewInfo(rid)` is exported for those callers. `/workspace/restricted-view/preview/<rid>` renders against these handlers as of 2026-11-24; see `docs/apps/restricted-view.md`.

the module replaces the former `granular-permissions.ts`, which only supported reads and returned `{}` stubs for writes.

port 5419 curl checks passed for policy creation, search and deletion, dataset configuration write/read, unknown dataset 404. a final server start loaded all modules without any router skip line. the test server was stopped by its port.

The router test explicitly covers `GET /row-level-policy-service/api/policies` and `GET`/`POST /row-level-policy-service/api/namespaces`: a created namespace appears in listing, and a deleted policy disappears. All five user-view operations are exercised against stored conditions or dataset column configuration.
