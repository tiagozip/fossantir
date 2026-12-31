# settings slice

`/workspace/settings` boots the real Settings app. this note covers the multipass token endpoints its Tokens page calls, the account endpoints, and the fossantir logo preference.

## how the settings app talks to multipass

the multipass panels use a small fetch helper (`esk`/`esI`/`esP` in `ce36dd65...js`) instead of the Conjure bridge. it sends `Authorization: Bearer <PALANTIR_TOKEN cookie>` and parses the body as JSON only when the response `Content-Type` is exactly `application/json`. with `application/json; charset=utf-8` it falls back to `text()`, the token list arrives as a string, and `renderTokenRow` throws on `tokenId`. `server/services/multipass.ts` now rewrites every json response to the bare `application/json`.

## token endpoints

all under `/multipass/api`.

- `GET tokens/maxTokenSeconds` returns a number, 31536000 (one year). 0 would disable the Create button.
- `GET authz/access/ri.multipass..resource.tokens?operations=multipass:create-api-token` returns `true`, which shows the Create button.
- `GET tokens?type=USER_GENERATED&limit=100[&start=N]` returns `{ values: Token[], nextPageToken: string | null }`. `start` is an offset.
- `POST tokens` with `{ name, description, secondsToLive }` returns `{ access_token, token_type: "bearer", expires_in, tokenId }`. names must be 1 to 99 characters, `secondsToLive` is clamped to 60 seconds and one year.
- `POST tokens/revoke` with `{ tokenId }` deletes the token and returns `true`, or `false` if it does not exist. the client only removes the row on a truthy result.
- `POST tokens/enable` and `POST tokens/disable` with `{ tokenId }` set `state` and return `true`.

`Token` is `{ tokenId, name, description, state: "ENABLED" | "DISABLED", clientId, userId, issuedAt, expires_in, scope }`. `expires_in` is seconds from now, since the client renders `now + expires_in * 1000`. `scope` is `{ type: "universal", universal: {} }`, which the Scope dialog renders as full access.

## token format and storage

an access token is jwt shaped: base64url header, a payload with `sub`, `jti`, `org`, `realm`, `iat` and `exp`, and 32 random bytes as the third segment. the server keeps only its sha256, so the plaintext is shown once in the create dialog and never again. tokens are stored in the postgres `api_tokens` table with their owner, and survive restarts. each user sees their own tokens. [auth.md](auth.md) covers ownership and admin access.

## authentication

`authenticate(req)` in `server/services/multipass.ts` reads the bearer header, or the `PALANTIR_TOKEN` cookie when there is no header, and returns one of:

- `anonymous`: no credentials.
- `session`: the dev cookie `fossantir-dev-token`, or a session jwt minted by `server/lib/auth.ts` (third segment is base64 of `fossantir`).
- `token`: a stored, enabled, unexpired personal access token.
- `invalid`: anything else, including revoked, disabled and expired tokens.

every multipass endpoint answers `invalid` with a 401 `{ errorCode: "UNAUTHORIZED", errorName: "Default:Unauthorized", parameters: { reason } }`. `GET /multipass/api/whoami` returns `{ authenticated, via, userId, tokenId, username }` so an agent can check its token:

```
curl -H "Authorization: Bearer $TOKEN" http://localhost:5173/multipass/api/whoami
```

the entrypoint now checks requests with an Authorization header before service dispatch, captured responses, fallback stubs and websocket upgrades. malformed headers cannot fall back to cookies. valid session and personal tokens pass through; invalid, disabled, expired or revoked personal tokens receive 401. requests without an Authorization header keep the existing browser cookie flow.

## account endpoints

- `GET me` returns the user with attributes `multipass:given-name`, `multipass:family-name`, `multipass:email:primary`, `multipass:realm`, `multipass:organization`.
- `GET me/groups` returns `{ groups: [{ id, name }] }` from the store's group principals.
- `GET me/logins` and `POST user-logins` return `[{ loginTime }]` in epoch seconds for the user's active sessions.

## logo preference

`server/services/fossantir-settings.ts`:

- `GET /fossantir/api/settings` returns `{ logo: "pltcorp" | "cat" | "cat-bowtie" }`, default `cat-bowtie`.
- `PUT /fossantir/api/settings` with `{ logo }` saves it to `server/data/fossantir-settings.json` and returns the new value. other values get a 400.
- `GET /fossantir/api/settings/logo.svg?variant=<logo>&color=<hex>` serves the variant recoloured to a single fill, white by default. without `variant` it serves the saved choice.

`server/index.ts` reads the file on every shell request. with `pltcorp` it skips `patches/rebrand.js` entirely. otherwise it injects `/patches/rebrand.js?logo=<variant>`, and the patch swaps the upstream mark for `logo.svg?variant=<variant>`. the variants are `assets/logo-cat.svg` and `assets/logo-cat-bowtie.svg` (the same file as `assets/logo.svg`).

the picker is `patches/logo-picker.js`, injected only on the settings shell. it adds a "Fossantir" group with a "Logo" item to the real settings sidebar, reusing its Blueprint classes, and opens a dialog with the three options. saving PUTs the choice and reloads the page.

## profile editor verification

`838a9354...js` loads `profileFieldSettings` from `POST /people/api/profile/get-profile-field-settings` and reads `imageUrl.isEnabled` without a guard. the current people handler returns all eight fields with `isEnabled` and `isEditable`. `POST /people/api/profile/patch-profile` saves editable current-user fields to `server/data/people-profiles.json` with a temporary file and rename, then returns `{patchedProfile}`. profile reads include saved fields after reload or restart. `server/test/auth-bearer.test.ts` locks in the field settings and `server/test/narrative.test.ts` covers the patch/read path.
## groups

`server/services/_multipass-directory.ts` serves the group directory through multipass, with the exact `application/json` content type. groups come from `store.principals` and include `id`, `name`, and array-valued realm, organization and description attributes.

- `POST /internal/principal/groups` takes `{ query, cacheToken }` and returns `{ rows: [{ group, actions: [] }] }`. the query filters names without case sensitivity. no next page token means the seed list is complete.
- `POST /internal/principal/group` takes a group id and returns one row. `POST /administration/groups/bulk/load` takes group ids and returns matching group objects.
- `GET /groups/{id}` returns the group. `GET /administration/groups/{id}/members`, `/users`, `/member-managers` and `/manager-managers` return principal arrays. the seeded Everyone group contains Admin.
- `GET /me/groups` returns `{ groups }`. `PUT /groups/memberships/immediate` and `/all` take `{ principalIds }` and return `{ groupsByPrincipalId }` with typed principal references.
- `PUT /groups/contact-details`, `/member-expiration-settings`, `/expirations/members` and `/expirations/memberships` return maps under `groupContactDetails`, `groupMemberExpirationSettings`, `expirationsByGroupId` and `expirationsByPrincipalId`, filled from the stored group settings described under mutation coverage.

gatekeeper grants `multipass:view-group` for known group resources. the marking lookup at `POST /authz/markings/access/principals` returns `categoryAndMarkingIds` populated with default usable markings. `POST /authz/markings/access/organizations` returns an empty array format. the group approval-policy lookup returns an empty array. these let the detail page load without treating a generic stub as a list.

group creation and membership editing are implemented and persist to the local database. the directory tests cover filtering, missing groups, membership consistency, role-grant updates and invalid bearer tokens.

verified the group list, Everyone details and member summary in headless Playwright on port 5320 with no console errors. the focused directory and existing auth smoke tests pass, 22 tests in total.

## authorized applications

`GET /multipass/api/consent` returns an array of consent records. the local store has no authorized third-party applications, so it returns `[]`. the client in `ce36dd65...js` sorts this array by `client.displayName`. verified that the empty-state panel renders without console errors in headless Chromium on port 5341.

## groups

`POST /multipass/api/internal/principal/groups` returns `{rows: [{group}], nextPageToken}`. the group has `id`, `name`, and multipass attribute arrays. the client in `ce36dd65...js` reads `rows.map(row => row.group.id)` and stores the group objects separately. `GET /multipass/api/realms/internal-enabled` returns false because this enrollment uses the fossantir realm. verified that Groups lists Everyone without console errors on port 5341.

## tag creators

`POST /multipass/api/administration/principals` and `GET /multipass/api/administration/principals/{id}` resolve requested principal IDs across `accounts.ts` users and groups, `store.principals`, and fallback user principals (`{ ...me, id }`) for captured tag or category creators absent from the local store. `server/captured/compass/api/categories.body` also uses the local admin user ID (`78cdaabc-5f0d-49d8-a4c1-5251f635f027`), so `55435acc...js` resolves tag and category creators on `/workspace/settings/tags`.

## user search and settings sweep

`POST /multipass/api/search/v2/search` returns `{values: [{principal}], nextPageToken}`. `ce36dd65...js` reads `values.map(value => value.principal)` and distinguishes users by `username`. the handler filters by query and principal type, caps page size at 1000, and returns multipass attribute arrays for names, email, realm, and organization. the Users page now lists the local user.

the final headless Chromium sweep on port 5341 visited Profile, Account, Authentication, Authorized applications, Notifications, Tokens, Groups, Markings, Organizations, Tags, Users, Debug, and Logo with no console or page errors. Profile already rendered with the field settings in this checkout, so its old `isEnabled` todo was stale. this client has no separate Preferences sidebar entry. the sweep checked page loading, not every administrative mutation. passkey registration remains unimplemented, and tag creators missing from the local store remain unresolved.

## settings branch port

ported all six `todo/settings-sweep` fixes onto main and retained the newer directory handlers, group actions, descriptions, memberships and role grants. headless Playwright with `chromium.launch()` on port 5471 reproduced the consent sorting error, missing notification settings, failed user search and stalled authentication panel before the port. all 12 settings routes then loaded without console or page errors. notification preferences survived a reload and the check restored the original value. `scripts/settings/verify.ts` repeats the browser checks without external requests. all 303 server tests pass. passkey registration remains unimplemented and captured tags with unknown creators remain unresolved.

## current main port

reapplied `todo/merge-settings-sweep` while retaining main's notification inbox, acknowledgement handlers and directory behavior. the assigned merge item was already absent from `docs/todo.md`; removed the stale Groups and ProfileEditor entries carried by the source patch. headless Playwright with `chromium.launch()` on port 5501 reproduced the consent sorting exception before the port. all 12 settings routes then loaded with no console errors or page exceptions, and notification preferences survived reload before restoration. external browser requests and remote asset fetching were disabled. run `node --preserve-symlinks scripts/settings/verify.ts` with Playwright installed locally to repeat the check.

`npx biome lint` passed for the six changed TypeScript files with three existing import-protocol suggestions. `bun test server/test` reported 310 passing tests and one Contour failure, also reproduced in isolation and recorded in the todo list. passkey registration remains unimplemented and unknown tag creators remain unresolved.

## 2026-11-23 settings mutation recheck

reran the full `/workspace/settings` sweep in headless Playwright against a fresh local server on port 6341 and a dedicated postgres database. the check logged in through `POST /login/password`, opened Profile, Account, Authentication, Authorized applications, Notifications, Tokens, Groups, Markings, Organizations, Tags, Users and Debug, and collected page errors, console errors and failed requests. there were no page errors or console errors on any route. Notifications still persisted a checkbox toggle across reload and restored the original value. the only failed requests were aborted superseded GraphQL bulk queries during the first route transition, with no `[stub]` lines in the server log. this confirms that the todo line claiming the settings sweep only checked page loads was stale: the mutation coverage in this checkout is still real and proved.

## mutation coverage

every settings page was walked in headless Chromium on port 6395, and each mutation was checked by reloading the page. the scripts lived outside the repo. new handlers have unit tests.

- tokens: create, disable, enable, scope and revoke.
- profile: `patch-profile` and the profile picture. preferences: dark mode. notifications: see `scripts/settings/verify.ts`. debug: trace sampling is client-side state that survives reload. account and authorized applications have nothing to mutate.
- logo: `/workspace/settings/logo` opens the profile page, and the picker is the injected dialog described above.
- groups (`server/services/_multipass-group-settings.ts`, kv namespace `multipass-groups`): create returns the group object, since the client indexes it by `id`. members, member and manager managers, permissions, contact details (`NO_CONTACT_PREFERENCE` deletes them), member expirations, attributes, rename and delete all persist. manager lists are stored but do not grant anything, and writes stay admin-only. search lists groups under realm `palantir-internal-realm`, because the client's `isInternal()` check gates whether a group can be managed.
- users: pre-register, the realms endpoints, adding a user to internal groups, the organization column and delete. `twofamanager` admin search lists users with their two-factor status, see [auth.md](auth.md#two-factor).
- organizations: `PUT /multipass/api/organizations/{rid}` saves the description (kv `multipass-organizations`, in `control-panel.ts`). Create organization and the guest and permission screens link out to Control Panel. discoverability has nothing to change while there is only one org.
- roles (`server/services/roles2.ts`, kv `multipass-roles`): create, rename and delete role sets. create roles and edit their workflows, and changes save through the preview dialog. `/roles/v2/config` returns the org workflows plus three PROJECT-context workflows (`compass-view-workflow`, `compass-edit-workflow`, `compass-share-workflow`), an `operations` map of `{id, name, description}`, `project` and `organization` categories, `categoryOrder` and `templateRoles: {}`. preview activity payloads are `{operation}`, `{workflowId}` or `{roleId}`. the ORGANIZATION role set is hidden from the table by the client on purpose.
- tags: categories and tags can be created, renamed and deleted with no server change. a tag rename commits on blur, not on Enter. the tag panel opens only after its category is selected.
- markings (`server/services/markings.ts`, kv `multipass-markings`, key `state`): `POST /authz/markings/categories/v2` returns `{category, categoryPermissionInfo: {isPublic, organizationRids, permissions}}`. `GET|PUT|DELETE /categories/{id}` and `POST /categories/{id}/undelete` handle the rest of a category's lifecycle. markings go through `POST /categories/{id}/markings/v2` (returns `{marking, markingPermissionInfo: {permissions}}`), `GET|PUT|DELETE /markings/{id}` and `/markings/{id}/undelete`. PUT bodies carry `displayName`, `description`, `permissionsToAdd` and `permissionsToRemove` (role to principal id list), and categories also take `organizationRidsToAdd/Remove`. `POST /access` and `/access/all` return `{principalIdsByMarkingId}`. `POST /access/update` takes `[{markingId, principalIdsToGrant, principalIdsToRevoke}]` and returns 204. the org marking's guest list in `control-panel.ts` handles that request only when it names the org marking. `/usable` appends the stored categories, and admins can use and declassify the stored markings. deletes are soft, and the UI never offers them. markings are still not enforced.

deep links to `/workspace/settings/users/<id>` used to throw `Cannot read properties of undefined (reading 'id')` in `handleDirectlySelectRow`; the `ce36dd65...js` bundle is now served through a forced alias in `server/index.ts` that guards the stale user list, so the User details panel opens cleanly on a fresh load or redirect. see `docs/services/people.md`. passkey registration has its own todo line.
