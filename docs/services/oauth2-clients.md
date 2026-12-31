# oauth2 clients

`oauth2ClientsApi` maps to `/oauth2-clients/api`. the module is `server/services/oauth2-clients.ts` and it owns the whole prefix. The former duplicate alias in `third-party-applications.ts` was removed because it intercepted `/clients` and `/clients/{id}/sessions` under the same prefix; inbound clients continue under `/third-party-application-service/api`. non-secret client metadata and sessions are persisted in the `kv` table under the `oauth2-clients` namespace (`clients`, `sessions`, `grants`, `cdata-grants`), while client secrets (`externalClientSecret`), user OAuth grant tokens (`accessToken`, `refreshToken`) and CData OAuth tokens/codes are encrypted at rest with AES-256-GCM in `encrypted_credentials` (`server/lib/credentials.ts`, `server/db/migrations/080_credentials.sql`).

## contract from the bundles

the oauth2-clients app (`f5f6251c...js`) is only the redirect target of an authorization-code flow. it is not a client management UI. `/workspace/oauth2-clients` redirects client-side to `/workspace/oauth2-clients/callback` and would drop the query string, but the server redirects first and preserves `code` and `state` on `/callback`. A live OAuth round trip is reproducible with `scripts/shells/oauth2-clients-sweep.cjs` (see `docs/apps/oauth2-clients.md`). the module uses that path as the default `redirect_uri`.

routes taken from the Conjure client (`Oauth2ClientTokensService`, `OutboundAppsSearch`):

- `PUT /v0/clients/{clientRid}/sessions/{sessionId}/authorization` with `{authorizationCode}`. the server posts the code to the client's `tokenEndpoint` (`grant_type=authorization_code`, `redirect_uri`, `client_id`, `client_secret`), stores the token for the current user and returns 204.
- `PUT /v0/clients/{clientRid}/authorization` is the same without a session.
- `PUT /v0/clients/forResources` accepts a body containing `resourceRids` (also tolerates `rids`, `values` or an array) and returns the clients scoped to each resource (or all clients when none are scoped) as `{foundryResourceOauth2Clients, values}`.
- `PUT /v0/clients/states/forUser` accepts `clientRids` (also tolerates `rids`, `values` or an array) and returns `{oauth2ClientUserAuthStates, values}` with one state per client, `isAuthorized` based on the stored current-user grant, a persisted `sessionId` and Base64 JSON `state`, and a ready-to-open `authorizationUri` and `approvalMessageText`.
- `PUT /v0/clients/{clientRid}/token/highTrust` and `GET /v0/clients/{clientRid}/user/{userId}/webhook/{webhookRid}/token` return `{accessToken, tokenType, expiresAt}`, or 403 `Oauth2AuthorizationRequired` when the user has no unexpired grant.
- `PUT /v0/clients/{clientRid}/user/{userId}/invalidateToken` drops the grant and returns 204.
- `GET /v1/outbound-apps/search/oauth2-apps/searchDisplayInfo?pageToken=` returns `{oauth2OutboundApps:[{rid,metadata:{name,description}}], nextPageToken}`. the webhooks bundle (`bf32e497...js`) calls it for the outbound application select.
- `PUT /v1/outbound-apps/search/oauth2-apps/getBulkDisplayInfo` returns `{oauth2OutboundApps:{[rid]:{rid,metadata}}}`.

the graphql gateway resolves:

- `outboundApplicationsUserAuthStates` on `ActionType`, `FunctionVersion`, `MagritteSource` and `WebhookVersion` (`ActionTypeUserOauthStatesQuery`, `PublishedFunctionUserOauthStatesQuery`, `SourceUserOauthStatesQuery`, `WebhookUserOauthStatesQuery`, `UseOauthDialogPropsWebhookQuery`), returning `OutboundApplicationUserAuthState_Valid` when a grant exists or `OutboundApplicationUserAuthState_RequiresAuth` with `approvalMessage` and a session-backed `authorizationEndpointUrl`.
- `oauthClient(id)` (`ClientDetailsQuery`, `ClientEditorQuery`).
- `upsertMagritteCdataSourceAuthorizationCode(sourceRid, authorizationCode)`, `authenticateMagritteCdataOauthSource(sourceRid)` and `revokeMagritteCdataOauthToken(sourceRid)`, plus `hasInteractiveCdataOauth`, `cdataOauthAuthorizationUrl` and `lastKnownCdataOauthAuthenticationStatus` on `MagritteSource` (`GetAuthorizationUrlQuery`, `CdataSourceInformationQuery`, `AuthenticateCdataOauthSource`, `RevokeCdataOauthToken`). the callback page calls `upsertMagritteCdataSourceAuthorizationCode` when the state carries `cdata`, Data Connection calls `authenticateMagritteCdataOauthSource` to consume the one-time authorization code and mark the source `MagritteCdataOauthAuthenticatedStatus`, and `magritte-coordinator` checks `isCdataSourceAuthenticated` on `/explore/table-based/{sourceRid}/...` and `/sources/{sourceRid}/status`.

errors are conjure bodies with `errorCode`, `errorName`, `errorInstanceId` and `parameters`. the client does `Object.entries(error.parameters)`, so a body without `parameters` crashes the callback page. a failed token exchange returns 502 `Oauth2ClientTokensService:Oauth2FlowFailed` (provider sent an `error`) or `UnexpectedResponseFromOauth2Server` with `authorizationUri` and `approvalMessageText`, which the page renders.

## client management and session routes

control panel's outbound-applications chunk (`36364`) is not present in the shipped bundle set, so `/clients` provides REST management and session initiation matching `ClientDetailsQuery` (`id`, `name`, `hasThirdPartyApplication`, `settings.clientUser`):

- `GET /clients` returns `{values, nextPageToken}`. `pageSize` defaults to 100 with a maximum of 1000, and `pageToken` is a numeric offset.
- `POST /clients` takes a nonempty `name` and optional `description`, `redirectUris`, `scopes`, `resourceRids`, `authorizationEndpoint`, `tokenEndpoint`, `externalClientId` and `externalClientSecret`. the secret is stored but never returned; `settings.hasExternalClientSecret` reports whether it is set.
- `GET`, `PUT` and `DELETE /clients/{clientId}`. delete also removes the client's grants and sessions.
- `POST /clients/{clientId}/sessions` creates a persisted OAuth2 session and returns `{sessionId, clientId, clientRid, state, authorizationUri}` where `state` encodes `{type:"oauth2Client", oauth2Client:{sessionId, clientId}}` as Base64 JSON.
- `GET /authorize` and `POST /token` provide a built-in local OAuth2 authorization and token exchange endpoint pair that redirects to `/workspace/oauth2-clients/callback?code=...&state=...`.

## verification

driven with headless chromium against a local fake provider on `/workspace/oauth2-clients/callback`: a good code returns 204 and shows "The authorization process succeeded!", a rejected code shows the Oauth2FlowFailed screen, and `?error=access_denied` shows the error code, description and uri. state survives a server restart.

The two token operations are also exposed through `/ai-fde/api/v0/clients` by `oauth2-client-tokens.ts`, forwarding to the existing encrypted grant store and real authorization-code exchange. Webhook token reads are restricted to the acting user. `oauth2-client-tokens.test.ts` uses a local token provider and verifies changed codes replace the stored token.

tests: `server/test/oauth2-clients.test.ts` and `server/test/oauth2-clients-routing.test.ts` (HTTP dispatch regression).

`server/test/outbound-apps-registry.test.ts` also routes all six `OutboundAppsRegistry` operations through `/ai-fde/api/v1/outbound-apps/registry`: create, organization listing, update, bulk reads, session data deletion, and app deletion, with PostgreSQL-backed readback.
