# porting guide

read this before you add or change a backend service. fossantir reimplements pltcorp foundry's backend behind foundry's own unmodified client. the client bundles are real. a service is done when the screen that calls it renders real data from our handler.

read [architecture.md](architecture.md) first for the request path, and [development.md](development.md) for running the server.

## what you touch

- create `server/services/<name>.ts` for the handler. keep routing there and move bulk logic into `server/lib/<name>.ts` (or `server/query/` for row access).
- add `docs/services/<service>.md` (or `docs/data/` or `docs/apps/<app>.md`) with the endpoints covered and the shapes you inferred, and link it from `docs/README.md`.
- add `server/test/<name>.test.ts` with tests for the handlers.
- update `docs/todo.md`: delete the lines you finished and add lines for what you found.
- avoid editing `server/index.ts` and `server/router.ts`. they are shared, and a new service needs neither.
- do not fetch anything from foundry. the corpus in `bundles/frontend/` is complete.

## the service pattern

a service is an exported `Service` object, `{ name, prefix, handle }`. the router loads every `.ts` file in `server/services/` at startup, sorts by longest prefix, and calls `handle(ctx)` for any request whose path is the prefix or starts with `prefix + "/"`. return a `Response` to answer, or `undefined` to fall through to the next service, then to a captured body in `server/captured/`, then to the `{}` stub.

`ctx` is `{ req, url, path, method, body }`. `body()` returns the parsed json request body, memoized, and `{}` when parsing fails. use `json(data, init?)` from `../router` for responses. a minimal service:

```ts
import { json, type Service } from "../router";

const prefix = "/example/api";

export const example: Service = {
	name: "example",
	prefix,
	handle: async ({ path, method }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/things" && method === "GET") return json({ values: [] });
		return undefined;
	},
};
```

`server/services/seed.ts` is a small real one. `compass.ts` and `foundry-catalog.ts` are good models for a resource-shaped service. the current user is `currentUser()` from `server/lib/current-user.ts`, and a request is already authenticated by the time your handler runs.

## the store

state lives in Postgres and is cached in memory by `server/lib/store.ts`. the exported arrays (`resources`, `branches`, `transactions`, `files`, `schemas`, `connections`, `datasetSources`, `objectTypeDefs`, `linkTypeDefs`) are mutable. you push, edit or splice them, and the server calls `flush()` after every non-GET request, which writes the diff to Postgres and the dataset files to disk. so a handler that mutates the store persists without extra code. [data-layer.md](../data/data-layer.md) has the tables and the plan IR.

- read through the helpers: `byRid`, `childrenOf`, `branchesOf`, `txnsOf`, `schemaOf`, `filesOf`, `sourceOf`, `isDataset`.
- the seed data is the compass tree (Home, Demo Project, `datasets`), the datasets `flights` and `airports` plus the demo ontology datasets, and the admin user. `server/db/seed.ts` builds it on an empty database, and `docs/data/demo-ontology.md` describes the ontology part. do not redefine the seeded rids.
- a new resource type goes into the `Resource["type"]` union in `store.ts`. anything a `Resource` does not name is kept in `metadata jsonb`.
- for state that is your own, either add a migration `server/db/migrations/NNN_<name>.sql` (pick an unused number, it applies once at startup) or keep a jsonb value in the `kv` table under your own namespace. do not hold durable state in module-level variables, because a restart loses it.
- dataset rows come from the planner in `server/query/` (`scan`, filter, project, join and so on), not from reading CSVs yourself.
- a new brand-new surface of ours goes under `/fossantir/api/<area>`. never change a foundry path or response shape that the client already relies on.

## finding the contract

- base paths are in `docs/reference/endpoints.json` (`endpoints` map, camelCase service name to base url). the prefix is the path part, for example `compassApi` is `/compass/api`.
- the request paths, methods, argument names and type names survive minification as string literals. find a method with `rg -No "<methodName>" bundles/frontend -g '*.js' -l`, then `rg -n "<methodName>" <file>` and read around the match for `bridge.call("<Service>","<method>","GET","/path/{arg}",...)` and the fields the ui reads off the response. always give rg a `-g '*.js'` glob and never a shell glob, there are tens of thousands of files.
- `server/captured/<service>/` holds the few real response bodies we have. match those shapes exactly when one exists for your path.
- `docs/services/` already has a note for most services. read it before you re-derive anything.
- when foundry's exact semantics are unclear, pick something sane and backwards-compatible. the client is the spec.

## test loop

1. create your own database and point the server at it, never at one with data you care about:

   ```sh
   psql postgres://fossantir:fossantir@127.0.0.1:5433/fossantir -c 'create database fossantir_<you>'
   FOSSANTIR_PG=postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_<you> \
     FOSSANTIR_ADMIN_USERNAME=admin FOSSANTIR_ADMIN_PASSWORD=<password> \
     PORT=<yourport> bun run server/index.ts
   ```

2. sign in. every route except `/login/*` needs a session, so post `{"username","password"}` as json to `/login/password` with an `origin` header equal to the server origin, and reuse the returned cookies, or open the app in a browser. see [auth.md](../self-hosting/auth.md).
3. watch the log. `services: N` confirms the count, `[router] skip <file>` means your module threw on import, and `[stub] METHOD /path` is a call nobody answered. open the screen and fix every stub it triggers.
4. write tests in `server/test/` and run `bun run test` (or one file with `bun test server/test/<name>.test.ts`). see [testing.md](testing.md). tests that need a real server use `startServer` from `server/test/auth-server.ts`.
5. run `bun run test:smoke`. after you implement a service, run `bun server/test/smoke.ts --update-baseline` so a later regression to `{}` fails ci.
6. stop only your own server: `kill $(lsof -ti tcp:<yourport> -sTCP:LISTEN)`. never use `pkill -f` or `killall`, other people's servers match the same patterns. drop your database when you are done.

## conventions

biome, no code comments, `const` by default, early returns, optional chaining. commit subjects are imperative and lowercase, for example `feat(compass): folder tree listing`. straight quotes, no em dashes. never commit `bundles/frontend/` or anything under `har/`.

## value-add tracks

some work is fossantir's own layer (connectors, ingest, ai, admin, auth) and not a 1:1 foundry port. add new endpoints under your own prefix and document them. extend a foundry service only when you own that file. never break backwards compatibility with what the client already calls.
