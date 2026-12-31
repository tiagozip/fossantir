# fossantir layer

The foundry-compatible backend answers the stock client the way pltcorp Foundry does, so the real screens load. The layer is everything fossantir adds on top of that. Its endpoints live under `/fossantir/api/<area>`, never under a Foundry prefix, and they read and write the same store the Foundry services use. The store is a cache of Postgres, see `docs/data/data-layer.md`. A dataset that enters through the layer shows up in the Compass tree, the catalog, the schema service and the SQL server, because all four read the same arrays.

One piece is built today, the ingest api. The rest is planned, and the planned prefixes below are proposals until the code lands.

## status

| area | status | prefix | code |
| --- | --- | --- | --- |
| shared store | built | none, read by every service | `server/lib/store.ts` |
| ingest api | built | `/fossantir/api/ingest` | `server/services/ingest.ts` |
| auth and session | partly built | Foundry `/multipass/api`, proposed `/fossantir/api/auth` | `server/services/multipass.ts` |
| custom connectors | built | `/fossantir/api/connections` | `server/services/fossantir-connections.ts` |
| ai api | built | `/fossantir/api/ai` | `server/services/fossantir-ai.ts` |
| admin dashboard | built | `/fossantir/api/admin` | `server/services/fossantir-admin.ts` |

## shared store

`server/lib/store.ts` holds the data model every service reads. It is a set of module-level arrays loaded from Postgres at startup, and the helpers `byRid`, `childrenOf`, `isDataset`, `branchesOf`, `txnsOf`, `schemaOf` and `filesOf` look up entries in them.

The arrays are:

- `resources`, the Compass tree. Each entry has a `rid`, a `name`, a `type` that is one of `compass-folder`, `compass-project`, `dataset`, `code-repository` or `notepad`, a `parent` rid and timestamps.
- `branches` and `transactions`, the catalog state. Every dataset has a `master` branch and committed transactions.
- `files`, the file contents. A file that decodes as UTF-8 is held inline as `content`. Any other file keeps its raw bytes in `bytes` and has an empty `content`. Postgres stores text in `files.content` and binary in `files.data` (`bytea`, migration `081_file_bytes.sql`). `fileData(file)` returns whichever one is set, and `fileBody(bytes)` builds the pair from an upload.
- `schemas`, one field list per dataset and branch. Field types are Foundry type names such as `STRING`, `BOOLEAN`, `INTEGER`, `LONG`, `DOUBLE`, `DATE` and `TIMESTAMP`. The DuckDB query layer casts all of these, so SQL over a `DATE` or `TIMESTAMP` column compares and aggregates typed values.
- `principals`, plus the `me` and `org` exports for the seed user and the organization.

Rids follow the Foundry shape. Folders use `ri.compass.main.folder.<name>`, datasets use `ri.foundry.main.dataset.<id>`, and catalog entries use `ri.foundry-catalog.main.branch.<id>` and `ri.foundry-catalog.main.transaction.<id>`. The client parses rids, so anything new should keep this shape.

Writers push onto the arrays and never reassign them. The store flushes changes to Postgres after every non-GET request and once a second, and file content goes to the data directory, so uploads and other writes survive a restart. `server/test/data-persistence.test.ts` checks this for both upload apis. It also checks that a binary foundry-ml upload downloads byte for byte through the data proxy after a restart with an empty data directory, and that typed ingest columns survive the restart.

## ingest api

The ingest api turns one CSV or JSON payload into a dataset in the Compass tree. It is built in `server/services/ingest.ts` under `/fossantir/api/ingest`.

- `GET /fossantir/api/ingest/datasets` lists the uploaded datasets as `{ datasets: [...] }`.
- `POST /fossantir/api/ingest/datasets` takes `{ name, format, content, parentRid? }` and returns 201 with the new rid and a summary.
- `GET /fossantir/api/ingest/datasets/{rid}` returns one summary. It returns 404 for any dataset that did not come through the layer.
- `DELETE /fossantir/api/ingest/datasets/{rid}` removes the resource, branch, transaction, file and schema. It returns 404 for seed datasets.

The request rules are as follows. `format` must be `csv` or `json`. `content` must be a non-empty string of at most 20 MB, and a larger body returns 413. `name` is required and must be unique inside its parent, and a clash returns 409. `parentRid` must be a folder or project. It defaults to the datasets folder in the seed project. A bad body returns 400 with an `error` message.

Column types come from every filled value in the column, checked in this order. A column is `BOOLEAN` when every value is `true` or `false`, `DATE` when every value is `YYYY-MM-DD`, and `TIMESTAMP` when every value is an ISO date and time with an optional `Z`. It is `INTEGER` when every value is a whole number that fits in 32 bits, `LONG` for larger whole numbers, `DOUBLE` when every value is numeric, and `STRING` otherwise. A column is nullable when any cell is empty. A column with no filled values is `STRING`.

A JSON payload is either an array of objects or an object with a `rows` array. The keys across all objects become the columns, in the order they first appear. Nested values are stored as JSON text. The original JSON is kept as `data.json` next to the generated `data.csv`.

Each upload gets one `master` branch and one committed `SNAPSHOT` transaction. An upload is marked by its resource description (`ingested from <format>`), which is how the delete route tells uploads from seed datasets, so the mark survives a restart.

```sh
curl -s -X POST localhost:5173/fossantir/api/ingest/datasets \
  -H 'content-type: application/json' \
  -d '{"name":"delays","format":"csv","content":"flight_id,delay_min\n1,12\n2,\n"}'
```

The foundry client bundles never call `/fossantir/api`. A grep of `bundles/frontend/` finds no match, so no screen starts an upload yet. There is also no `docs/data/ingest.md` endpoint note, which the porting guide asks for.

## custom connectors

Planned. A connector is a saved definition of an external source, such as an http url or a database query, and a sync pulls rows from it and writes them as a dataset through the same path as ingest. The purpose is recurring data that does not arrive by upload.

The prefix is `/fossantir/api/connectors`, and the file is `server/services/connectors.ts`. Syncs do not record runs in the scheduler; they are synchronous API calls and any schedule state is left to the client calling the API.

Connectors do not go in the Foundry magritte service at `/magritte-coordinator/api`. That service has Foundry's shapes, and the porting guide keeps new surfaces out of Foundry service files.

Connector credentials are never stored in plain text in connector configs. A config field marked `secret` in the kind's `configFields` accepts only a secret reference (`env:NAME`, `file:name`, `pass://vault/item/field` or `cred:scope/id`), the same references the connections api uses, and creating a connector with a literal credential returns 400. `cred:scope/id` references resolve against the unified AES-256-GCM encrypted credentials store (`encrypted_credentials` in `server/db/migrations/080_credentials.sql`, `server/lib/credentials.ts`), which also stores `oauth2-clients` client secrets, user OAuth grant tokens, CData OAuth tokens/codes, Magritte named credentials and `POST /fossantir/api/connectors/credentials` / `POST /fossantir/api/connections/credentials` secrets. The reference is stored in the connector config and the value is resolved with `resolveSecret` (`server/query/connections.ts`) at the start of each sync, then handed to `pull` for that call only. Connector views never include the config. The connectors api is admin only. See `docs/data/connectors.md`.

## ai api

Built. The AI API lets an AI client list datasets, read schemas, and run SQL over them using the same handlers the rest of the layer uses. The agent API is plain HTTP under `/fossantir/api/ai`. It includes a `/tools` endpoint that exposes these operations as MCP-style tools.

The SQL part exists already. `server/services/fossantir-ai.ts` loads the CSV of each referenced dataset into an in-memory `bun:sqlite` table and runs the query against it.

Auth is still the blocker for exposing this surface publicly without a proxy. `server/services/multipass.ts` handles auth for the user session, but the AI API surface is unauthenticated beyond the session gate, so a public deployment needs hrtID in front.

## admin dashboard

Built. One page for the operator that shows what the store holds. Its data comes from `/fossantir/api/admin` and is available at `/workspace/fossantir-access` and `/workspace/fossantir-connections`.

## auth and session

Partly built. `server/services/multipass.ts` answers the Foundry multipass prefix. It returns the seed user and organization, resolves batches of users, and grants `compass:view`, `compass:edit` and `compass:discover` on every resource in an authz batch request. `patches/client-config.js` writes an unsigned placeholder `PALANTIR_TOKEN` jwt when the cookie is missing or malformed, and the multipass refresh replaces it. see `docs/self-hosting/client-config.md`.

Sign in, sessions, token checks and api keys are built via routes on `/login` and `server/lib/auth.ts`. Callers can use api keys (tokens) through the token endpoints.

## what the layer adds to a Foundry clone

The Foundry services reproduce what the client expects, so the screens work. The layer adds three things on top. Data can enter without a Foundry pipeline, through ingest now and connectors later. An AI client can use the platform through the built `/fossantir/api/ai` surface today; separate `/fossantir/api/agent` and `/fossantir/api/mcp` prefixes are still only proposals, with no shipped bundle caller or captured transport to prove their contract yet. The operator gets one place to see and change what is loaded. Only the first and third of those work today, plus the narrower `/fossantir/api/ai` surface.

## where to read next

`docs/guides/porting-guide.md` covers the service contract. `docs/guides/architecture.md` covers the order each request goes through. `docs/guides/development.md` covers running the server and adding a service.
