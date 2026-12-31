# connector sql kinds

`sqlite` and `mysql` connector kinds, registered through `registerKind` from `server/services/connector-kind-sql.ts` with the logic in `server/lib/connector-sql.ts`. they use the existing connector routes under `/fossantir/api/connectors` (create, sync, list, delete), so a sync materializes a snapshot dataset exactly like the postgres kind.

## config

- sqlite: `path` (relative to the data directory), plus the shared fields below.
- mysql: `host`, `database`, optional `port` (3306), `username` (root) and `password`. the password is a secret field, so it has to be a reference (`env:NAME`, `file:name`, `pass://...` or `cred:connector/<id>` from `POST /fossantir/api/connectors/credentials`). literals are refused at create time and errors from the driver have the resolved password stripped.
- shared: `table` or `query` (exactly one), `incrementalColumn`, `rowLimit` (default 100000, maximum 1000000).

## sqlite file restriction

files are opened read only and must resolve, after symlinks, inside `FOSSANTIR_SQLITE_DIR` (default `data/sqlite` at the repo root). absolute paths, `..` and symlinks that point outside are refused.

## reads

- table reads validate the name against the introspected table list and quote identifiers. `select * from <table> limit <rowLimit>`.
- custom queries must start with `select` or `with`, are a single statement (a trailing `;` is dropped) and are wrapped as a subquery so the row cap applies.
- incremental reads need `incrementalColumn`. the first sync reads from the start. later syncs read `where col > cursor order by col limit <remaining>` and append. the cursor and the accumulated rows are stored in the postgres `kv` table under namespace `connector-sql`, keyed by a hash of the non-secret config. because the connector framework replaces the dataset on every sync, the pull returns all accumulated rows, and the dataset is still a snapshot of everything seen so far.
- the `>` comparison skips rows that arrive later with a cursor value equal to the current maximum. use a strictly increasing column such as an autoincrement id.

## extra routes

all admin only, prefix `/fossantir/api/connectors/sql`, body `{kind, config}`:

- POST `/test` runs `select 1`.
- POST `/tables` returns `{tables: [{name, columns: [{name, nativeType, type, nullable}]}]}`.
- DELETE `/cursor` clears the stored cursor and rows so the next sync is a full read.

## type mapping

the mapping in `mapSqlType` gives `LONG`, `INTEGER`, `DOUBLE`, `FLOAT`, `BOOLEAN`, `STRING`, `DATE`, `TIMESTAMP` and `BINARY` for the introspection routes. dataset schemas written by sync still come from the shared value inference in `server/lib/connectors.ts`, which only produces `INTEGER`, `DOUBLE`, `BOOLEAN` and `STRING`, and types an all-null column as `STRING`. aligning sync with the introspected types needs a change to that file.

## tests

`server/test/connector-sql-kinds.test.ts` builds a sqlite file with two tables and covers introspection, full sync, capped custom queries, incremental sync with cursor reset, path restriction, admin gating and mysql config handling. the live mysql test runs only when `FOSSANTIR_TEST_MYSQL` is set to a `mysql://user:pass@host:port/db` url.
