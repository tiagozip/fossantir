# connector family

database, warehouse, document store, object store, file and change capture connectors share one template in `server/lib/family/`. each kind implements `FamilyKind` (`test`, `explore`, `infer`, `read`, `incremental`) and `defineFamily` registers it as a normal `ConnectorKind`, so the existing connector sync, credentials and the Connections screen work unchanged.

## kinds

- sql: `postgres` (replaces the older kind), `oracle`, `cockroachdb`, `timescaledb`, `yugabytedb`, `redshift`, `mysql`, `mariadb`, `tidb`, `singlestore`, `sqlite`, `duckdb`, `mssql`, `clickhouse`, `snowflake`, `bigquery`, `trino`, `presto`, `databricks`, `cassandra`
- document: `mongodb` (tls, `mongodb+srv`), `elasticsearch`, `opensearch`
- files: `local-files`, `http-files`, `s3-files`, `gcs-files`, `azure-blob-files`, `sftp` (key or password), `ftp` (plain, explicit tls, implicit tls)
- formats: csv, tsv, json, jsonl, parquet, avro, xlsx, text, with gzip
- change capture: `postgres-cdc` (logical replication, pgoutput), `mysql-cdc` (binlog, works for mysql and mariadb)
- streaming: `kafka`, plus a pump route that appends new messages to a stream

oracle has no native TNS client. the `oracle` kind talks to ORDS rest enabled sql instead: `POST {url}/_/sql` with basic auth and `{statementText, offset, limit}`, paging while `resultSet.hasMore` is true. `url` is the schema base such as `https://db.example.com/ords/hr`, which needs ORDS with rest enabled sql turned on and the schema rest enabled. limits use `fetch first n rows only` and subqueries take no `as` alias. browsing reads `all_users` (where `oracle_maintained = 'N'`), `all_objects` and `all_tab_columns`. NUMBER with scale 0 maps to LONG, other numbers to DOUBLE, DATE and TIMESTAMP to TIMESTAMP. ORA errors returned inside a 200 response are raised as errors.

## config

every kind lists its fields in `configFields` (type, options, default, help). secret fields only accept a secret ref such as `env:NAME` or a stored credential, never a literal. file kinds share path, format, pattern, delimiter, header, recordPath, sheet, incremental, includePath, maxFiles, maxFileBytes and rowLimit. sql kinds take either `table` or a single `select`/`with` query. cassandra takes a table only, since cql has no subqueries.

## routes

all under `/fossantir/api/connectors/family`, admin only, rate limited as external.

- `GET /kinds`
- `POST /{kind}/test`, `/explore`, `/infer`, `/preview` with a config body
- `POST /connectors/{id}/test`, `/explore`, `/infer`, `/preview` using a stored connector
- `POST /kafka/pump` or `/connectors/{id}/pump` with `{viewRid, limit}` appends new messages to an existing stream and remembers the offsets
- `DELETE /{kind}/cursor` resets incremental state

the Connections screen shows these in a Sources panel (`web/sources.tsx`): kind picker, dynamic fields, test, browse, infer, preview, sync. magritte `sourceTypes` lists one entry per family kind.

## incremental state

the core connector kinds in `server/lib/connectors.ts` can implement `pullIncremental(config, state)`, which returns rows, the next state and whether to append. `sync` then commits an APPEND transaction that adds a file instead of replacing the dataset, keeps the previous schema, and skips the commit when nothing is new. the `rest-api` kind and the `s3-prefix` kind use it. `s3-prefix` lists a prefix with ListObjectsV2, following continuation tokens with an optional `pageSize`, reads csv, json and jsonl objects, and stores each key's ETag. a later sync appends only new keys. if a seen object changed or disappeared, it takes a fresh SNAPSHOT. `incremental: false` always snapshots and `includeKey` adds a `_source_key` column. the test `server/test/connector-s3-prefix.test.ts` runs it against an in process fake that pages listings and records the sigv4 header.

the family kinds below keep their own cursor instead:

state lives in kv namespace `connector-family`, keyed by a hash of the kind id and the non-secret config. sync replaces the dataset, so the cursor keeps the accumulated rows. sql, mongo and search kinds store `{value, rows}` and read past the highest value seen. file kinds store a signature per file (`size:modifiedAt`), skip unchanged files and drop deleted ones. kafka stores the next offset per partition. cassandra has no incremental mode.

MongoDB sync retains the BSON-inferred column type even for STRING columns. This preserves numeric-looking ObjectId values as 24-character strings instead of casting them to integers. The SCRAM wire-server incremental test reads the materialized dataset back, verifies every exact ObjectId and the persisted `$oid` watermark, and checks that an idle sync does not change the cursor. SQL Server has an in-process TDS wire-server test for the same full-to-incremental path: it verifies the materialized rows, numeric watermark and idle-sync cursor without relying on a separately provisioned server.

## change capture

both cdc kinds produce an append only change log: `op` (insert, update, delete, truncate for postgres), a position, a commit time, and either one column per field when `table` is set or `schema`, `table` and a json `data` column when it is not.

- `postgres-cdc` needs `wal_level=logical`, an existing publication, and creates the replication slot on first use. the first sync only records the starting position. the cursor holds the last commit lsn, and the previous cursor lsn is acknowledged at the start of the next read, so a failed sync never loses changes. preview reads pending changes without acknowledging.
- `mysql-cdc` needs `log_bin` and `binlog_format=ROW` and a user with replication privileges. the first sync records the current binlog file and position. the next syncs dump the log without blocking and stop at the end. column names come from `information_schema` over a second connection. json, geometry and bit columns come back as hex text. preview reads from the first binlog file.

## safety

- local paths resolve inside `FOSSANTIR_FILES_DIR`, `FOSSANTIR_DUCKDB_DIR` or `FOSSANTIR_SQLITE_DIR` with symlink checks.
- duckdb opens read only with external access off.
- `http-files` refuses private targets unless `FOSSANTIR_CONNECTOR_ALLOW_PRIVATE=1`, and does not follow redirects.
- mongo filters reject `$where`, `$function`, `$accumulator`, `$out` and `$merge`. srv lookups only accept targets under the url domain and only `authSource`, `replicaSet` and `loadBalanced` from txt records.
- search queries reject script keys. trino and databricks refuse next links on another host.
- ftp commands reject CR and LF. sftp passwords go to ssh through an askpass script and an environment variable, never argv. errors are redacted.
- tls is verified by default for ftp, mongodb, kafka, cassandra, mysql cdc and postgres cdc. `verifyCertificate: false` turns it off per connector.

## tested how

live servers, run from docker on the dev machine and gated by env vars: mysql 8.4 and mariadb 11 (`FOSSANTIR_TEST_MYSQL_URL`, `FOSSANTIR_TEST_MARIADB_URL`, also the binlog tests), azure sql edge (`FOSSANTIR_TEST_MSSQL_HOST`, `_PORT`, `_PASSWORD`), mongo 7 with tls (`FOSSANTIR_TEST_MONGO_TLS_PORT`), pyftpdlib with explicit and implicit tls (`FOSSANTIR_TEST_FTPS_EXPLICIT_PORT`, `_IMPLICIT_PORT`), openssh with a password (`FOSSANTIR_TEST_SFTP_PASSWORD_PORT`), opensearch 2 (`FOSSANTIR_TEST_OPENSEARCH_URL`), trino (`FOSSANTIR_TEST_TRINO_URL`), kafka 3.9 (`FOSSANTIR_TEST_KAFKA_BROKERS`, `_CONTAINER`), cassandra 4.1 (`FOSSANTIR_TEST_CASSANDRA_PORT`, `_CONTAINER`), postgres 16 with logical replication (`FOSSANTIR_TEST_PG_CDC_URL`). the default compose postgres covers `postgres`.

the kafka test starts its own isolated KRaft broker when Kafka 3.9.1 is installed under `~/.cache/fossantir/runtimes/kafka_2.13-3.9.1` or `FOSSANTIR_TEST_KAFKA_HOME` points to an installation. It creates and seeds the topic, uses ephemeral ports, and shuts down only its own process. No broker is downloaded during tests. The test also supports an external local Kafka installation via `FOSSANTIR_TEST_KAFKA_BIN`, pointing to its `bin` directory, with `FOSSANTIR_TEST_KAFKA_BROKERS` set to the broker address. it expects a `family-events` topic with two JSON records named `a` and `b` and one text record `not json`. the postgres CDC test starts a private cluster with logical replication and SCRAM authentication when `initdb` and `pg_ctl` are available, unless `FOSSANTIR_TEST_PG_CDC_URL` is supplied.

in process fakes that verify signatures (sigv4, shared key, jwt, scram): oracle (an ORDS fake over sqlite that pages two rows at a time and rejects `limit` and `as q`), clickhouse, mongodb scram, ftp, s3, gcs, azure, snowflake, bigquery, databricks. sftp key login runs against a user mode sshd and is skipped without one. redshift, cockroachdb, timescaledb, yugabytedb, tidb and singlestore reuse the postgres or mysql clients and were not run against those servers. nothing was run against live snowflake, bigquery, databricks, cloud object stores, or kafka with sasl.

## limits

- sql server: no tls, so a server that forces encryption is refused with a clear error. text columns decode as windows-1252 or utf-16, legacy `text`, `ntext`, `image`, `sql_variant` and spatial types are rejected.
- kafka: no consumer groups, partitions are read directly. sasl plain only. snappy, lz4 and zstd compressed batches are rejected by name, gzip works.
- sftp shells out to `ssh`. ftp uses passive mode only.
- mongo reads from the node it connects to with `primaryPreferred`, it does not discover replica set members.
- cdc: mysql binlog does not decode json, geometry or time with a negative sign. postgres pgoutput uses protocol version 1 so streaming of large transactions is off.
- cassandra: no incremental reads and no custom queries.
