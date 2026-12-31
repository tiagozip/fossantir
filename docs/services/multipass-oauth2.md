# multipass-oauth2

file: `server/services/multipass-oauth2.ts`, prefix `/multipass/api/oauth2`. it is the authorization server that `@osdk/oauth` talks to: `createPublicOauthClient` (authorization code with PKCE) and `createConfidentialOauthClient` (client credentials). the paths come from `@osdk/oauth` 1.x, which builds them from `<base>/multipass/api/oauth2/{authorize,token,revoke_token}`. no workspace bundle calls them.

clients are the inbound clients of `server/services/third-party-applications.ts`: `POST /third-party-application-service/api/applications/{appRid}/clients` with `{name, redirectUris, grantTypes}` returns `clientId` and `clientSecret`. `grantTypes` takes `AUTHORIZATION_CODE` (the default) and `CLIENT_CREDENTIALS`. new clients record `ownerId`, the user who created them.

## routes

- `GET /authorize?client_id&response_type=code&redirect_uri&state&scope&code_challenge&code_challenge_method=S256` needs a session, so a signed-out browser goes through `/login` first and comes back. the redirect uri has to be one of the client's `redirectUris` exactly, otherwise the answer is a 400 json error and no redirect. it shows a small consent page naming the app, the user, the redirect host and the requested scopes. an approval is remembered per user and client in the kv namespace `multipass-oauth2` (key `grants`), so the next request for the same or fewer scopes redirects with a code straight away. a request for a scope the user has not approved yet, or `prompt=consent`, shows the page again. its form posts the same parameters plus `decision`. `allow` redirects with `code` and `state`, anything else redirects with `error=access_denied`. codes last two minutes and work once.
- `POST /token` (form encoded, outside the sign-in gate, rate limited per ip with the `auth` bucket):
  - `authorization_code` checks the client, the redirect uri and the PKCE verifier. a code without a challenge needs the client secret.
  - `client_credentials` needs the secret and the `CLIENT_CREDENTIALS` grant. the token acts as a service user that belongs to the client, created on the first grant with the username `oauth2-<clientId>` and the display name `<client name> (service user)`. it starts with no roles or groups, so it can read what everyone can read and needs explicit grants for the rest. disabling that user stops the client from getting tokens. the mapping lives in the `service-users` key of the same kv namespace.
  - `refresh_token` rotates: the old refresh token stops working. refresh tokens are only issued when the scope includes `offline_access` and last 30 days. they are stored hashed in the kv namespace `multipass-oauth2`.
  - the answer is `{access_token, token_type: "bearer", expires_in: 3600, scope, refresh_token?}`. access tokens are api tokens owned by the user with `clientId` set to the oauth client id, so they show up in the token list and the gate accepts them like any personal access token.
  - client authentication takes `client_id`/`client_secret` form fields or a `Basic` header.
- `POST /revoke_token` drops a refresh token or an access token issued to that client.

`/token` and `/revoke_token` get cors headers for origins in `FOSSANTIR_CORS_ORIGINS`, so a browser app can exchange its code.

## not done

## scopes

an access token issued with a non-empty `scope` is recorded in the `token-scopes` key, and `server/index.ts` checks every bearer request made with it through `oauth2ScopeDenial`. a token without scopes keeps the full rights of its user. the rules:

- `api:read-data` allows any read and `api:write-data` allows anything, on every path.
- otherwise only the public api is reachable: `/api/v1|v2/<family>/...` needs `api:use-<family>-read` or `api:<family>-read` for reads and the `-write` form for writes, where the family is the camelCase path segment in kebab case (`sqlQueries` becomes `sql-queries`). a write scope also covers reads.
- GET and HEAD are reads. a POST is a read when the path ends in `search`, `aggregate`, `count`, `load...`, `execute`, `query`, `getResults`, `getStatus`, `readTable` or `links`, and a write otherwise, so `actions/<name>/apply` needs write.
- anything else answers 403 `PermissionDenied` with the reason.

## not done

- ConsentService at `/multipass/api/consent` now lists and revokes the same grants through `server/services/multipass-consent.ts`. Browser verification of the settings consent page remains outstanding.
- applications in the Developer Console UI cannot edit clients, because the client settings pages need chunks that are not in the corpus.

## proof

`server/test/multipass-oauth2.test.ts` covers consent, remembered consent, `prompt=consent`, scope rules, service users, deny, PKCE, code reuse, refresh rotation, redirect uri checks, client credentials, wrong secrets and revocation. `examples/osdk-smoke/confidential.ts` lists flights with `createConfidentialOauthClient`. a headless chromium run on 2026-11-26 loaded a page from `http://localhost:6303` that used `createPublicOauthClient` against port 6302: it redirected to the consent page, came back with a code, exchanged it and listed three flights.

a curl run on 2026-11-26 against port 7048 with a `client_credentials` token scoped to `api:use-ontologies-read` got 200 from `GET /api/v2/ontologies` and from listing flights, and 403 from an action apply, `GET /api/v2/datasets/...`, `/compass/api/...` and `/multipass/api/me`. the second `GET /authorize` after an approval redirected with a code, and adding `prompt=consent` showed the page again.
