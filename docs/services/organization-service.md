# Organization service

`OrganizationService` serves v2 organization metadata and permission reads under `/multipass/api/organizations/v2` through `server/services/control-panel.ts`, reading live organizations from the shared organization store and per-organization state from PostgreSQL (`multipass-organization-management` KV).

- `PUT /organizations/v2/metadata` accepts a list of organization RIDs and returns a map keyed by RID for matching non-deleted organizations, reflecting live `displayName`, `description`, `markingId` and `enrollmentRid`.
- `PUT /organizations/v2/metadata/marking` accepts a list of marking IDs and returns a map keyed by marking ID for matching non-deleted organizations.
- `GET /organizations/v2/metadatas` paginates non-deleted organization metadata using `pageSize` and `pageToken`, returning `{ values, nextPageToken }`.
- `PUT /organizations/v2/permissions` accepts a list of organization RIDs and returns permission info (`canAdminister`, `canView`, `canEdit`, `administrators`, `crossOrganizationPermissions` and `crossOrganizationPermissionsOnExistingOrganizations`) computed from caller privileges, membership and persisted administrator/cross-organization grants.

`server/test/organization-v2-operations.test.ts` drives marking lookup and page walking through the router using literal `/multipass/api/organizations/v2/...` paths, including rename readback, unknown marking IDs, and unique paginated results.
