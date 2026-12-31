# custom connectors

a fossantir value-add, not a foundry port. connectors let you plug an external data source in and have it show up as a normal dataset in the store, so every existing service (compass tree, foundry-catalog, schema inference, data-proxy, sql-server) reads it for free.

two files:

- `server/lib/connectors.ts`: the registry and the materialization logic. holds a module-level `Map` of connector kinds and a `Map` of configured connector instances.
- `server/services/connectors.ts`: the http surface at `/fossantir/api/connectors`.

nothing in `store.ts` is edited. a sync imports the store arrays (`resources`, `branches`, `transactions`, `files`, `schemas`) at runtime and pushes to them.

## model

a **connector kind** is a template for a source type:

```
{ id, name, description, configFields, pull(config) => Promise<Row[]> }
```

`pull` is the only source-specific bit. it returns rows (`Record<string, string|number|boolean|null>`), and the framework handles the rest: type inference, csv serialization, and writing the dataset into the store.

a **connector** is a configured instance of a kind:

```
{ id, name, kind, config, datasetRid, status, lastSync, lastError, rowCount, createdAt }
```

`status` moves created -> syncing -> synced | error. `datasetRid` is null until the first sync, then stable across resyncs.

### built-in kinds

- `inline-rows`: rows supplied directly in `config.rows` (array of objects). no network, always works in the sandbox.
- `csv-url`: fetches a csv from `config.url` and parses it. the fetch has a 10s timeout and is guarded; if the network is blocked or the url fails and `config.inlineCsv` is set, it falls back to that text, so a demo still works offline.
- `postgres`: declared with a `connectionString` + `query`. it uses `Bun.SQL`, accepts only `select` or `with` statements, and materializes the returned rows. `config.inlineRows` is optional offline fallback only; tests now also cover a normal sync path with no inline fallback.
- `s3`: declared with `bucket` + `key` (+ optional `endpoint`, `region`, `accessKeyId`, `secretAccessKey`). unsigned endpoints work for public buckets and local S3-compatible stores. when both key fields are present, requests use AWS Signature V4. `config.inlineCsv` is optional offline fallback only; tests now also cover fetching a csv object without it.

### what a sync does

1. `pull(config)` -> rows.
2. infer a field per column: `INTEGER`, `DOUBLE`, `BOOLEAN`, or `STRING`, with `nullable` set when any cell is empty.
3. serialize the rows to a `data.csv` file (rfc4180-ish quoting).
4. first sync creates the `dataset` resource (parented under `ri.compass.main.folder.datasets`) and a `master` branch. resync reuses the same `datasetRid` and replaces its files and schema in place.
5. push a committed `SNAPSHOT` transaction, the `data.csv` file, and the inferred schema.

because the dataset is a normal store resource, it shows up in the folder tree and is queryable through the existing dataset services without any extra work.

## credentials

connectors never hold a plain-text credential. a config field declared with `secret: true` (`connectionString` on `postgres`, `accessKeyId` and `secretAccessKey` on `s3`) must be a secret reference: `env:NAME`, `file:name` (read from `FOSSANTIR_SECRETS_DIR`, default `secrets/`, gitignored), `pass://vault/item/field` or `cred:scope/id` (resolved from `encrypted_credentials` via `server/lib/credentials.ts`, created with `POST /fossantir/api/connectors/credentials`). these are the same references and the same `resolveSecret` as sources in `docs/data/data-layer.md`. creating a connector with a literal value in a secret field returns 400. `sync` resolves the references into a copy of the config just before `pull`, so `pull` sees the real value and the stored connector keeps only the reference. a reference that cannot be resolved fails the sync and marks the connector `error`. the `GET` and `POST` responses carry no config. the whole `/fossantir/api/connectors` prefix answers 403 to non-admins, checked in the service because `ADMIN_PATHS` in `server/index.ts` lists only `/fossantir/api/connections`.

connectors are in memory and `createConnector` is the only place a config enters, so there is no migration. a `pull` for a future kind must read secrets from its `config` argument and never from storage.

## endpoints

all under `/fossantir/api/connectors`.

| method | path | does |
| --- | --- | --- |
| GET | `/kinds` | list available connector kinds with their config fields |
| POST | `/credentials` | store an AES-256-GCM encrypted connector secret in `encrypted_credentials`, returns `{ id, secretRef }` |
| GET | `/` | list configured connectors |
| POST | `/` | create a connector: body `{ name, kind, config? }`, returns 201 with the connector |
| GET | `/{id}` | get one connector |
| POST | `/{id}/sync` | pull the source and materialize/refresh the dataset, returns `{ connector, result }` |
| DELETE | `/{id}` | remove the connector instance (the materialized dataset stays in the store) |

errors: 400 on missing `name`/`kind`, unknown kind or a literal credential, 403 for non-admins, 404 on unknown connector id, 502 when a sync's `pull` throws (the connector is marked `error` with `lastError`).

## example

```
curl -X POST localhost:5173/fossantir/api/connectors \
  -H 'content-type: application/json' \
  -d '{"name":"widgets","kind":"inline-rows","config":{"rows":[{"id":1,"name":"a"},{"id":2,"name":"b"}]}}'

curl -X POST localhost:5173/fossantir/api/connectors/<id>/sync
```

after the sync the new dataset rid resolves through foundry-catalog (`/foundry-catalog/api/catalog/datasets?datasetRid=<rid>` and `.../catalog/datasets/<rid>/branches`), confirming it landed in `store.resources` and `store.branches`.
