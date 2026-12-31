# Source creation authorization

`GET` and `POST /source-creation-auth/organizations/{organizationRid}/source-creation-auth` store the per-organization toggle in postgres. The client sends `enableOrganizationScopedSourceCreation` and reads `organizationPermissionsEnabled`. Unset organizations default to false. This toggle does not yet enforce authorization on source creation.

The handler answers under both `/ai-fde/api` and `/magritte-coordinator/api`, because the control panel's connections page calls it on the magritte coordinator base. Both read the same stored value.
