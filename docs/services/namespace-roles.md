# Namespace roles

`server/services/namespace-roles.ts` implements `NamespaceRolesService` under `/ai-fde/api/namespace-roles/v1`. Its custom role definitions are stored in Postgres by namespace while grants reuse Compass's shared role-grant store, so hierarchy and permission APIs observe the same assignments.

The service creates, lists, updates and deletes custom roles. Updates apply workflow patches and increment `changeSequenceNum`; deleting a role also removes its grants. Grant patches add or remove user, group and everyone principals and the read response groups principals by role ID, matching the client permissions editor.

`server/test/namespace-roles.test.ts` creates two namespaces and roles, updates workflow tracking, verifies namespace isolation, applies and removes a user grant, and confirms deletion removes both the role and its grant. Workflow IDs are stored as metadata; translating namespace custom-role workflows into enforced operations remains future work.
