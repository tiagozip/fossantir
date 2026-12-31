# data layer

Metadata lives in Postgres. Dataset rows live either in CSV files on local disk, which DuckDB queries, or in an external database reached through a connection. Services ask for rows through a small relational plan, and the planner translates the plan into the SQL dialect of whichever engine holds the data.

## running it

`docker compose up -d --wait postgres` starts Postgres 17 on `127.0.0.1:5433` with user, password and database `fossantir`. The same container also has `fossantir_test` for the test suite. `FOSSANTIR_PG` overrides the connection string, and the default is `postgres://fossantir:fossantir@127.0.0.1:5433/fossantir`. `bun test server/test` points at `fossantir_test` through `server/test/setup.ts`, which `bunfig.toml` preloads. The setup drops and recreates the `public` schema before the run and gives the run a temporary data directory.

`docker compose --profile clickhouse up -d --wait clickhouse` starts a local ClickHouse on `127.0.0.1:18124`, user and password `fossantir`. Use it to test adapters against a throwaway server.

Other environment variables:

- `FOSSANTIR_DATA_DIR` is where materialized dataset files go. The default is `server/data`, and files land under `datasets/<datasetRid>/<branch>/<transactionRid>/<path>`.
- `FOSSANTIR_SECRETS_DIR` is where `file:` secret refs resolve. The default is `secrets/` at the repo root, which is gitignored.
- `FOSSANTIR_QUERY_LOG=1` logs every query sent to an external connection with its latency.

Servers that share one Postgres database do not need to share a data directory. The `files` table stores each file's `content` alongside its relative `location`, and when a server boots or runs a query against a `FOSSANTIR_DATA_DIR` that is missing a file on disk, it materializes the file from Postgres automatically.

## schema

Migrations are plain SQL files in `server/db/migrations/NNN_name.sql`. `migrate()` in `server/db/index.ts` runs at startup, applies each file not yet listed in `schema_migrations` inside a transaction, and records it. `001_init.sql` bootstraps the shared store and `kv`; later numbered migrations add action scenarios, auth providers, groups, service tables and focused service indexes. Pick the next available number when adding a migration, and keep related auth changes in their own `0NN_auth.sql`-style migration.

| table | key | holds |
| --- | --- | --- |
| `resources` | `rid` | the compass tree: folders, projects, datasets, connections and any other typed resource. Fields that `Resource` does not name go into `metadata jsonb`. |
| `branches` | `rid` | dataset branches |
| `transactions` | `rid` | dataset transactions with status and type |
| `dataset_schemas` | `dataset_rid, branch_id` | the field list as jsonb |
| `files` | `dataset_rid, transaction_rid, path` | materialized files: logical path, size, storage location, `content` for UTF-8 text and `data` (bytea) for binary files. Both are persisted in Postgres and materialized on disk under `FOSSANTIR_DATA_DIR`. |
| `connections` | `rid` | `type` is one of clickhouse, postgres, duckdb, sqlite or files, plus `config jsonb` and `secret_ref` |
| `dataset_sources` | `dataset_rid` | a virtual dataset's connection and either `table_ref` or `query` |
| `object_types` | `id` | registered object types: rid, backing dataset, primary key, title property, display names and properties |
| `link_types` | `id` | `from_object_type`/`from_key` is the one side, `to_object_type`/`to_key` the many side, plus cardinality and display metadata |
| `kv` | `namespace, key` | jsonb values for services that keep their own state. Compass trash, workspace recent views, logic files and narrative favorites live here. |

Every table except `kv` has a `seq bigserial` column, and the store loads rows ordered by it, so array order survives a restart.

## the store facade

`server/lib/store.ts` keeps its exported arrays (`resources`, `branches`, `transactions`, `files`, `schemas`) and adds `connections`, `datasetSources`, `objectTypeDefs` and `linkTypeDefs`. At import it runs migrations, loads every table into the arrays, and seeds the demo data from `server/db/seed.ts` if the `kv` flag `fossantir/seeded` is missing. Services keep mutating the arrays directly.

`flush()` diffs each array against a snapshot of what it last wrote, upserts changed rows, deletes removed ones and writes changed file contents to disk. `server/index.ts` awaits it after every non-GET request, and a one second interval catches writes made elsewhere. `server/test/compass-persistence.test.ts` creates, renames, moves and trashes folders, restarts the server and checks the tree.

## connections and secrets

A connection's `config` holds plain settings such as `url`, `user` and `database`. The password never goes in Postgres. `secret_ref` is one of these:

- `file:<name>` reads `<FOSSANTIR_SECRETS_DIR>/<name>`
- `env:<NAME>` reads an environment variable
- `pass://vault/item/field` runs `pass-cli item view <ref>`

`resolveSecret` in `server/query/connections.ts` strips one trailing newline and caches the value for the life of the process.

Connections are created through the sources API. A ClickHouse connection takes a url, a user and a `secretRef`. Use a read-only user with execution time, memory and row caps. The ClickHouse client posts the SQL over HTTP with `FORMAT JSONCompact`, sends the user and key as `X-ClickHouse-*` headers, and passes parameters as `param_<name>` URL arguments.

## plan IR

`server/query/plan.ts` defines the plan:

- `scan(dataset)` reads a dataset rid
- `filter(input, where)`, `project(input, columns)`, `sort(input, keys)` and `limit(input, limit, offset)`
- `aggregate(input, groupBy, metrics)`, where a metric is `count`, `countOf`, `sum`, `avg`, `min`, `max` or `distinct`
- `join(left, right, on, inner|left)`

Expressions are `col`, `lit`, `true`, `false`, the six comparisons, `in` with a value list, `inPlan` as a semi-join against another plan, `and`, `or`, `not`, `isNull`, `notEmpty`, `contains` (case insensitive unless `caseSensitive`) and `startsWith`, `regex` (partial match, optionally ignoring case, always with dot matching newlines), `lower`, `when` for `CASE WHEN`, `bucket` for fixed-width numeric buckets with an optional origin, `epochMs` for timestamps as epoch milliseconds, `monthIndex` as `year * 12 + month - 1` for month and year buckets, `timeBucket` (second through year, weeks starting Sunday or Monday) and `timePart` (hour of day, day of week, day of month, day of year, ISO week, month), the last two taking an IANA time zone. `timeBucket` returns the bucket start as epoch milliseconds. The metrics are `count`, `countOf`, `sum`, `avg`, `min`, `max`, `distinct` (approximate), `countDistinct` (exact), `median`, `stddev`, `variance`, `nullCount` and `percentNull`.

## dialects

`translate(plan, dialect, source)` in `server/query/sql.ts` folds a chain of scan, filter, aggregate, sort and limit into one `SELECT`. It wraps the query in a subquery only when a later node cannot merge, such as a filter after an aggregate or a sort after a limit.

| | clickhouse | duckdb | postgres | sqlite |
| --- | --- | --- | --- | --- |
| identifiers | backticks, with backslash and backtick escaped | double quotes | double quotes | double quotes |
| parameters | `{p0:String}`, `Int64`, `Float64` or `UInt8` from the JS type | `$1` | `$1` | `?1` |
| contains | `positionCaseInsensitiveUTF8(toString(x), p) > 0` | `contains(lower(...), lower(p))` | `strpos(lower(...), lower(p)) > 0` | `instr(lower(...), lower(p)) > 0` |
| not | `NOT ifNull(x, 0)` | `NOT coalesce(x, FALSE)` | same as duckdb | `NOT coalesce(x, 0)` |
| distinct | `uniq` | `approx_count_distinct` | `count(DISTINCT ...)` | `count(DISTINCT ...)` |
| time zone buckets | `toStartOf*` on `toTimeZone(toDateTime64(x, 3, 'UTC'), tz)` | `date_trunc` on `x AT TIME ZONE tz`, converted back | same as duckdb | UTC only |
| epoch ms | `toUnixTimestamp64Milli(toDateTime64(x, 3, 'UTC'))` | `epoch_ms(CAST(x AS TIMESTAMPTZ))` with the session in UTC | `extract(epoch ...) * 1000` | `strftime('%s', x) * 1000` |

Values go through parameters, and limits, offsets and bucket widths are checked numbers written inline. The object set compiler casts filter terms to the field's type before they reach a plan, so ClickHouse never compares a `String` parameter with a numeric column.

## execution

`execute(plan)` in `server/query/executor.ts` finds the engine of every scan. A dataset with a `dataset_sources` row runs on its connection. Any other dataset is materialized and runs on the shared in-process DuckDB instance from `@duckdb/node-api`, which works under bun. A materialized scan becomes `read_csv([...], all_varchar = true, union_by_name = true)` over the files visible on master, which are the committed transactions since the last snapshot, latest file per path. Each schema column is `TRY_CAST(NULLIF(col, '') AS type)`. The executor flushes the store first so DuckDB sees current files.

- When every scan is on one engine, the whole plan runs there.
- An `inPlan` whose subplan is on another engine runs first, capped at 100,000 distinct values, and becomes an `in` list.
- A join across engines runs each side on its own engine, writes each result to a temporary JSON file, and joins them in DuckDB.
- A plan that is not a limit or an ungrouped aggregate gets `LIMIT 10000`. Grouped aggregates in the object set service carry their own `LIMIT 1000` on buckets.

Filters, group-bys, metrics, sorts and limits are always part of the query sent to the source.

## object sets

`server/services/object-set-service.ts` compiles an object set into a map from object type id to a predicate:

- `base` maps its type to `true`.
- `static` becomes `primaryKey IN (...)` for each type.
- `filtered` ANDs the compiled filter. The filters covered are `exactMatch`/`terms`, `range`, `phrase`, `multiMatch`, `prefixOnLastToken`, `hasProperty`, `and`, `or` and `not`.
- `unioned` ORs predicates per type, `intersected` ANDs them for types present in every set, and `subtracted` ANDs the negation.
- `searchAround` over a link type becomes an `inPlan` semi-join from the source type's key to the target type's key. Inside one ClickHouse connection that is `author_id IN (SELECT id FROM ... WHERE ...)`.
- references to stored sets resolve recursively.

Object pages run one count and one `LIMIT/OFFSET` fetch per type. Aggregations run one query per type for the top level metrics and one grouped query per subaggregation, with that bucket's metrics computed in the same query. Fixed-width numeric buckets first query min and max when the client sends no width and then use `(max - min) / 25`. Date buckets use `epochMs` for week, day, hour, minute and second, with weeks offset to Monday, and `monthIndex` for months and years. Null counts come from `not(hasProperty)`. Min and max on a timestamp return epoch milliseconds.

Object types come from `object_types` first. A dataset that backs no registered type still gets a derived type named after the dataset, with its first field as the primary key, as before. Link types come from `link_types`, and the demo links are seeded there.

## sql console

`foundry-sql-server` finds dataset references in the query by rid, by name, or by compass path in quotes, with or without the leading `Foundry` segment, such as `"/Foundry/Home/Twitter/tweets"`. If every reference is on one external connection, it replaces each reference with the real table and passes the query through. Materialized datasets become DuckDB temporary views. A query that mixes local datasets and external SQLite/DuckDB/Postgres/ClickHouse-backed virtual datasets stages the nonlocal tables into JSON files under `server/data/cache` and lets DuckDB run the final join. The query is wrapped as `SELECT * FROM (<query>) LIMIT <rowLimit, at most 10000>`. `SHOW TABLES` now returns the local dataset catalog in Spark's three-column shape (`namespace`, `tableName`, `isTemporary`) and `DESCRIBE <dataset>`/`DESC <dataset>` returns schema rows as `col_name`, `data_type`, `comment`, but the engine still is not Spark SQL: only read-only queries starting with `SELECT`, `WITH`, `VALUES`, `SHOW` or `DESCRIBE` run, and Spark-only grammar and functions outside those narrow cases still depend on a real Spark SQL engine. The sync response carries `result` as a base64 Arrow IPC stream, `resultFormat: "ARROW"` and `queryStructure.inputs`, which the dataset app's SQL console needs.

## dataset rows, stats and titles

`server/lib/dataset-rows.ts` runs on the planner for virtual datasets only. `rowCountOf` is a cached `count` (60 s), `cachedRowCount` is the synchronous variant that refreshes in the background and is used by `hubble` lineage nodes and the `graphql-gateway` object type count. `previewRows` is `limit(scan, 1000)` and backs `/dataproxy/query` and `branches/{b}/preview`. `columnStatsOf` is one aggregate with null counts, approximate distinct counts (`uniq` on ClickHouse), min, max and mean, cached for 10 minutes, and backs `foundry-stats` (`computed-stats-v2/get-v2`, the v1 stats routes) and `monocle` table stats. On the 142M row Tweet dataset the first stats call takes about 33 s and later calls are served from the cache. Materialized datasets keep the file-based path because it honours branch and end transaction.

Object titles come from `titleFieldOf` in `server/lib/store.ts`: the registered `title_property`, otherwise the first string column that is not the primary key, otherwise the primary key. `ontology-metadata`, `object-set-service`, `phonograph2-objects` and `graphql-gateway` all use it, and null property values are left out of object payloads because the object-view client rejects `{type:"null"}` values as `propertyValueTypeMismatch` and shows `<invalid-type>`. `SHORT` columns are served as `integer` because the client's property value union (module `347307`) has no `short` member. both were re-checked in a browser and cannot be changed server-side. `server/test/object-nulls-short.test.ts` pins the behavior.

## object services and csv

`server/lib/csv.ts` is the one csv parser and writer (`parseCsv`, `stringifyCsv`). It handles quoted cells, doubled quotes, commas and line breaks inside cells, CRLF and a BOM, and `stringifyCsv` quotes exactly the cells that need it.

`server/lib/dataset-records.ts` reads a dataset as `Record<string, string>` rows for the object services. A materialized dataset is parsed from its csv files. A virtual dataset goes through the planner and its values are rendered as text (timestamps become ISO). The keyed reads push their filter, sort and paging down to the connection and run without the executor's `LIMIT 10000`:

- `findRecord(rid, column, value)` and `findRecords(rid, column, values, max)` run an `eq` or `in` filter.
- `pageRecords(rid, {offset, size, search, key})` returns one page sorted by `key`. `search` is `{text, columns?}` and becomes a case-insensitive `contains` over the given columns, or all columns.
- `countRecords(rid, search)` is an ungrouped `count`.
- `distinctValues(rid, column, max)` is a grouped, sorted, limited list of non-empty values.
- `queryRecords(rid, { where, orderBy, desc, offset, size })` runs equality filters with an optional sort and returns one page plus the matching count.

`findRecord`, `findRecords` and `distinctValues` also take a branch id. With a branch they run on the planner for a materialized dataset too, so DuckDB reads the csv files of that branch with the schema's types. All of them fall back to empty when the connection fails. `recordsOf(rid)` and `recordsNow(rid)` remain as the whole-dataset reads. For a virtual dataset they serve a 15 s cache of the first 10,000 rows, which `warmRecords(rid)` fills.

- `phonograph2-objects` object pages, `/search` and lookups, and `phonograph2` `/scroll` and the registry object counts, use `pageRecords`, `countRecords` and `findRecord`, so totals and pages cover every row.
- `fforms` entries load the requested objects with `findRecords` on the primary key column. A dataset without a schema has no key column and is read from its csv files.
- `objects-data-funnel` indexes a virtual type with one `countRecords` call. It keeps no row hashes for it, so it reports every row as unchanged and does not check for duplicate or null keys.
- `actions` submission criteria load each object parameter with `findRecord` before evaluating, and `machinery` loads the instance object with `findRecord` when it creates an instance, fires a timer or runs a manual transition. Automatic transitions after an edit read csv files, because a virtual object cannot be edited.
- the `mcp-runtime` object tools use `queryRecords` for `query_<type>`, `findRecord` for `get_<type>` and `pageRecords` for resource samples. `issues-gateway` calls `recordsOf` from `issues.ts`, which is the issue event log and not a dataset read.
- `graphql-gateway` `ObjectType.object(primaryKey)` uses `findRecord`, and `ObjectType.objects` uses `pageRecords` and `countRecords`, with the title filter searching the title and primary key columns. `warmObjectDatasets` still warms the cache before a batch, and `objectByRid` reads a prefetched row from `loadObjectRows` (object set service, pushed down) before falling back to the cache.
- `channel-service` reads through a per-request reader that always goes through the planner. For a materialized dataset it walks the requested branch chain to the first branch with a committed transaction and passes that branch to `findRecords` and `distinctValues`. A virtual dataset (which has only `master`) is read without a branch. Object and object set resolution preload the requested primary keys in batches of 1000 `in` lookups per type, so 10,000 objects resolve in a handful of queries.
- `objects-writeback` reads only csv files for existence checks and revert checks, since writes to a virtual dataset are refused. A `/writeback` snapshot of a virtual object type does not copy rows. It registers the writeback dataset as a source on the same connection, with a `SELECT` that renames the columns to the writeback names, so the writeback dataset is a live view over every row. Writes to a virtual dataset are refused with "the backing dataset is virtual and read-only", because there is no way to write back to the connection. Writes to materialized datasets are quoted csv, so values may hold commas, quotes and line breaks.
- `mcp` `query_sql` runs `executeSqlQuery` from `foundry-sql-server`, the SQL console engine. A query over one connection is pushed down to it, so counts and filters see every row. It returns at most 1000 rows and sets `truncated` when there are more.

Limits:
- the `mcp-runtime` `run_sql` tool loads `recordsOf`, so it sees only the first 10,000 rows of a virtual dataset.
- `graphql-gateway` `datasetObjects` (rid lookups that miss the prefetch) only sees the cached rows.
- The cached reads can be up to 15 s stale.

## connection types and the connections page

`server/query/connections.ts` has a runner for every type. Row values leave the runners as plain JSON: dates become `YYYY-MM-DD HH:MM:SS` in UTC, bigints become numbers or strings, binary becomes hex and nested values become JSON text.

| type | config | runner |
| --- | --- | --- |
| `clickhouse` | `url`, `user`, `database` | HTTP, as above |
| `postgres` | `url` with no password | `Bun.SQL` pool per connection, rebuilt when the url or the resolved secret changes, closed on edit and delete |
| `sqlite` | `path` | `bun:sqlite`, opened read only per query |
| `duckdb` | `path`, or empty for in-memory | `@duckdb/node-api` instance per file, opened `READ_ONLY` and cached |
| `files` | `root`, an absolute directory | the shared in-memory DuckDB instance |

A `files` dataset is registered with a path or glob relative to the root, such as `events/*.parquet`, `people.csv` or `exports/*.*`. Registration resolves the pattern under the root, rejects anything that leaves it, expands matching parquet, csv, tsv, json, jsonl and ndjson files, groups them by extension, and stores a `SELECT * FROM ... UNION ALL BY NAME ...` query in `dataset_sources.query` when the glob mixes extensions. Columns come from `DESCRIBE`.

`server/query/introspect.ts` holds `testConnection`, `listSchemas`, `listTables` and `describeTable`, and maps source types to Foundry field types. Postgres and duckdb read `information_schema`, sqlite reads `sqlite_master` and `pragma_table_info` and maps by affinity, so every `INT` column is `LONG`. ClickHouse reads `system.databases`, `system.tables` and `system.columns`. Files lists up to 2000 supported files under the root, 8 directories deep, skipping dot files.

`registerVirtualDataset` in `server/lib/sources.ts` works for every type. It reads the columns, then writes the compass resource, `master` branch, committed snapshot transaction, schema and `dataset_sources` row. `registerClickhouseTable` is the same function.

The page is the Connections app at `/workspace/fossantir-connections`, a Blueprint app inside the workspace shell, see [blueprint-apps.md](../apps/blueprint-apps.md). `/fossantir/connections` redirects to it. It is admin only like the rest of `/fossantir`. The Data Connection app itself (`/workspace/data-ingestion-app`) has no client code in the bundle corpus, so nothing in it is wired. The page lists connections, tests them, browses schemas and tables with column previews, and registers the selected tables into a compass folder. `server/services/fossantir-connections.ts` serves its api at `/fossantir/api/connections`, admin only:

| method | path | does |
| --- | --- | --- |
| GET, POST | `/` | list or create. The body is `{ name, type, config, secretRef }` |
| GET, PUT, DELETE | `/{rid}` | read, change `config` and `secretRef`, or remove. Remove fails with 409 while datasets read from it |
| POST | `/{rid}/test` | `{ ok, version, ms }` or `{ ok: false, error }`, always 200 |
| GET | `/{rid}/schemas` | schema names |
| GET | `/{rid}/tables?schema=` | `{ schema, name, kind }` |
| GET | `/{rid}/columns?table=` | Foundry fields |
| POST | `/{rid}/register` | `{ parent, tables: [{ table, name? } | { query, name }] }`, 201 with the new dataset rids |
| GET | `/folders` | compass folders and projects with their path, for the target picker |

Creation validates the config per type and keeps only the known keys. A url with an embedded password is a 400, and `secretRef` must start with `env:`, `file:` or `pass://`. Local `sqlite`, `duckdb` and `files` connections check per-user allowed path prefixes configured via `PUT /fossantir/api/admin/users/{id}/connection-paths` (or globally via `PUT /fossantir/api/admin/connection-paths` and `FOSSANTIR_CONNECTION_ALLOWED_PATHS`), resolving symlinks and rejecting paths outside the caller's allowed directories with 403. The default dataset name is the last part of the table name. A name already used in the target folder is a 409. The SQL console and object sets work on these datasets without changes, and the console wraps a `query`-backed source in a uniquely aliased subquery because Postgres requires an alias.


`server/test/connections.test.ts` covers each runner and the api. The postgres test needs the compose Postgres, and the api test starts a server on port 5801 with its own database.

## extending it

- A new adapter needs a case in `runOn`, a dialect in `sql.ts` if the SQL differs, and a registration helper that writes `resources`, `branches`, `transactions`, `dataset_schemas` and `dataset_sources` the way `registerClickhouseTable` does.
- To move a service onto the planner, build plans with `scan(datasetRid)` and call `execute`. Read the result through `columns` and `rows`, and keep the response shape the service returns today.
- Service state kept in JSON files can move to `kvGet` and `kvSet` from `server/db`.
