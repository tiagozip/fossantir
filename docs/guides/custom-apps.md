# Custom apps

this guide is for coding agents and people who want to build a small web app on top of fossantir data and host it on the same server. every request and response below was checked against a running server on 2026-11-26, and `server/test/app-hosting.test.ts` covers the hosting endpoints and `server/test/multipass-oauth2.test.ts` covers the token endpoint.

an app is a Developer Console application (a third-party application) with a hosted website. you upload a zip of static files as a version, deploy one version, and the server serves it at `/apps/<slug>/`. a page served there runs with the signed-in user's session, so plain `fetch("/api/v2/ontologies/...")` calls work same-origin with no token handling in the page.

## Scaffold

there is no build step and no SDK to install. a folder with an `index.html` is enough. start from `examples/apps/flight-ops`, which is three files:

- `index.html` has the markup and loads `app.js` as a module.
- `app.js` searches `flights` objects with filters and runs the `modify-flights` action.
- `style.css` has the styles, with a dark mode palette.

use relative urls for your own assets (`app.js`, not `/app.js`), because the app lives under `/apps/<slug>/`. an unknown path without a file extension returns `index.html`, so client-side routing works. an unknown path with an extension returns 404.

## Deploy

you need a personal access token. create one in the UI under account settings, or with a signed-in session:

```
POST /multipass/api/tokens
{"name": "deploy"}

200 {"access_token": "eyJ...", "token_type": "bearer", "expires_in": <seconds>, "tokenId": "..."}
```

then run the deploy script from the repo root:

```
FOSSANTIR_TOKEN=<token> bun scripts/apps/deploy.ts examples/apps/flight-ops \
  --name "Flight ops" --version 1.0.0 --url http://localhost:5173
```

it prints:

```
created application ri.third-party-applications.main.application.b4c33b60-...
uploaded version 1.0.0 with 3 files
deployed version 1.0.0
application ri.third-party-applications.main.application.b4c33b60-...
url http://localhost:5173/apps/flight-ops/
```

the flags are:

- `--app <rid>` deploys to an existing application. without it the script looks up an application by `--name` (or the folder name) and creates one if none exists.
- `--slug <slug>` picks the url segment on the first upload. the default is the application name in lowercase with dashes. the slug does not change after that.
- `--version <v>` sets the version string. it must start with a letter or digit and use only letters, digits, `.`, `_`, `+` and `-`, up to 64 characters. the default is a timestamp. a version can only be uploaded once.
- `--no-deploy` uploads without switching the live version.
- `--create-client` also creates an OAuth2 client for the application and prints `client_id` and `client_secret`. see the next section.

the script skips dotfiles and `node_modules`, zips the rest with no compression and calls the endpoints listed under "hosting endpoints".

## Call the API from outside the server

a page served under `/apps/<slug>/` needs nothing extra. a script, a backend or an app hosted somewhere else needs a bearer token. there are two ways to get one:

1. a personal access token, as in the deploy section. it acts as the user who created it.
2. the OAuth2 client credentials grant. create a client for your application (`--create-client`, or `POST /third-party-application-service/api/applications/<rid>/clients` with `{"name": "...", "grantTypes": ["CLIENT_CREDENTIALS"]}`), then exchange its id and secret:

```
POST /multipass/api/oauth2/token
content-type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id=<id>&client_secret=<secret>

200 {"access_token": "eyJ...", "token_type": "bearer", "expires_in": 3600, "scope": ""}
```

the endpoint also accepts the id and secret as HTTP basic auth, and a json body. a wrong secret returns `401 {"error": "invalid_client"}`, any other grant type returns `400 {"error": "unsupported_grant_type"}`. the token acts as the user who created the client, and falls back to the first active admin for clients created before that user was recorded. there is no separate service user and the `scope` field is not enforced. the token is listed with the user's other tokens and can be revoked there.

send it as `authorization: Bearer <token>`. CORS headers are not set, so a page on another origin cannot call the API from the browser. call it from a backend instead, or host the page on fossantir.

## Public ontology endpoints

all of these live under `/api/v2/ontologies`. the default ontology api name is `fossantir`. the `server/test/ontology-v2-*.test.ts` files cover each one in more detail.

list ontologies:

```
GET /api/v2/ontologies
200 {"data": [{"apiName": "fossantir", "displayName": "fossantir", "description": "fossantir default ontology", "rid": "ri.ontology.main.ontology.fossantir"}]}
```

list object types and action types:

```
GET /api/v2/ontologies/fossantir/objectTypes
GET /api/v2/ontologies/fossantir/objectTypes/flights
GET /api/v2/ontologies/fossantir/objectTypes/flights/fullMetadata
GET /api/v2/ontologies/fossantir/actionTypes
```

page through objects:

```
GET /api/v2/ontologies/fossantir/objects/flights?pageSize=2
200 {"data": [{"__rid": "ri.phonograph2-objects.main.object.flights.1", "__primaryKey": 1, "__apiName": "flights",
  "flight_id": 1, "origin": "JFK", "dest": "LAX", "delay_min": 12, "date": "2026-10-25"}, ...],
  "nextPageToken": "bzoy", "totalCount": "3"}
```

search with filters and ordering. `where` takes `eq`, `gt`, `gte`, `lt`, `lte`, `in`, `isNull`, the text operators and `and`, `or`, `not`:

```
POST /api/v2/ontologies/fossantir/objects/flights/search
{"where": {"type": "gte", "field": "delay_min", "value": 5},
 "orderBy": {"fields": [{"field": "delay_min", "direction": "desc"}]}, "pageSize": 10}

200 {"data": [{"flight_id": 3, "origin": "BOS", "delay_min": 45, ...}, {"flight_id": 1, ...}], "totalCount": "2"}
```

apply an action. the seeded ontology has `create-<type>`, `modify-<type>` and `delete-<type>` for every object type, and `objectRid` takes the primary key:

```
POST /api/v2/ontologies/fossantir/actions/modify-flights/apply
{"parameters": {"objectRid": 1, "delay_min": 27}}
200 {"validation": {"result": "VALID", ...}}
```

add `"options": {"mode": "VALIDATE_ONLY"}` to check without writing, or `"options": {"returnEdits": "ALL"}` to get the edits back. there are also aggregate, links, object sets, queries and time series routes, see the test files named above.

## Hosting endpoints

these follow the public `ThirdPartyApplications` API that the client bundles describe. `<rid>` is the application rid.

```
GET    /api/v2/thirdPartyApplications/<rid>/website
POST   /api/v2/thirdPartyApplications/<rid>/website/versions/upload?version=1.0.0   (body: zip, application/octet-stream)
POST   /api/v2/thirdPartyApplications/<rid>/website/versions/uploadSnapshot?version=...
GET    /api/v2/thirdPartyApplications/<rid>/website/versions?pageSize=&pageToken=
GET    /api/v2/thirdPartyApplications/<rid>/website/versions/<version>
DELETE /api/v2/thirdPartyApplications/<rid>/website/versions/<version>
POST   /api/v2/thirdPartyApplications/<rid>/website/deploy      {"version": "1.0.0"}
POST   /api/v2/thirdPartyApplications/<rid>/website/undeploy
```

the website body is `{"thirdPartyApplicationRid": "...", "deployedVersion": "1.0.0", "subdomains": ["/apps/flight-ops/"], "slug": "flight-ops"}`. `subdomains` holds a path rather than a hostname, because fossantir serves every app on one origin. upload accepts a zip with `index.html` at the root or inside one top-level folder such as `dist/`, which is stripped. it returns `{"version": "1.0.0"}`, `409` for a version that exists and `400` for a zip without `index.html`. you cannot delete the deployed version. snapshot versions are stored like normal ones and are not deleted after two days.

files are stored under `FOSSANTIR_APPS_DIR`, which defaults to `<data dir>/apps`.

## Test

1. run the server, deploy, then open `http://localhost:5173/apps/<slug>/` in a browser where you are signed in. without a session the server redirects to the login page and back.
2. check the api calls your page makes with curl and a bearer token before you write UI for them.
3. for the flight-ops example, `/apps/flight-ops/` lists 3 flights, filtering by a minimum delay of 10 leaves 2, and "Add 15 min delay" calls `modify-flights` and shows the new delay. this was checked in a browser on 2026-11-26.

## Limits

- the Developer Console website hosting tab (`/workspace/developer-console/app/<rid>/hosting/general`) does not render. its page chunk `44681` (`c9adc561...js`) is missing from the bundle corpus, so the deployed version only shows through the API and the app url.
- apps run with the full rights of the signed-in user. there is no per-app permission check and application restrictions are not enforced.
- the authorization code grant for third-party applications is not implemented.
