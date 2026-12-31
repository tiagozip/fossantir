# gatekeeper (authorization)

service file: `server/services/gatekeeper.ts`. prefix `/multipass/api/authz` (the `gatekeeperApi` base in `docs/reference/endpoints.json`).

gatekeeper answers "can this user do X on resource Y". `resolvePrincipal` looks up the current user (or any `otherUserId` in shared operation checks) against `accounts` (`userSnapshot` / `listUsers()`), resolving their active status, admin flag, and group memberships (`Everyone` plus any assigned groups). `effectiveRoleFor` walks the resource's ancestor chain in `state.roleGrants` (updated through `/compass/api/roles/v2/{rid}` and `/compass/api/hierarchy/projects/{rid}`) and maps the highest matching grant (`compass:manage`, `compass:edit`, `compass:view`, `compass:discover`) onto the allowed operation set. admins receive `adminOperations` in addition to `compass:manage`, while disabled or ungranted principals receive no operations. `/multipass/api/authz/*` requests routed through `multipass` delegate to `gatekeeper` so batch and single-resource checks enforce the same rules. unknown paths return `undefined` and fall through to the multipass service or the `{}` stub.

## endpoints

| method | path | client method | response |
| --- | --- | --- | --- |
| POST | `/batch/operations?operations=...` | `getBatchOperations` | `{resourceToOperationsMap: {rid: [ops]}}` |
| POST | `/batch/access?operations=...` | `hasBatchOperations` | `{rid: true}` |
| GET | `/access/{rid}?operations=...` | `hasOperations` | `true` |
| GET | `/access/detailed/{rid}?operations=...` | `detailedHasOperations` | `{op: true}` (shape not verified) |
| GET | `/operations/{rid}` | `getOperations` | `[ops]` |
| POST | `/batch/getSharedOperations` | `getSharedOperations` | `{rid: [ops]}` |
| POST | `/shared/batch/{rid}/getSharedOperations` | `batchGetSharedOperation` | `{rid: [ops]}` (shape not verified) |
| GET | `/shared/{rid}/getSharedOperations` | `getSharedOperations` | `[ops]` |
| PUT | `/resources` | `registerResource` | `{}`, stores `{rid, parent, markings, mandatoryMarkings}` in memory |
| POST | `/batch/resources/register` | `registerBatchResource` | `{}`, body is a list or `{resources}` |
| GET | `/resources/{rid}` | `getResources` | resource record |
| GET | `/resources/{rid}/effective` | `getEffectiveResources` | resource record |
| POST | `/batch/resources` | `getBatchResources` | `{rid: record}` |
| POST | `/batch/resources/effective` | `getBatchEffectiveResources` | `{rid: record}` |
| GET | `/change-log` | `getChangeLog` | `[]` (shape not verified) |
| GET | `/version` | `getVersion` | `1.0.0` as text/plain |

a resource record is `{rid, parent, markings, mandatoryMarkings}`. unregistered rids return an empty record. registrations live in memory and reset on restart. the only screen that reads them is the row level policy page, which calls `getBatchResources` with the rids from its policies and reads the result as a map keyed by rid.

## request shapes

- batch endpoints take a JSON array of rids. `{resources: [...]}` and `{requests: [{resource}]}` are also accepted, since the multipass service used the latter.
- `operations` is a repeated query parameter. When absent, the full default list is returned.
- the client reads `hasOperations` as a boolean, and `hasBatchOperations` as a map where `Object.values(...).every(Boolean)` decides the result.
- `getOperations` is read as `new Set(list)`, so it returns a plain array.

## default operations

the list in the service file covers the `compass:*` names plus the dataset side, taken from string literals in `bundles/frontend`: `foundry:*`, `foundry-data-proxy:get-files`, `foundry-sql-server:*`, `foundry-sync:*`, `stemma:*`, `build2:*`, `jemma:read-job` and `jemma:rebuild-job`, `comments:*`, `checkpoints:frontend-export`, `mio:*` and `vortex:can-create`. there are no `dataset:*` literals in the corpus, the dataset screens use the `foundry:` and `stemma:` names.

`viewOperations` and `editOperations` also carry app-specific view/edit namespaces (`report:*`, `vector:*`, `ontology:*`, `tables:*`, `phonograph2:*`, `notepad:*`, `recipes:edit`, `contour:*`, `gps:view`, `foundry-sql-server:read`, `typescript:read`, `public-api:view`). a resource owner with `compass:manage` or `OWNER` needs these alongside the generic `compass:*` grants, because app-specific operation-gate components (the generic `CompassRequestAccessPlugin`, used by report, vector and several other apps) check their own namespace's `:view`/`:edit` operation, not `compass:view`/`compass:edit`. without them, opening a document as its own creator showed the "private"/"Request access" gate. covered by `server/services/gatekeeper.test.ts` and verified end to end by opening `/workspace/report/<rid>` in Playwright.

## captured bodies

the two captured files under `server/captured/multipass/api/authz/batch/` were removed. `server/index.ts` calls `dispatch` before it looks up a captured body, so they were never served for a path this service handles, and they only returned empty operation maps.
