# developing fossantir

This guide covers running the dev server, the request order, and adding a service. Run every command from the repo root unless it says otherwise.

## first run

1. Run `bun install`. The repo needs its `node_modules` before the server starts.
2. Unpack the bundles with `bun scripts/unpack-duckdb.ts`. The script first downloads every shard listed in `dist/manifest.json` that is missing or has the wrong hash, with `gh release download` since the repo is private, so `gh` must be logged in. It then reads `dist/foundry-bundles-*.duckdb` and writes each file into `bundles/frontend/` after checking its sha256 against its name. Files already on disk are skipped, so a rerun is quick. The shards take 3.3 GB and the unpacked folder takes about 7 GB, so check free disk space first. The output folder is gitignored, and the script uses relative paths, so run it from the repo root.
3. Start Postgres with `docker compose up -d --wait postgres`. It listens on `127.0.0.1:5433` with user, password and database `fossantir`, and holds the metadata store described in [data-layer.md](../data/data-layer.md). The server applies migrations and seeds the demo data on first start.
4. Start the server with `bun run server/index.ts`. It listens on port 5173, and `PORT=<port>` selects another one.
5. Open `http://localhost:5173/workspace/compass`. The root path redirects there.

A fresh clone was checked end to end on 2026-11-20: shards unpacked with every sha256 matching (36,703 files), `bun install`, postgres on 5433, server on a spare port, and `/workspace/compass` rendered the Home page with 0 page errors and 0 failed requests. The check also found that `node_modules` was committed as a symlink into a worktree, which is now untracked.

The startup log prints the number of loaded services. It also warns when `bundles/frontend/` holds fewer than 100 files, which usually means step 1 did not run.

`bun --watch server/index.ts` starts the same entry with `--watch`. verified on bun 1.4.4: editing a service file that the server already imports restarts the process and the change is live within a few seconds (a probe edit to `server/services/seed.ts` changed the `/fossantir/api/seed/status` answer, and the startup banner printed again). a brand-new file in `server/services/` is not watched, because nothing imports it until `loadServices` runs, so it stays a `{}` stub until some watched file changes or you restart the server. after adding a service, touch an existing server file (or restart) once. the watch restart reconnects to postgres and re-reads the store.

## bun version

the lockfile is `lockfileVersion: 2`, which needs bun 1.4.0 or newer. bun 1.3.11 through 1.3.13 print `UnknownLockfileVersion`, ignore the lockfile, and fail `bun install --frozen-lockfile`. bun 1.4.0 and 1.4.4 install it cleanly (86 packages) and the suite is run on 1.4.4. `package.json` carries `"engines": {"bun": ">=1.4.0"}`. if your bun is older, upgrade with `bun upgrade`, or run `npx --yes bun@1.4.4 install --frozen-lockfile` once.

## request order

Each request goes through these steps in order. The first step that answers wins.

1. `/assets/content-addressable-storage/frontend/<name>` serves a file from `bundles/frontend/`.
2. `/patches/*`, `/assets/logo.svg` and `/favicon.ico` serve static files.
3. `/workspace/<app>` returns `server/shells/<app>.html`, except for paths under `/workspace/api/`. An app without a shell file gets the compass shell.
4. The services in `server/services/` handle the request.
5. `server/captured/` serves a real captured body when the path matches one and no service answered. A service handler wins over a captured file.
6. Otherwise the server returns `{}` with status 200 and logs `[stub] METHOD /path` for the first 200 stubbed calls.

## services

`server/router.ts` loads the services once, at startup.

- Every `.ts` file in `server/services/` is imported, except names that start with `_` and files ending in `.test.ts`.
- A service export is an object with `name`, `prefix` and `handle`. `loadServices` treats any export that looks like a service (it has a `prefix` string, a `handle` function, or a `name` string next to a `prefix` key) but is missing one of the three required fields as a mistake and logs `[router] <file> export <name> looks like a service but is missing <fields>; skipped`, so a half-finished service no longer disappears silently. Exports that are plain helpers, constants or config objects are ignored without a log line.
- A file that throws on import logs `[router] skip <file>: <message>`, and the other services still load.
- Services sort by prefix length, longest first. A request matches a service when its path equals the prefix or starts with `prefix/`. The first handler that returns a `Response` answers it, and a handler that returns `undefined` passes the request on.

## adding a service

Follow `docs/guides/porting-guide.md` for the Foundry contract. The short version:

1. Read `server/lib/store.ts` and find the client contract with `rg -No "<methodName>" bundles/frontend -g '*.js' -l`, then `rg -n "<methodName>" <file>` on the match. Check `server/captured/` for a real response body of the same shape.
2. Create `server/services/<name>.ts`. Import `json` and the `Service` type from `../router`, and read or push to the arrays in `../lib/store`.
3. Use a Foundry prefix only for a Foundry service. A fossantir-only surface uses `/fossantir/api/<area>`.
4. Restart the server and check the endpoint with curl. The log shows `[stub]` for any call that still falls through, and `[router] skip` for a broken file.
5. Write `docs/<name>.md` with the endpoints you covered and the shapes you inferred.
6. Lint with `biome check server`. `biome.json` at the repo root turns on the house rules as errors and exits 0 on `server/`.

A minimal service looks like this:

```ts
import { json, type Service } from "../router";
import { resources } from "../lib/store";

const prefix = "/fossantir/api/example";

const svc: Service = {
  name: "example",
  prefix,
  handle: async ({ path, method }) => {
    const rest = path.slice(prefix.length);
    if (rest === "/count" && method === "GET") return json({ count: resources.length });
    return undefined;
  },
};

export default svc;
```

Test it with `curl -s localhost:5173/fossantir/api/example/count`.

## the store

Services share the arrays in `server/lib/store.ts`. Push new entries onto them or edit entries in place, and do not reassign the arrays. The store writes every change through to Postgres after each non-GET request and once a second, so writes survive a restart. See [data-layer.md](../data/data-layer.md).

## adding new bundles

When Foundry ships new client files, pack only the missing ones into new shards instead of repacking the existing shards. Run this from the repo root:

    bun scripts/pack-new-chunks.ts /path/to/bundles/frontend

The script reads the sha256 values already stored in every `dist/foundry-bundles-*.duckdb`, then writes each missing file into the next free shard index. It starts a new shard once the current one passes 55MB. Files whose content does not hash to their name are skipped and logged. The script covers every extension, fonts and images included, so the whole bundle folder is in the shards after one run.

To check a run, unpack into an empty folder that has a `dist` symlink to the repo's `dist`, then run `scripts/unpack-duckdb.ts` from that folder, since it resolves paths from the working directory. Compare each file in the source folder with the unpacked copy by sha256. Upload the new shards to a GitHub release with `gh release upload`, add them to `dist/manifest.json` with their sha256, size and url, and commit the manifest. The shard files themselves are gitignored.

## running several servers

Give each server its own `PORT`, and stop each one by its pid. A broad `pkill` pattern can stop other servers that are running on the same machine.

## conventions

Lint with biome, config in `biome.json`. Write no code comments. Use `const` by default, early returns, and optional chaining.

## where to read next

`docs/guides/porting-guide.md` covers the service contract, `docs/guides/architecture.md` covers the request flow in more depth, `docs/reference/services.md` tracks the status of every Foundry service, and `docs/data/fossantir-layer.md` explains what the layer adds on top of the Foundry services.
