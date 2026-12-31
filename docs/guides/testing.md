# testing

## unit and integration tests

```
bun run test
```

runs `bun test server/test`. `bunfig.toml` preloads `server/test/setup.ts`, which points `FOSSANTIR_PG` at `fossantir_test` (unless you set it) and drops and recreates its `public` schema, so never point it at a database you care about.

## smoke test

```
bun run test:smoke
```

the script creates a throwaway `fossantir_smoke` database on the postgres in `FOSSANTIR_PG` (default `fossantir_test` host), starts `server/index.ts` on a free port with a random admin password, logs in over `POST /login/password`, runs the checks, prints a table, and stops the child. it uses the `startServer` and `login` helpers from `server/test/auth-server.ts`, so it needs only bun and postgres.

## required checks

these cover the dataset slice. a failure here exits with code 1.

| check | request | passes when |
| --- | --- | --- |
| multipass whoami | `GET /multipass/api/users/current` | username is `admin` |
| compass home folder | `GET /compass/api/folders/home/v2` | rid is the home folder |
| compass home children | `GET /compass/api/folders/{home}/children` | `values` is non-empty |
| catalog dataset flights | `GET /foundry-catalog/api/catalog/datasets/{flights}` | rid is the flights rid |
| catalog branches flights | `GET .../datasets/{flights}/branches` | list contains `master` |
| metadata schema flights | `GET /foundry-metadata/api/schemas/datasets/{flights}/branches/master` | 4 fields in `schema.fieldSchemaList` |
| data-proxy flights csv | `GET /foundry-data-proxy/api/dataproxy/datasets/{flights}/branches/master/csv?includeColumnNames=true` | body starts with `flight_id,origin,dest,delay_min` |
| sql-server select from flights | `POST /foundry-sql-server/api/queries` with `{"query": "SELECT * FROM `{flights}`"}` | 3 rows |

each json check also fails on a non-2xx status, a body that is not json, or a bare `{}` stub.

## service probes

the script reads every file in `server/services/`, extracts its prefix, and sends one GET to it (or to a known path from the `probePaths` table in the script).

| result | meaning |
| --- | --- |
| PASS | 2xx with json or a non-empty body |
| SKIP | the server answered with the `{}` stub, or a non-2xx that is not a 5xx. the service is not implemented for that path yet |
| FAIL | the request errored or the server returned a 5xx |

`server/test/smoke-baseline.json` lists every service probe that currently passes. a baseline probe that no longer returns PASS (for example a regression to `{}`) turns into a required failure and the run exits 1. a probe that is listed but has no service file any more also fails. SKIP outside the baseline stays informational.

- after implementing a service or adding a `probePaths` entry, run `bun server/test/smoke.ts --update-baseline` and commit the changed json, which locks in the new PASS.
- `bun server/test/smoke.ts --strict` makes every SKIP a failure. use it to see what is still unimplemented.

to give a service a better probe, add its prefix and a GET path that returns data to `probePaths` in `server/test/smoke.ts`.

## multi-user state isolation

```
bun test server/test/multi-user.test.ts
```

`server/test/multi-user.test.ts` starts an authenticated server, creates two users (`alice` and `bob`), and checks that per-user state and attribution stay isolated across `multipass`, `graphql-gateway`, `workspace`, `backpack`, `compass`, `people`, `notifications`, `sql-studio`, `comments`, `approvals`, `quiver`, `opus-server`, `hubble`, `notepad`, and `aip-analyst`.

## exit codes

- 0: no required check or baseline probe failed
- 1: a required check failed, a baseline probe regressed, or the server never started or the login failed
