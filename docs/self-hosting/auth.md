# auth

every request needs a signed-in session or a bearer token. the only things served without one are `/login` and its own files (`/login/*`), `/logout`, `/multipass/api/logout`, `/assets/logo.svg` and `/favicon.ico`. a browser navigation without a session gets a 302 to `/login?return=<path>`, or to `/login/expired?return=<path>` when the browser still sends a session cookie the server no longer knows. everything else, including bundles under `/assets/content-addressable-storage`, captured responses, stubs and websocket upgrades, gets a Conjure 401.

the code lives in four places:

- `server/lib/accounts.ts`: postgres storage for users, groups, providers, sessions, passkeys, oidc identities and api tokens
- `server/lib/auth.ts`: cookies, the `PALANTIR_TOKEN` jwt and `authenticate()`
- `server/lib/login.ts`: the auth pages plus the setup, password, passkey, oidc and logout routes
- `server/lib/current-user.ts`: an `AsyncLocalStorage` that holds the signed-in user for the request

## storage

migration `server/db/migrations/050_auth.sql` creates these tables:

- `users`: id, username (unique, case-insensitive), display name, email, status (`active` or `disabled`), `is_admin`, created_at
- `password_credentials`: argon2id hashes from `Bun.password`
- `passkey_credentials`: credential id, public key, counter, transports, name
- `auth_providers`: `password`, `passkey` and any number of `oidc-*` rows, each with `enabled` and a `config` jsonb
- `oidc_identities`: provider id plus subject, mapped to a user
- `sessions`: the sha256 of the cookie value, user, created, expires, last seen, ip and user agent
- `groups` and `group_members`
- `org_admin_groups`, `user_organization_roles` and `group_organization_roles` (migrations `076_org_admin_groups.sql` and `082_organization_roles.sql`): direct and group-level organization role grants
- `api_tokens`: sha256 of the token, owner, name, state and expiry

on first start, tokens from the old `server/data/multipass-tokens.json` move into `api_tokens`, owned by the user whose id is `78cdaabc-5f0d-49d8-a4c1-5251f635f027`. that is the id the seed data uses for its owner, and the first admin always gets it, so existing resources stay with that person. the json file is renamed to `multipass-tokens.json.imported`.

the jwt signing key is a random secret kept in the `kv` table under `auth/jwt-secret`.

## sessions and the client token

a successful login sets two cookies:

- `FOSSANTIR_SESSION`: 32 random bytes, `HttpOnly`, `SameSite=Lax`, and `Secure` when the public url is https. the server stores only its sha256. this is the cookie the gate checks.
- `PALANTIR_TOKEN`: the jwt the client decodes itself (see the decoder notes below). `sub` is the user's uuid bytes, `sid` is the session hash, and the signature is an HMAC with the server secret. it is not an auth cookie. it is accepted as `Authorization: Bearer` only while its session row is alive, so logging out kills it too.

sessions last 14 days by default (`FOSSANTIR_SESSION_HOURS`). lookups are cached for 15 seconds, and `last_seen_at` is written at most once a minute. disabling a user, resetting their password or deleting them ends their sessions right away.

`/multipass/api/me`, `/users/current`, `/whoami` and `store.me` all return the signed-in user. `store.me` is an object with getters that read the request's user from `current-user.ts`, so services that read `me.id` for ownership see the real user without changes. outside a request it falls back to the first admin.

the client's sign-out menu item navigates to `{multipassApi}/logout`, which is `/multipass/api/logout` after the host rewrite. it deletes the session, clears both cookies and redirects to `/login/signed-out`. `/logout` does the same.

## login pages

the auth pages are one small react app built on Blueprint, the library the client itself uses (`web/login.tsx`, styles in `web/login.css`). `server/lib/webapps.ts` bundles it on first use and `server/lib/login.ts` serves the html shell, `/login/app.js` and `/login/app.css`. nothing generated is committed. the pages follow the light and dark theme and copy the upstream layout: a bare centered column with the platform logo, a username step and a password step. the logo is the admin's platform logo from the control panel, or the default cat. the footer defaults to "This is a self-hosted [fossantir](https://github.com/tiagozip/fossantir) instance". admins can edit or hide it under Access, then Sign-in methods. it is stored through `/fossantir/api/admin/login-page` and accepts `[text](https://url)` links. the word of the upstream product never appears in these pages, their bundle, their stylesheet or the logo, and `server/test/login-pages.test.ts` fetches every page and checks it.

- `/login`: asks `/login/methods` which methods are on and shows only those. `?error=<text>` shows the text in a callout.
- `/login/passkey`: a page that only offers the passkey prompt, with a link back to the password form.
- `/login/expired`: where a request with a stale session cookie lands. its button returns to `/login` and keeps the `return` path.
- `/login/signed-out`: where `/logout` and `/multipass/api/logout` land.
- `/login/error?message=<text>`: where a failed oidc sign-in lands, including the callback.
- `/login/2fa`: the code prompt after a password or identity provider sign-in, or the setup screen when two-factor is required and the user has none yet.
- `/login/account`: account security for the signed-in user. two-factor setup, recovery codes, passkeys, password change and sessions. the account menu in the workspace links to it through `patches/account-security.js`.

login methods:

- username and password: `POST /login/password`
- passkey: `POST /login/passkey/options`, then `POST /login/passkey/verify`. this uses discoverable credentials, so you don't type a username. `@simplewebauthn/server` 13 works under bun.
- one button per enabled oidc provider: `GET /login/oidc/<id>`

when no users exist, `/login` shows a setup form instead. `POST /login/setup` creates the first admin with a password, signs them in and offers to register a passkey (`/login/passkey/register/options` and `/register/verify`, which need a session). setup takes an advisory lock and refuses with 409 once any user exists.

all `POST` routes refuse cross-site requests by checking `Origin`. failed logins are counted per ip (30 per 10 minutes) and per username (8 per 10 minutes) and then answer 429. `FOSSANTIR_LOGIN_IP_LIMIT` and `FOSSANTIR_LOGIN_USER_LIMIT` change the limits. behind a proxy, set `FOSSANTIR_TRUST_PROXY=1` so the ip comes from `X-Forwarded-For`.

## oidc

oidc uses `oauth4webapi` with the authorization code flow and PKCE (S256), plus state and nonce. discovery comes from `<issuer>/.well-known/openid-configuration` and is cached for an hour. the redirect uri is `<public url>/login/oidc/<provider id>/callback`. plain http issuers are allowed only on localhost, or anywhere when `FOSSANTIR_OIDC_ALLOW_HTTP=1`.

provider config fields:

- `protocol`: `oidc` (the default) or `oauth2` for providers without OpenID Connect, such as Discord and GitHub
- `issuer` for `oidc`, or `authorizationEndpoint`, `tokenEndpoint` and `userinfoEndpoint` for `oauth2`
- `clientId`
- the client secret: send `clientSecret` with the secret itself and the server stores it encrypted with AES-256-GCM, keyed off the instance signing key, in `clientSecretSealed`. a value like `env:NAME` or `file:NAME` is stored as `clientSecretRef` instead and read from an environment variable or `FOSSANTIR_SECRETS_DIR/NAME`. the admin api never returns either, only `hasClientSecret`. with no secret the client is public and relies on PKCE.
- `subjectClaim` and `emailVerifiedClaim`: for `oauth2`, the user info fields that hold the stable user id and the email verification flag, `id` and `email_verified` by default
- `preset`: which preset the provider came from. `github` also reads `/user/emails` to find the primary verified address, because `/user` often has no email
- `scopes`, which always include `openid`
- `usernameClaim`, `emailClaim`, `displayNameClaim`, defaulting to `preferred_username`, `email` and `name`
- `allowedEmailDomains`: when set, other domains are refused
- `autoCreateUsers`: creates an account on first sign-in. when it's off, only identities linked to an existing account get in.
- `defaultGroups`: group names or ids that new accounts join
- `groupsClaim` and `groupMapping`: group sync. `groupMapping` maps a value of the `groupsClaim` claim (an array or a space or comma separated string) to a fossantir group name or id. on every sign-in the user joins each mapped group whose value is in the claim and leaves each mapped group whose value is not. groups that appear in no mapping are never touched, so manual memberships survive. `server/test/auth.test.ts` covers this against the mock issuer.

a returning identity matches on provider plus `sub`. a new identity links to an existing user with the same email unless the id token says `email_verified: false`, and otherwise gets a new account when auto-create is on.

### presets

the Access app's Add provider menu fills in Google, Microsoft, GitLab, Discord and GitHub, plus blank OpenID Connect and OAuth 2.0 forms. the dialog picks the provider id before saving, so it shows the redirect uri right away for you to register with the provider. an `oauth2` provider uses the same `/login/oidc/<id>` routes and redirect uri as an `oidc` one, with PKCE and state but no nonce or id token. it builds the claims from the user info response, so the username, email, display name, domain, auto-create, default group and group mapping settings work the same way.

## captcha

password sign-in always needs a [Cap](https://trycap.dev) token, and there is no setting to turn it off. the password step of `/login` shows the Cap widget, styled to match the Blueprint login page in light and dark mode, and the Log in button stays disabled until it is solved. `server/lib/login.ts` runs `@cap.js/server` in memory and serves:

- `POST /login/cap/challenge` and `POST /login/cap/redeem`, the widget's api, rate limited with the `auth` limiter
- `GET /login/cap/cap_wasm_bg.wasm` and `/login/cap/hashwx.wasm` from `@cap.js/wasm`, so the widget never loads anything from a cdn

`POST /login/password` takes the redeemed token as `capToken` and refuses the request with 400 when it is missing, used or wrong. each token works once, so a failed login resets the widget. `FOSSANTIR_CAP_DIFFICULTY` sets the proof of work difficulty, 4 by default. the test server in `server/test/auth-server.ts` uses 1 to stay fast. scripts and tests that log in with a password get a token from `scripts/cap-token.cjs`, which solves the challenge in Node. on a dev instance, `FOSSANTIR_CAP_DISABLED=1` skips the token check on `POST /login/password` so scripts can post a password directly. it is ignored when `NODE_ENV` is `production`, and the widget still shows in the browser.

## two-factor

users turn on TOTP two-factor at `/login/account`. the secret is sealed with the instance signing key and stored by `server/services/twofamanager.ts`, which also keeps 10 single-use recovery codes as sha256 hashes, rejects a code from a time step that was already used, and locks the user out for 15 minutes after 5 wrong codes.

each sign-in method has a two-factor setting, stored as `TWO_FA` or `EXTERNAL` in the `mfa-methods` kv namespace. it is the same value the control panel's MFA setting writes through `/control-panel/api/mfa/provider/<rid>/method/<method>`, and the Two-factor column in the Access app's Sign-in methods tab switches it too.

- a password sign-in asks for a code when the user has two-factor on. when the password method is set to `TWO_FA`, a user without two-factor has to set it up before they get a session, and nobody can turn it off.
- an oidc, oauth2 or saml sign-in asks for a code only when that provider is set to `TWO_FA`, with the same setup step for users who have none. otherwise the identity provider handles it.
- a passkey sign-in never asks, because the passkey already is a second factor.

until the code is right, the browser only holds a `FOSSANTIR_2FA` cookie scoped to `/login` that is good for 10 minutes and 5 tries. admins see who has two-factor on in the Access app's Users tab, and turning it off for a user also ends their sessions. the api is `DELETE /fossantir/api/admin/users/<id>/2fa`.

## account security

`/login/account` calls `GET /login/account/state`, `POST /login/account/2fa/start`, `/2fa/confirm`, `/2fa/recovery` and `/2fa/disable`, `POST /login/account/password`, `DELETE /login/account/passkeys/<id>` and `DELETE /login/account/sessions/<id>`. changing the password ends every other session. these routes need a session and refuse cross-site requests.

## saml

Create a SAML provider in Control Panel, refresh its IdP metadata, configure the SP entity ID and enable the provider. Register the entity ID with the IdP and set the ACS URL to `<public origin>/login/saml/<provider id>/callback`. Use HTTPS for cross-site POST callbacks. The login page redirects to the metadata's HTTP-Redirect SSO service. Configure the IdP to sign both the response and assertion; the server checks the metadata certificate, issuer, audience, recipient, time bounds, request ID and browser state before issuing a normal session. If the IdP requires signed requests, configure the SP key pair too.

Users link by provider, issuer and NameID, not email. A first login creates an unprivileged account unless `autoCreateUsers` is false. Pending requests last five minutes and are process-local; deployments with multiple instances need sticky routing for start and callback.

## admins and organization roles

both users and groups can hold organization roles (`user_organization_roles` and `group_organization_roles`), and group members inherit every role granted to their groups:

- `organization-administrator` (`Organization administrator`): full administrative access (`isAdmin = directAdmin || adminViaGroup`, synchronized with `users.is_admin` and `org_admin_groups`)
- `organization-user-administrator` (`Organization user administrator`): pre-register, manage and delete users (`multipass:administer-user`, `multipass:preregister-user`, `organization:users`)
- `organization-group-administrator` (`Organization group administrator`): create, rename, configure and delete groups and manage group memberships (`multipass:create-group`, `multipass:change-group`, `multipass:delete-group`, `multipass:manage-group-members`, `organization:groups`)
- `organization-marking-administrator` (`Organization marking administrator`): administer markings, categories and cross-organization guest access (`gatekeeper:administer-category`, `gatekeeper:administer-marking`, `organization:create-category`, `organization:manage-cross-organization-permissions`)
- `organization-application-builder` (`Organization application builder`): manage OAuth 2.0 clients, outbound applications and Marketplace organization settings (`multipass:create-client`, `multipass:manage-client`, `organization:application-builder`, `organization:manage-outbound-applications`, `marketplace:manage-org-settings`)
- `organization-data-governance-officer` (`Organization data governance officer`): manage governance settings, principal visibility and scoped sessions (`organization:data-governance-officer`, `organization:manage-scoped-sessions`, `organization:edit-principal-visibility-settings`)
- custom organization roles created in Control Panel (`/multipass/api/roles/v2/*`)

admins (`isAdmin`, whether granted directly on the user or inherited from a group holding `organization-administrator`) can open `/workspace/control-panel`, `/workspace/resource-management`, `/workspace/fossantir-connections`, `/workspace/fossantir-access`, `/fossantir/admin` and its subpages, and call `/control-panel/api/*` and `/fossantir/api/admin/*`. non-admin users who hold scoped organization roles (`organization-user-administrator`, `organization-group-administrator`, etc., directly or via a group) receive the matching Multipass, Organization and Gatekeeper operations in `server/services/gatekeeper.ts` and `server/services/_multipass-directory.ts`. the server refuses to remove the last active admin (across direct user grants, group role grants, group deletions and group membership changes) or the last enabled login method, and you can't demote or disable yourself.

shells for admins load `patches/admin-link.js`. it clones the sidebar's Support entry into an Admin entry right below it, which opens the control panel. Connections and Access, the Blueprint apps described below, are in the control panel's own sidebar. shells for everyone else load `patches/non-admin.js`, which hides links and launcher entries for the control panel and resource management.

## control panel

the control panel's Authentication page (`/workspace/control-panel/enrollment/<rid>/authentication`) lists the providers from postgres. password and passkey show up as built-in providers. Add provider creates a disabled oidc draft, and enable, rename, delete and the oidc edit fields (issuer, client id, scope, claim mappers, client secret as a reference) map onto the same rows. the oidc detail page renders too.

the settings Users and Groups screens work on real data. admins (and users with `organization-user-administrator` or `organization-group-administrator`) can pre-register users, delete accounts, create, rename and delete groups and change group members, all in the native screens. in the Control Panel Organization permissions screen (`/workspace/control-panel/organization/<rid>/organization-permissions`), both users and groups can be granted `Organization administrator` and any other built-in or custom organization role (`/multipass/api/organizations/role-grants` and `/multipass/api/organizations/role-grants/update`). granting or revoking `organization-administrator` on a user or group updates `user_organization_roles` / `group_organization_roles` as well as `users.is_admin` / `org_admin_groups`, so group members immediately inherit or lose admin access. the native user directory's GraphQL list reads real users, and `createStargateUser`, `updateStargateUser`, `setStargateUserEnabledStatus`, `resetStargateUserAccount` (which ends sessions) and `deleteStargateUser` map onto accounts.

what has no native screen lives in the Access app: password resets, signing a user out everywhere, passkeys, active sessions, and the oidc settings the control panel can't edit (allowed email domains, creating accounts on first sign-in and default groups).

## access app

`/workspace/fossantir-access` is a Blueprint app inside the workspace shell, see [blueprint-apps.md](../apps/blueprint-apps.md). admins only. its api is `/fossantir/api/admin/*` in `server/services/fossantir-admin.ts`:

- People: view direct and group-inherited organization roles, assign organization roles to users, reset a password, sign a user out everywhere, list and remove passkeys
- Groups & roles: view groups and their members, and assign `Organization administrator` and other organization roles to groups
- Sign-in methods: turn password, passkeys and each oidc provider on or off, add, edit and delete oidc providers, and read the redirect uri to register with the identity provider
- Active sessions: every live session with address, browser and expiry

api: `GET/POST /fossantir/api/admin/providers`, `PUT/DELETE /providers/<id>`, `GET /roles`, `GET/POST /users`, `PUT/DELETE /users/<id>`, `POST /users/<id>/password`, `DELETE /users/<id>/sessions`, `GET /users/<id>/passkeys`, `DELETE /users/<id>/passkeys/<id>`, `GET/POST /groups`, `PUT/DELETE /groups/<id>`, `GET /tokens`, `DELETE /tokens/<id>`, `GET /sessions`.

`/fossantir/admin/auth` redirects to the Access app.

## email invitations

Set `FOSSANTIR_PUBLIC_URL` to your public origin and `FOSSANTIR_SMTP_URL` to your mail transport. An admin can `POST /fossantir/api/admin/invitations` with `email` and optional `displayName`. The new account starts disabled. The email contains a single-use link valid for 72 hours; following it and submitting a password activates the account. The API does not return the link. Admins can list invitations or revoke a pending invitation with `DELETE /fossantir/api/admin/invitations/<id>`.

## personal access tokens

the settings Tokens page uses `/multipass/api/tokens*` as before (see `settings.md`). `GET /tokens` lists only your own tokens, and admins can pass `?all=true`. revoke, enable and disable work on your own tokens, and admins can act on anyone's. a token acts as its owner, and it stops working when the owner is disabled or deleted.

## client decoder notes

the workspace `InactivityDialog` ("your session has expired") reads the `PALANTIR_TOKEN` cookie and decodes it as a jwt in the browser. module `705963` needs three segments and a future `exp`. module `fdad6ed...` reads `sub` as 16 raw uuid bytes. module `930a...` reads `sid`. segments are standard base64 with padding stripped, because the client splits the cookie on `=`. the shell response sets the cookie before any client script runs, so `patches/client-config.js` never writes its fallback value.

## rate limits

`server/lib/rate-limit.ts` enforces sliding-window per-user (or per-IP when unauthenticated) rate limits across every endpoint that writes to Postgres or calls an external provider, returning `429` with `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining`:

- `pgWrite` (`FOSSANTIR_RATE_LIMIT_PG_WRITE_RPM`, default 600/min): applied in `server/index.ts` before dispatching any state-mutating HTTP request (`POST`, `PUT`, `PATCH`, `DELETE`) that flushes to Postgres (`server/lib/store.ts`, `kvWriter`, `accounts.ts`, `llm-providers.ts`, `workspace-settings-store.ts`, `compass-state.ts`, `ai-fde-store.ts`, `aip-settings.ts`, `eddie.ts`, `monocle.ts`, `opus-server.ts`, `carbon.ts`, `marketplace-install.ts`, `deployed-apps.ts`, `foundry-sql-server.ts`), and inside `fossantir-admin`, `fossantir-connections`, and `connectors` mutation routes.
- `data` (`FOSSANTIR_RATE_LIMIT_DATA_RPM`, default 120/min): applied to `/fossantir/api/data/*` dataset creation, row ingestion, and metadata endpoints.
- `llm` (`FOSSANTIR_RATE_LIMIT_LLM_RPM`, default 60/min): applied to language model completion streams (`server/lib/llm-completion.ts` via `/language-model-service/api/llm/v3/completion/*/streamCompletionChunk`, `aip-analyst`, `aip-assist`, and `/fossantir/api/ai/*`) and model discovery (`POST /fossantir/api/ai-models/{id}/models`).
- `external` (`FOSSANTIR_RATE_LIMIT_EXTERNAL_RPM`, default 300/min): applied to Google Maps tile and attribution proxy requests (`/fossantir/tiles/google/*`), custom connector sync pulls (`POST /fossantir/api/connectors/{id}/sync`), external connection probes and introspection (`/fossantir/api/connections/{rid}/test`, `/schemas`, `/tables`, `/columns`, `/register`), and outbound ClickHouse and Postgres runner queries (`runOn` in `server/query/connections.ts`).
- `auth` (`FOSSANTIR_RATE_LIMIT_AUTH_RPM`, default 60/min): applied to setup (`POST /login/setup`), passkey registration (`POST /login/passkey/register/*`), and OIDC redirect/callback (`GET /login/oidc/*`), alongside the failed-login limiters (`FOSSANTIR_LOGIN_IP_LIMIT` and `FOSSANTIR_LOGIN_USER_LIMIT`) on `/login/password` and `/login/passkey/*`.

## tests

- `server/test/auth-2fa.test.ts`: the two-factor prompt after a password, recovery codes and their single use, the setup step when two-factor is required, an oauth2 provider against a mock server with a pasted secret that never comes back from the api, the two-factor step on that provider, and the account page's session and password routes
- `server/test/auth.test.ts`: the gate before setup, setup running once, password login, wrong password and rate limit, cross-site refusal, logout, 403 for non-admins, token ownership, disabling a user, and oidc against a mock issuer started inside the test
- `server/test/auth-bearer.test.ts`: bearer enforcement across services, the token lifecycle, and the jwt dying with its session
- `server/test/auth-server.ts`: starts a server on its own fresh database and signs in

passkeys were checked in headless chromium with a CDP virtual authenticator: setup, registering a passkey, then signing in with it.
