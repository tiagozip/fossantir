# CheckGroupsService

`POST /data-health/api/checkgroups` creates a persisted check group in the data-health kv state, retains only existing checks from `checkRids`, records the caller with MANAGE permission, and returns the resolved checks and `checkCount`. `server/test/check-groups-create.test.ts` verifies group creation, unknown-check filtering and PostgreSQL persistence.

`POST /data-health/api/checkgroups/permission` evaluates stored group grants, ownership, administrator status and account group membership. It returns `checkGroupRidsToPermission` with the strongest permission, or `NONE` for unknown/inaccessible groups. Existing permission writes remain the source of truth. The operation and request envelope were recovered from the client bundle; `NONE` is the local no-access representation.

Verified by `server/test/check-groups-permission.test.ts` with a denied caller, an explicit VIEW grant and an unknown group. The operation trace records PostgreSQL and shared state access.

The r13 `server/test/check-groups.test.ts` invokes creation through the router with a persisted check, asserts the name, intent, unknown-check filtering, failure-only notification setting and schedule, then reads the group and member checks back before deletion. The successful creation records PostgreSQL work in the operation tracer. The generated bundle supplies the path and the existing data-health client consumers supply fields; no captured response body exists.
