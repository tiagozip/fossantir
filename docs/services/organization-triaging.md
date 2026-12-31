# Organization triaging

`OrganizationTriagingService` is served under `/control-panel/api/organization-triaging/providers/{providerRid}`. The `groups` and `users` resources each accept a rule document with `PUT`, return that provider-specific document with `GET`, and remove it with `DELETE`. Rules are persisted in the shared Postgres KV store; an unset resource returns `null`, which the authentication page shows as absent. All routes need an administrator. User rules carry `fallbackOrganization` and group rules carry `fallbackOrganizations`.
