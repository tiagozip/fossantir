# building your own app against fossantir

this guide is for someone who wants to write a small app or script that reads and writes ontology data on a fossantir instance. it uses the public Ontology API v2 under `/api/v2/ontologies`, which is the API the OSDK calls. every command below was run against a fresh server on 2026-11-26.

## what you need

- a running server. follow `getting-started.md`, then sign in once in the browser so the first admin exists.
- a personal access token. fossantir has no OAuth token endpoint, so external apps authenticate with a bearer token instead of the OAuth flows a hosted tenant offers.

## get a token

open `/workspace/settings` in the browser, go to the Tokens page and press Create. the token is shown once. the same thing over HTTP, with a signed-in session cookie and a same-site `Origin` header:

```sh
curl -b cookies -H 'content-type: application/json' -H 'origin: http://localhost:5173' \
  -d '{"name":"my-app","secondsToLive":3600}' http://localhost:5173/multipass/api/tokens
```

the response is `{access_token, token_type, expires_in, tokenId}`. a token acts as the user who made it and stops working when that user is disabled or deleted. send it as `Authorization: Bearer <token>` on every request. see `../self-hosting/auth.md` for revoking tokens.

## find the ontology and its object types

there is one ontology. its api name is `fossantir` and its rid is `ri.ontology.main.ontology.fossantir`. either one works in the path.

```sh
curl -H "Authorization: Bearer $T" http://localhost:5173/api/v2/ontologies
curl -H "Authorization: Bearer $T" http://localhost:5173/api/v2/ontologies/fossantir/objectTypes
```

on a fresh seed the first object type is `flights`, with three rows.

## read objects

```sh
curl -H "Authorization: Bearer $T" \
  'http://localhost:5173/api/v2/ontologies/fossantir/objects/flights?pageSize=1'
```

a page is `{data, nextPageToken, totalCount}`. pass `nextPageToken` back as `pageToken` to get the next page. `totalCount` is a string, as it is in the OSDK. each object carries `__rid`, `__primaryKey` and `__apiName` next to its properties.

to filter, post a `where` clause to `/objects/{type}/search`. the operators are listed in `../services/ontology-v2-objects.md`.

## object sets, links and aggregations

- `POST /objectSets/loadObjects` with `{"objectSet":{"type":"base","objectType":"flights"},"pageSize":10}` loads a set. see `../services/ontology-v2-object-sets.md`.
- `GET /objects/{type}/{pk}/links/{link}` follows a link. see `../services/ontology-v2-links.md`.
- `POST /objects/{type}/aggregate` with `{"aggregation":[{"type":"count","name":"n"}],"groupBy":[]}` returns `{excludedItems, data:[{group, metrics}]}`. see `../services/ontology-v2-aggregate.md`.

## write through actions

list the action types with `GET /actionTypes`. a fresh seed has `create-`, `modify-` and `delete-` actions for every object type, such as `create-flights`. apply one with `POST /actions/{action}/apply` and a body like `{"parameters":{"flight_id":"9","origin":"LIS"}}`. the response is `{validation}`, and the new object is readable right away at `/objects/flights/9`. `applyBatch` and `validate` live next to it. see `../services/ontology-v2-actions.md`.

## run functions

published functions run as queries: `POST /queries/{apiName}/execute` with `{"parameters":{...}}` returns `{value}`. see `../services/ontology-v2-queries.md` and `../services/functions.md`.

## using the OSDK packages

the generated OSDK and `@osdk/client` call the same routes shown above, so pointing a client at your server's url with the `fossantir` ontology and a function that returns your token should work. nobody has run the real OSDK packages against fossantir yet, they are not in this repo's dependencies, so treat that as untested and fall back to plain `fetch` if something breaks.

## registering the app in Developer Console

`/workspace/developer-console/` lets you create an application record through the guided wizard, which calls `POST /third-party-application-service/api/applications`. the record shows up in the Developer Console table and in search. it does not issue working OAuth client credentials, so the record is for bookkeeping only and your app still authenticates with a personal token. see `../apps/dev-console-app.md`.
