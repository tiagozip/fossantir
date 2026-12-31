# oauth2-clients app

The bare `/workspace/oauth2-clients` route (with or without a trailing slash) opens Developer Console’s native **Standalone OAuth clients** tab at `/workspace/developer-console/?tab=standalone-oauth-clients`. The tab already exists in `f98b0af6…js`; a bundle alias makes the `tab` query parameter select it initially. The client’s `GenericApplicationsCountQuery` and `GenericApplicationsQuery` read `me.organization.availableClients` and filter out clients associated with a third-party application. The gateway reads locally stored Multipass clients, applies the same visibility rules as the REST listing, and omits secrets.

The shipped OAuth2 Clients shell itself is an authorization-code callback, not a management view. Requests carrying callback parameters at the index still redirect to `/workspace/oauth2-clients/callback` with the query intact. This avoids losing the parameters in the shipped client’s router. An ordinary visit does not create a grant or bypass consent.

## reproducible success sweep

Run through the shared limiter:

```
SWEEP_LOG=<server-log> node scripts/shells/oauth2-clients-sweep.cjs http://localhost:7420 sweep <password>
```

The wrapper creates an inbound application/client in the third-party application service and an outbound client in `/oauth2-clients/api/clients`. It points the outbound provider at this instance's real `/multipass/api/oauth2/authorize` and `/token` endpoints, creates a persisted session, checks the consent page and approves it. The returned URL is `/workspace/oauth2-clients?code=<one-time-code>&state=<session-state>`; it passes that URL to the standard `scripts/shells/sweep.cjs`.

After the browser loads, the wrapper checks `PUT /v0/clients/states/forUser` for `isAuthorized: true`, retrieves the encrypted grant through `/token/highTrust` and uses the stored bearer token to read `/api/v2/ontologies`. No canned token provider or replacement component is involved. Use a disposable database: each run creates its own application and clients, and authorization codes are single-use.

2026-11-28 fresh-database verification on port 7406: the real shipped app rendered "The authorization process succeeded!" with root HTML length 1187, zero chunk 404s, zero console/page errors, zero stubs and zero failed requests. The stored grant read ontologies successfully. No replacement chunks were needed. `server/test/oauth2-clients-routing.test.ts` additionally exercises the full HTTP chain: create an inbound and outbound client, issue a session, approve local consent, preserve the callback parameters on redirect, exchange the code, read back the persisted authorization state and use the resulting token to read ontologies.

The sweep exposed a duplicate `/oauth2-clients/api` service exported by `third-party-applications.ts` that intercepted outbound client creation and sessions. Removing that legacy alias leaves `oauth2-clients.ts` as the prefix's sole owner; inbound clients remain at `/third-party-application-service/api/applications/{rid}/clients`. `server/test/oauth2-clients-routing.test.ts` exercises real HTTP dispatch, secret redaction, session creation and query-preserving redirection.

## r13 verification

On port 7410, the bare-route sweep loaded Developer Console without console errors, missing chunks, stubs or failed requests. A browser check confirmed that the Standalone OAuth clients tab was selected; **View all clients** showed a real client created through `POST /multipass/api/clients`.

The existing seeded sweep is the supported verification URL generator. On port 7405 it rendered the native success text, root HTML length 1186, zero page errors, zero console errors, zero chunk 404s, zero stubs and zero failed responses. The stored grant successfully read ontologies. The HTTP regression now also asserts the initial unauthorized state, one-time-code replay rejection with the client-known Conjure error, and preservation of `error=access_denied` and session state through the callback redirect after denied consent. The two HTTP tests pass with 37 assertions.

## callback states

- No `code` or `state`, or invalid Base64 JSON `state`: the app renders its failure state and posts `oauth2:auth-code-flow-finished {succeeded:false}` to `window.opener`.
- `error`, `error_description`, `error_uri`: the RFC 6749 error explanation, description and link.
- State `{type:"oauth2Client", oauth2Client:{sessionId, clientId}}`: `PUT /oauth2-clients/api/v0/clients/{clientId}/sessions/{sessionId}/authorization` exchanges and persists the token.
- State `{type:"cdata", cdata:{sourceId}}` or `{type:"cdata", cdata:{sourceRid}}`: `UpsertCdataSourceAuthorizationCode` stores the CData code. Data Connection subsequently calls `AuthenticateCdataOauthSource`; revocation clears that grant.

The error view reads `Object.entries(error.parameters)`, so the handlers must always supply Conjure `parameters`. See [oauth2-clients service](../services/oauth2-clients.md) for the endpoint contracts.
