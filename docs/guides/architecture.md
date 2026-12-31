# architecture

The server is one Bun process in `server/index.ts`. It serves the unmodified client bundles and answers the client's backend calls from about 220 service modules in `server/services/`, which share a Postgres-backed store.

## request path

Each request goes through these steps in order.

1. Public paths. `/login/*`, `/logout`, `/multipass/api/logout`, `/assets/logo.svg` and `/favicon.ico` are handled before any auth check by `server/lib/login.ts`.
2. Auth. `authenticate` in `server/lib/auth.ts` accepts the session cookie or a bearer token. A browser navigation without a session redirects to `/login`, and any other anonymous request gets 401. Admin-only apps and APIs (control panel, resource management, `/fossantir/admin`, connections, AI models) return 403 to non-admins. The authenticated user is bound to the request with `userContext`, so `currentUser()` works anywhere below. See [auth.md](../self-hosting/auth.md).
3. Bundles. `/assets/content-addressable-storage/frontend/<name>` reads `bundles/frontend/<name>` from disk with a one-year immutable cache. A missing file returns 404, unless the opt-in chunk fetch is configured (see [self-hosting](../self-hosting/README.md)).
4. Static files. `/patches/*` serves `patches/`, and `/assets/logo.svg` and `/favicon.ico` serve the logo.
5. Workspace shells. `/workspace/<app>` returns `server/shells/<app>.html` with the title set to fossantir and the scripts from `patches/` injected before `</head>` (rebrand, theme, client config and role-specific patches). An app without a shell file gets the compass shell.
6. WebSockets. A few paths upgrade to a socket and are handled in their own service files: `/fusion/ws/`, `/eddie-logic-executor/ws/execute-logic`, `/notepad/ws/notepad-yjs-collaboration`, `/comments/ws/subscriptions`, `/monocle/ws/graphql`, `/graphql-gateway/ws/subscription` and `/map-rendering-service/ws/subscriptions`.
7. Services. Everything else goes to `dispatch` in `server/router.ts`. After a non-GET request the server awaits `flush()` so the store writes reach Postgres before the response returns.
8. Captured bodies. At startup the server walks `server/captured/` and maps each file to its request path, stripping the `.body` suffix and any `__NNN` query-hash suffix. The first file for a path wins. A captured body is only used when no service answered, so a service handler always wins over a capture. Only 17 captured paths are left, and most of what they covered now has a real handler.
9. Stub. When nothing answers, the server returns `{}` with status 200 and logs `[stub] METHOD /path` through `server/lib/stub-log.ts`. Each distinct `METHOD /path` (ignoring the query string) logs once, so repeated calls to the same stub do not spam the log and a newly reached endpoint is always logged no matter how many stubs came before it. A stub means the endpoint is not implemented.

## services

`loadServices()` in `server/router.ts` imports every `.ts` file in `server/services/` once at startup, skipping names that start with `_` and files ending in `.test.ts`. A file that throws on import is skipped with `[router] skip <file>`.

- A service is `{ name, prefix, handle }`. The loader takes every export of the module that has a `prefix` and a `handle` function, so one file may export several services, whether default or named.
- The router sorts services by prefix length, longest first. A request goes to each service whose prefix equals the path or is followed by `/`, and the first handler that returns a `Response` answers.
- A handler returns `undefined` to fall through to the next match, then to the captured body, then to the stub.
- `ctx` is `{ req, url, path, method, body }`. `ctx.body()` parses the JSON body once and returns `{}` when parsing fails.
- Services load once at startup. A new file needs a restart, even under `bun --watch` (see [development.md](development.md)).
- Larger services keep their logic in `server/lib/` and `server/query/`, and keep only the routing in the service file. Foundry services use their real Conjure base paths (for example `/compass/api`). fossantir's own surfaces live under `/fossantir/api/<area>`.

[services.md](../reference/services.md) lists them, and each has a note in `docs/services/`, `docs/data/` or `docs/apps/`.

## state

Shared state lives in `server/lib/store.ts`, an in-process cache of the Postgres metadata store. At startup it runs the migrations in `server/db/migrations/`, loads every table into mutable arrays (`resources`, `branches`, `transactions`, `files`, `schemas`, `connections`, `datasetSources`, `objectTypeDefs`, `linkTypeDefs`) and seeds the demo data on an empty database. Services read the arrays through helpers such as `byRid`, `childrenOf`, `branchesOf`, `txnsOf`, `schemaOf` and `filesOf`, and mutate them directly. `flush()` diffs the arrays against what it last wrote and upserts or deletes the difference, so a restart keeps every write.

Services with their own state either add a numbered migration with their own tables (auth, carbon, checkpoints, artifacts, code repositories, LLM providers and others) or keep jsonb values in the `kv` table, keyed by namespace. Dataset files live on disk under `FOSSANTIR_DATA_DIR`, and rows are read through the planner in `server/query/`, which queries local CSVs with DuckDB or an external database through a connection. [data-layer.md](../data/data-layer.md) describes all of it.

Logins, sessions, users, groups and tokens are in Postgres too (`050_auth.sql`). `multipass` answers the current-user, directory and authz calls from that data, and grants `compass:view`, `compass:edit` and `compass:discover` on every resource in an authz batch.

## tests

`bun run test` runs the suite in `server/test/` against a scratch database, and `bun run test:smoke` boots a real server and probes every service. See [testing.md](testing.md).
