# resource-policy-manager

prefix: `/resource-policy-manager/api` (`resourcePolicyManagerApi` in `docs/reference/endpoints.json`)
file: `server/services/resource-policy-manager.ts`

## cloud identities

`CloudIdentityService` also uses this prefix. `/cloud-identity/create` stores the requested enrollment, cloud provider and permissions and returns its RID. Single and bulk reads and permission updates use the same postgres-backed state; the credentials lookup returns credentials held in the encrypted credential store. Credential provisioning by a cloud provider is not available locally. Bulk response shapes are inferred.

## what the client calls under this prefix

the client wires `resourcePolicyManagerApi` to these services as well as `CloudIdentityService`: `ResourceQueuesService` and `UsageAccountsV2Service` (both in `bundles/frontend/0835801566136bdc2e49e90f5586cbd01b8470afa710363d3089642c3dbf9817.js`). roles are not here. `Roles2Service` (`/roles/v2/all`, `/roles/v2/resources`, and so on) is wired to `multipassApi`; `server/services/roles2.ts` owns `/multipass/api/roles/v2`.

## endpoints covered

| method | path | client method |
| --- | --- | --- |
| GET | `/resource-queues/with-permissions/{rid}` | `getResourceQueueWithPermissions` |
| GET | `/resource-queues/with-permission/{rid}` | `getResourceQueueWithPermission` |
| GET | `/resource-queues/{rid}` | `getResourceQueue` |
| GET | `/resource-queues/not-deleted/{rid}` | `getActiveResourceQueue` |
| POST | `/resource-queues/all` | `getAllResourceQueues` |
| GET | `/usage-accounts/v2/enabled` | `isUsageAccountsV2Enabled` |
| GET | `/usage-accounts/v2` and `/usage-accounts/v2/{enrollmentRid}` | `listUsageAccounts`, `listUsageAccountsInEnrollment` |
| GET, POST | `/usage-accounts/v2/currently-assigned-projects/{usageAccountRid}` | `getCurrentlyAssignedProjectsInAccount`, `getCurrentlyAssignedProjectInAccountPaged` |
| GET, POST, POST bulk | `/usage-accounts/v2/project/{projectRid}`, `/usage-accounts/v2/projects`, `/usage-accounts/v2/projects/bulk` | project account lookups |
| POST | `/usage-accounts/v2/visible/batch`, `/usage-accounts/v2/enrollments/bulk`, `/usage-accounts/v2/can-be-deleted` | batch usage account lookups |
| POST, PUT, DELETE | `/usage-accounts/v2`, `/usage-accounts/v2/{usageAccountRid}`, `/usage-accounts/v2/editUsageAccount/{usageAccountRid}` | create, update/edit and delete usage accounts |
| POST | `/usage-accounts/v2/assign`, `/usage-accounts/v2/assign/bulk` | assign one or more projects to an account |
| PUT | `/usage-accounts/v2/namespaces` | list namespaces/projects owned by accounts |

anything else under the prefix returns `undefined` and falls through to the `{}` stub.

## rids

a resource queue is derived from a store resource. its rid is `ri.resource-policy-manager.main.resource-queue.` followed by the resource rid, so the mapping is reversible without a table. the handlers accept either the queue rid or the plain resource rid in the path.

## shapes

the response shapes are inferred from the method names and the fields the UI reads (`resourceQueue.displayName`, `resourceQueue.scope.billingEntity.enrollment.name`, `resourceQueue.rid`). no real captured body exists for this service.

- queue: `{ rid, displayName, resourceRid, scope: { type, billingEntity: { enrollment: { rid, name } } }, createdBy, createdAt, updatedAt }`
- `with-permissions` wraps it: `{ resourceQueue, permissions, roleGrants }`
- `permissions`: `{ canView, canEdit, canDelete, canManagePermissions }`, always true for the current user
- `roleGrants`: `[{ principal: { id, username, type: "user" }, roleIds: ["owner"] }]`, granting `store.me` full access
- `scope.type` is `PROJECT` for `compass-project` resources and `FOLDER` otherwise. the enrollment is the store organization.
- unknown rid: 404 with `errorName` `Default:NotFound`, in the Conjure error shape.

## not done

- `UsageAccountsV2Service` starts with the default account (`ri.resource-policy-manager..usage-account.fossantir-default`) owning every compass project. in-memory create, update/edit, delete and assignment handlers let the usage accounts screen mutate local accounts until restart. deleting the default account is rejected.
- usage account lookup shapes are deliberately parallel: single-project calls return `{ usageAccount, permissions }`; bulk project calls return `{ usageAccountsByProjectRid }`; list calls return `{ usageAccountsWithPermissions }`; assignment listing returns `{ projectRids }` or paged `{ values, nextPageToken }`.
- `Roles2Service` under `/multipass/api/roles/v2` returns one organization role and role set plus `getMyRolesByResource` for the current user. mutating role/role-set endpoints still fall through.
- the `roleIds: ["owner"]` value is a guess. the client never reads it in the flows checked here.
