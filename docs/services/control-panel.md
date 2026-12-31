# control-panel service

file `server/services/control-panel.ts`. the file exports several services, and the organization ones sit under `/multipass/api`.

## organization permissions

PUT `/multipass/api/organizations/v2/permissions` is `OrganizationService.getOrganizationPermissions`. the client turns the body into a map keyed by organization rid and reads these fields on each value:

- `administrators`: an object keyed by principal id, where each value is an array of administrator types (`ADMIN`, `GROUP`, `MARKING_CATEGORY`, `METADATA`, `UNMARK`, `USER`, `VIEW_GROUP_MEMBERSHIP`, `USE`). the settings page calls `Object.keys(administrators)` and crashes when it is missing.
- `crossOrganizationPermissions` and `crossOrganizationPermissionsOnExistingOrganizations`: objects keyed by organization rid. empty for fossantir, which has one organization.

the handler returns every active admin user with the full type list. the older `canAdminister`, `canView` and `canEdit` flags stay in the response.

## organization marking permissions

the Marking permissions tab calls `GET /multipass/api/authz/markings/markings/{markingId}` with the `markingId` from the organization metadata (`0000`). `server/services/markings.ts` returns `{ marking, markingPermissionInfo: { permissions: { DECLASSIFY, USE } } }`, where both lists hold the active admin users as `{ principalId, principalType }`. the client turns `DECLASSIFY` into UNMARK and `USE` into USE administrator types. without this handler the stub `{}` made the tab show "Failed to load organization marking permissions."

## organization guests

POST `/multipass/api/authz/markings/access/organizations` is `MandatoryControlsService.getOrganizationGuestAccess`. the client reads `guests[rid]` as an array of `{ principalId }`. guests are the principals granted the organization's own marking through `POST /multipass/api/authz/markings/access/update`, where the marking id is the last part of the organization rid. they are stored per organization in the kv entry `control-panel/organization-guests`. the default organization's guests are readable by everyone, and other organizations' guests only by their members and by administrators outside any organization. granting on the default organization needs the organization marking administrator role, and on another organization its administrator role. being listed as a guest does not yet widen what a principal can open.

## organization members

POST `/multipass/api/authz/markings/access/organization-members` returns `{ members }` keyed by organization rid, with every user principal as a member.

## stubbed frontend requests

Several services hit `/control-panel/api/...` for checking availability of features. We return disabled/default dummy payloads so the UI renders properly:
- `GET /control-panel/api/user-settings`: Returns `{ favorites: [...] }` for the current user, with an empty array for a new user. The `add-favorite` and `remove-favorite` routes update that list.
- `GET /control-panel/api/ingress/enrollment/{rid}`: Returns `{ rid, domains: [], palantirAccessEnabled: true }` (IngressConfigurationService).
- `GET /control-panel/api/ingress/enrollment/{rid}/availability`: Returns `true`.
- `GET /control-panel/api/customer-managed-domains/{rid}/availability-status`: Returns `{ available: false }` (CustomerManagedDomainService).
- `GET /control-panel/api/cors/enrollment/{rid}/is-available`: Returns `false` (CorsConfigurationService).

## EnrollmentService

The `/control-panel/api/enrollments/*` handlers read persisted enrollment metadata from `kv` (`control-panel:enrollment`) together with the live organization list in `server/lib/access.ts`. Host, organization, and RID lookups match against the enrollment's configured hosts and current organizations, returning `404` or filtered maps when an organization or host does not belong to the enrollment.

