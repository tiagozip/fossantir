# building apps with the OSDK

the official TypeScript packages work against fossantir without changes: `@osdk/client`, `@osdk/foundry` (the platform SDK) and the generated ontology SDKs that `@osdk/foundry-sdk-generator` writes. this guide covers getting a token, generating an SDK package into fossantir's own npm registry, installing it and calling the ontology from a script or a browser app.

everything here was checked on 2026-11-26 with `@osdk/client` 2.94.0, `@osdk/foundry` 2.88.0 and `@osdk/foundry-sdk-generator` 2.94.0 from npmjs. `server/test/osdk-end-to-end-capability.test.ts` also exercises a registered external app's authorization-code PKCE login over HTTP, lists seeded flights through `@osdk/client` with its resulting bearer token, and runs the pinned official generator against the ontology using that same read-scoped token. `server/test/osdk-sdk.test.ts` checks publishing a generated SDK package; executing an installed published package after PKCE authorization remains a separate integration test.

## a token

sign in, open Settings, then Tokens, and create a personal access token. the same call over http is `POST /multipass/api/tokens` with `{name}` while signed in, and the answer carries `access_token`. every example below sends it as `Authorization: Bearer <token>`.

the ontology rid is `ri.ontology.main.ontology.fossantir` and its api name is `fossantir`.

## without generating anything

`@osdk/client` loads metadata at runtime, so a plain definition object is enough to start:

```ts
import { createClient } from "@osdk/client";

const client = createClient("http://localhost:5173", "ri.ontology.main.ontology.fossantir", async () => token);
const flights = { type: "object", apiName: "flights" } as never;
const page = await client(flights).fetchPage({ $pageSize: 10 });
```

you lose the property types this way. `examples/osdk-smoke/smoke.ts` lists, filters, aggregates, applies the create and modify actions and runs a query like this, and it also calls `Ontologies.OntologiesV2.list` from `@osdk/foundry`:

```sh
cd examples/osdk-smoke && bun install
FOSSANTIR_URL=http://localhost:5173 FOSSANTIR_TOKEN=<token> bun run smoke.ts
```

## generating a typed SDK

fossantir runs the official generator for you and publishes the result to an artifacts repository's npm layout, which is what the Developer Console's "generate new version" does upstream.

1. make an artifacts repository, in the Artifacts app or with `PUT /artifacts/api/repositories` and `{name, parentCompassRid}`.
2. ask for a version:

```sh
curl -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"repositoryRid":"<repo rid>","packageName":"@acme/flights-sdk","version":"1.0.0",
       "objectTypes":["flights","airports"],"actionTypes":["create-flights","modify-flights"],
       "queryTypes":["sumOrderAmounts"]}' \
  http://localhost:5173/fossantir/api/osdk/sdks/generate
```

the answer has the `registry` url and an `install` command. generation takes about ten seconds. the server runs the generator that `bun install` placed in `node_modules`, so generation needs no npmjs access. `FOSSANTIR_OSDK_GENERATOR` can point at another copy (see `docs/services/osdk-sdk.md`).

3. install it with npm. scope the registry to your package scope in an `.npmrc` next to your app:

```
@acme:registry=http://localhost:5173/artifacts/api/repositories/<repo rid>/contents/release/npm/
//localhost:5173/artifacts/api/repositories/<repo rid>/contents/release/npm/:_authToken=<token>
```

then `npm install @acme/flights-sdk@1.0.0 @osdk/client`. bun reads the same file.

4. use it:

```ts
import { createClient } from "@osdk/client";
import { $ontologyRid, createFlights, flights } from "@acme/flights-sdk";

const client = createClient("http://localhost:5173", $ontologyRid, async () => token);
const late = await client(flights).where({ delay_min: { $gt: 15 } }).fetchPage();
const byOrigin = await client(flights).aggregate({ $select: { $count: "unordered" }, $groupBy: { origin: "exact" } });
await client(createFlights).applyAction({ flight_id: 42, origin: "LIS", dest: "OPO" });
```

`examples/osdk-smoke/generated.ts` does all four steps against a running server: it makes a repository, generates `@fossantir-smoke/sdk`, npm installs it into `examples/osdk-smoke/app`, typechecks `app/main.ts` with `tsc` and runs it.

```sh
FOSSANTIR_URL=http://localhost:5173 FOSSANTIR_TOKEN=<token> bun run examples/osdk-smoke/generated.ts
```

you can also run the generator yourself, the same way you would against a Foundry stack:

```sh
npx @osdk/foundry-sdk-generator generatePackage --authToken $TOKEN --foundryHostname http://localhost:5173 \
  --ontology ri.ontology.main.ontology.fossantir --packageName @acme/flights-sdk --packageVersion 1.0.0 \
  --outputDir out --objectTypes flights airports --actionTypes create-flights
```

and publish the output with a plain `npm publish --registry <registry url>`. the npm layout accepts a bearer token for publishing.

## browser apps

a page on another origin can call the public api once its origin is in `FOSSANTIR_CORS_ORIGINS`, a comma separated list such as `http://localhost:8080,https://apps.example.com`. only `/api/v1/` and `/api/v2/` get cors headers, preflights are answered before sign-in checks, and credentials are never allowed, so the app has to send a bearer token. a bundle of `@osdk/client` plus a generated SDK, served from `http://localhost:6303`, listed flights, grouped them and applied `create-flights` against a server on port 6302 in headless chromium.

### signing users in

instead of a pasted token, a browser app can use `@osdk/oauth`. create a client for your application with a redirect uri on the app's origin:

```sh
curl -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"my app","redirectUris":["http://localhost:8080/callback"],"grantTypes":["AUTHORIZATION_CODE"]}' \
  http://localhost:5173/third-party-application-service/api/applications/<application rid>/clients
```

then:

```ts
import { createPublicOauthClient } from "@osdk/oauth";

const auth = createPublicOauthClient(clientId, "http://localhost:5173", "http://localhost:8080/callback", {
  scopes: ["api:use-ontologies-read", "offline_access"],
});
const client = createClient("http://localhost:5173", $ontologyRid, auth);
```

the user signs in to fossantir if needed, sees a consent page and comes back with a code that the library exchanges. with `offline_access` it also keeps a refresh token. a server-side job can use `createConfidentialOauthClient(clientId, clientSecret, baseUrl)` on a client with the `CLIENT_CREDENTIALS` grant, and its token acts as the user who created the client. `examples/osdk-smoke/confidential.ts` does that. details are in `docs/services/multipass-oauth2.md`.

## what the client calls

| client call | route | notes |
| --- | --- | --- |
| `fetchPage`, `where`, `fetchOne` | `POST /api/v2/ontologies/{ont}/objectSets/loadObjects` | `docs/services/ontology-v2-object-sets.md` |
| `aggregate` | `POST /api/v2/ontologies/{ont}/objectSets/aggregate` | takes the public object set shape |
| `applyAction` | `POST /api/v2/ontologies/{ont}/actions/{action}/apply` | `returnEdits` `ALL` and `ALL_V2_WITH_DELETIONS` both return edits |
| `executeFunction` | `POST /api/v2/ontologies/{ont}/queries/{query}/execute` | |
| runtime metadata | `GET .../objectTypes/{type}/fullMetadata`, `.../actionTypes/{action}`, `.../queryTypes/{query}` | |
| the generator | `GET /api/v2/ontologies/{ont}`, `POST /api/v2/ontologies/{ont}/metadata`, `GET .../fullMetadata` | |

## limits

- the Developer Console's own SDK pages cannot mount, because the chunks for `/app/<rid>/ontology-sdk` and the application overview are missing from the corpus. the GraphQL mutation behind them, `createThirdPartyApplicationStandaloneSdkV3`, is not implemented, and the REST route above replaces it.
- query output types come from the function's declared output. a function with none is typed as `string`.
- built-in modify actions take the object through `objectRid`, which accepts the primary key value.
