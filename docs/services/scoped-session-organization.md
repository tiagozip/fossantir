# Scoped session organization management

`GET` and `PUT /multipass/api/sessions/organization-management/{organizationRid}` read and write the organization's scoped-session configuration in PostgreSQL KV. PUT requires an admin, validates `enabled` as a boolean, and preserves the remaining policy fields such as `unscopedAccessGroups`. Unknown organizations default to `{enabled:false}`. A caller who belongs to an organization can only read or write the settings of that organization. A non-admin who belongs to none can only read the default organization.

The settings decide what `GET /multipass/api/sessions/selection` returns to members. `unscopedAccessGroups` is `null` for nobody, or `{allowGroups, denyGroups}` where empty lists mean everyone. When `enabled` is true and the caller is not covered, `unscopedAccessAllowed` is false and selecting an unscoped session returns 403. `selectionStrategy` is `DEFAULT` or `ALWAYS_SHOW`. `groupScopingEligibility` is stored but not evaluated. A session that has not selected anything still counts as unscoped.

Verification: `server/test/scoped-session-organization.test.ts` asserts organization isolation, round-trip policy fields, validation, admin-only updates, and replacing enabled settings with a disabled configuration. Both successful operations show PostgreSQL state in the tracer.
