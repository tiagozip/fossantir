# stargate

`stargateApi` maps to `/stargate/api` in `docs/reference/endpoints.json`.

no Conjure service methods or captured responses for this prefix exist in the local corpus. the bundles only carry GraphQL possible-type declarations and persisted queries for Stargate user directories (served by `server/services/control-panel.ts`, which already drives real accounts). the REST paths and field names below are local inferred contracts, not verified Foundry contracts. no shipped screen calls them.

unlike a stub, the routes act on the real account store (`server/lib/accounts.ts`, postgres): they create real users, change what people can sign in with, and edit real identity providers. every route requires an admin session and returns 403 `PERMISSION_DENIED` otherwise.

there is exactly one user directory, rid `ri.stargate..user-directory.fossantir` (same rid control-panel uses).

- `GET /user-directories` returns `{values: [directory], nextPageToken: null}`.
- `POST /user-directories` returns 409, there is a single directory.
- `GET /user-directories/{rid}` returns `{rid, name, organizationRid, userCount, activeUserCount, createdAt, updatedAt}`.
- `PUT /user-directories/{rid}` renames it (`{name}`, persisted in `kv` namespace `stargate`).
- `DELETE /user-directories/{rid}` returns 409.
- `GET /user-directories/{rid}/users?pageSize&pageToken` lists users, pageToken is an offset.
- `POST /user-directories/{rid}/users` creates a user from `{email, username?, givenName, familyName, displayName?, password?, isAdmin?, groups?}`. username defaults to the email local part. a password makes password sign-in work. 409 on duplicate username.
- `GET|PUT|DELETE /user-directories/{rid}/users/{userRidOrId}`. PUT takes `{givenName, familyName, displayName, email, enabled, isAdmin, groups, password}`. disabling revokes sessions. admins cannot disable, demote or delete themselves, and the last active admin is protected.
- `GET|POST /user-directories/{rid}/identity-providers` lists the password and passkey methods plus OIDC providers, and creates an OIDC provider from `{displayName, config: {issuer, clientId, clientSecretRef, ...}, enabled?}`. `clientSecretRef` must be `env:NAME` or `file:NAME`, never a literal secret.
- `GET|PUT|DELETE /user-directories/{rid}/identity-providers/{ridOrId}`. built-in password and passkey methods can be disabled but not deleted, and the last enabled method cannot be disabled (409).

user records: `{rid: ri.stargate..user.<id>, id, userDirectoryRid, username, email, displayName, givenName, familyName, state, enabled, isAdmin, groups, hasPassword, passkeys, createdAt, lastLoggedInAt}`. provider records: `{rid: ri.stargate..identity-provider.<id>, id, userDirectoryRid, type, displayName, enabled, config, createdAt}`.

errors are Conjure shaped: `INVALID_ARGUMENT` 400, `PERMISSION_DENIED` 403, `NOT_FOUND` 404 (`StargateService:UserDirectoryNotFound`, `UserNotFound`, `IdentityProviderNotFound`), `CONFLICT` 409.

tests: `server/test/stargate.test.ts` boots a real server and covers directory rules, user create/sign-in/disable/delete, self-protection, paging, non-admin 403 and identity provider create/validate/toggle/delete.
