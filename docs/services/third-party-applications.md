# third-party-applications

service file: `server/services/third-party-applications.ts`

## what the corpus has

the extracted bundles contain no conjure call table for either service. `rg` finds no `call("...ThirdParty...")` or `call("...OAuth2...")` entries and no path literal containing `oauth2` or `third-party`. the oauth2-clients app chunk was not captured, so nothing here comes from the client. the only evidence is `docs/reference/endpoints.json`:

- `thirdPartyApplicationsApi` -> `/third-party-application-service/api`
- `oauth2ClientsApi` -> `/oauth2-clients/api`

the shapes below are our own, chosen to be easy to adapt once a real request is seen in the `[stub]` log.

## routing

a service file exports one default with one prefix, and it owns `/third-party-application-service/api`. the duplicate `/oauth2-clients/api` export was removed; that prefix belongs to `server/services/oauth2-clients.ts`, see `docs/services/oauth2-clients.md`.

## handlers

the path is scanned for the first segment named `applications` or `clients`, so any nesting such as `/applications/{rid}/clients` works. the segment before `clients` (or `?applicationRid=`) scopes the list and sets `applicationRid` on create.

- `GET .../applications`, `GET .../applications/list`, `POST .../applications/search` returns `{ values, data, nextPageToken: null }`
- `POST .../applications` stores the body in memory, returns it with `rid`, `createdAt`, `updatedAt`, `createdBy`
- `GET|PUT|POST|PATCH|DELETE .../applications/{rid}` reads, merges, or removes it, 404 `{ errorName: "NotFound" }` when missing
- `clients` behaves the same and also gets `clientId`, `clientSecret`, `redirectUris`, `grantTypes` and `ownerId`, the creating user. `findInboundClient(clientId)` exposes them to the oauth2 endpoints in `server/services/multipass-oauth2.ts`, see `docs/services/multipass-oauth2.md`
- `.../clients/{rid}/secret` and `.../rotate-secret` regenerate `clientSecret`

state is in memory and resets on restart.

## Hosted websites and client credentials

`server/services/app-hosting.ts` implements the public `ThirdPartyApplications` website api from the client bundles: `GET /api/v2/thirdPartyApplications/<rid>/website`, `versions` list, get and delete, `versions/upload` and `versions/uploadSnapshot` (a zip body with a `version` query parameter), `deploy` and `undeploy`. the shapes come from the api spec embedded in bundle `8507606a...js`: `Website` is `{thirdPartyApplicationRid, deployedVersion?, subdomains}`, `Version` is `{version}` and `ListVersionsResponse` is `{data, nextPageToken?}`. the deployed version is served at `/apps/<slug>/` behind the normal session check. `POST /multipass/api/oauth2/token` handles the client credentials grant for clients created under `/third-party-application-service/api/applications/<rid>/clients`, and clients now record `createdByUserId` so the token acts as that user. `server/test/app-hosting.test.ts` covers both. see [custom-apps.md](../guides/custom-apps.md).
