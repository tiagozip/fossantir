# EnrollmentsPermissionsService

Base: `/resource-policy-manager/api/enrollment-permissions`. The bundle resolves this service to `resourcePolicyManagerApi`; there are no captured response bodies.

The eight scalar checks read the existing control-panel enrollment role grants. Enrollment administrators can edit and view billing metadata, budgets, metric widgets, currency and usage. A principal granted a role that tracks `view-enrollment-workflow` can view those resources but cannot edit them. Missing enrollments return `false`.

`POST view-budgets/{enrollmentRid}` accepts user IDs and returns a user-ID-to-boolean map. `POST enrollmentViewers/{enrollmentRid}` returns IDs of active users whose direct or group grants allow enrollment viewing. `PUT view-usage/bulk` accepts enrollment RIDs and returns an enrollment-RID-to-boolean map for the caller. The resource-management enrollment RID is mapped to its control-panel enrollment RID through the existing resource-policy-manager enrollment state.

`server/test/enrollments-permissions-operations.test.ts` exercises all eleven operations, including individual and group viewer grants, administrator grants and revocation, and bulk checks. An isolated traced run reverified that every operation successfully reads the persisted account, enrollment, and role-grant state.

The response wrappers are inferred from the method names and neighboring bulk APIs because no caller destructuring or captured body reveals them.
