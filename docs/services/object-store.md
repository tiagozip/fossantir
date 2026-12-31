# object store

`server/lib/object-store.ts` keeps one postgres table per registered object type, in the `objstore` schema. ontology reads use these tables once they are in sync, and use the backing dataset until then.

## tables

each type gets a table named `o_<hash of type id>_<build stamp>`. every property becomes a typed column: integer, smallint, bigint, double precision (FLOAT, DOUBLE and DECIMAL), boolean, date, timestamptz or text. a hidden `_src` column holds the dataset file path the row came from. values that fail to cast become null, which matches the `TRY_CAST` the duckdb dataset path does.

a full build always indexes the primary key, every link key from `linkTypeDefs`, the title property and `_src`. it also adds a `pg_trgm` GIN index on `lower(col::text)` for each text property, and one GIN index on a `simple` tsvector over all text properties. the tsvector expression joins columns with `coalesce` and `||`, because `concat_ws` is not immutable and postgres refuses it in an index. a column that object-set filters use three times gets its own index in the background, and that index list survives rebuilds. `objstore.types` stores the table name, the last synced transaction, a schema signature, a content fingerprint and the state of each type.

## sync

- a commit on the backing dataset queues a sync for any type the store already knows about. the first read of a type queues one too.
- after the server starts listening, `warmObjectStore` syncs types one at a time, so the first read does not pay for a cold duckdb and a csv scan. it covers types that are registered, used by a link type or indexed before, and skips a type whose active files are over 16 MB. those still sync on first read.
- APPEND and UPDATE transactions sync incrementally. for each file in the new transactions, the store deletes the rows whose `_src` matches that path and loads the file again.
- a SNAPSHOT, a DELETE, a schema change or a fingerprint mismatch triggers a full rebuild into a new table. the store switches to the new table and drops the old one when the build finishes.
- duckdb streams csv and parquet files once through `duckdbStream`, in chunks of `FOSSANTIR_OBJSTORE_BATCH` rows, 20000 by default. each chunk is inserted with one `json_populate_recordset` statement, so a file is never rescanned per batch. one million rows sync in about 12 seconds on a laptop.
- on restart the store reuses a table only if the dataset's current csv content hashes to the stored fingerprint.

## edits

objects-writeback edits arrive through `onObjectEdit`. in one postgres transaction the store deletes the old primary key, inserts the new row with its old `_src`, and appends a row to `objstore.edits` with the type, primary key, kind, action rid and the before and after values. `objectStoreEdits(typeId)` reads that log back. `onObjectEditQueued` fires synchronously when an edit is emitted, so reads go back to the dataset until the store has applied it. an edit that lands while a sync is running makes that sync count as stale, and the store queues a full rebuild. a failed table-edit batch that rolls back file content calls `invalidateDataset`, which also rebuilds.

## reads

`objectScan(t)` returns a scan node with `engine: "objstore:<type id>"` when the type is in sync, and a plain dataset scan when it is not. the executor has a small custom engine registry (`registerEngine`). it translates any plan whose scans all use the store with the postgres dialect, so the existing filter grammar, search-around semi-joins, sorts and aggregates all run as postgres sql. row-level policies still apply, because the scan keeps its dataset rid.

the store serves these callers:

- object-set-service: paging, counts, static sets, search-around, aggregations and suggestions
- ontology v2 objects and v2 links, which go through object-set-service
- ontology v2 aggregate, which pushes requests down to sql. a multi-type object set becomes one UNION over the type tables, each projected to the same group and metric columns, with one aggregate on top. eq, range, in, isNull, startsWith, and, or and not filters, exact, fixedWidth and duration groups, and count, sum, avg, min, max and distinct metrics run in the database. other requests use the old in-memory path, which is capped at 10k objects.
- phonograph2 objects: type paging, search and lookup by primary key

the postgres translator turns `contains` and `startsWith` into escaped `LIKE` on `lower(col)`, which the trigram indexes serve. phrase search without property ids only looks at text properties, and multi-match search uses a new `textSearch` expression that becomes `to_tsquery` with prefix terms on postgres and an OR of contains on other dialects.

object-set-service runs one query for a first page over a single type, and only runs the count when that page is full.

## branches

a read on a branch other than master builds a separate table for a derived type with id `<type id>@<branch>`, from that branch's committed transactions and schema. it syncs and stays fresh the same way master does. until it is ready, branch reads use the dataset scan on that branch.

the store indexes master reads of any object type whose dataset has no external source, including the pseudo types that every dataset gets. `FOSSANTIR_OBJSTORE=registered` limits it to types in `objectTypeDefs`, and `FOSSANTIR_OBJSTORE=off` turns it off.

## tests

`server/test/object-store.test.ts` covers the dataset fallback, matching results, incremental appends, writeback edits with the edit log, snapshot rebuilds, multi-type aggregation, contains, prefix and word search, parquet streaming, branch tables, boot indexing and page totals. `server/test/object-store-perf.test.ts` runs only with `FOSSANTIR_PERF=1`, and `FOSSANTIR_PERF_ROWS` sets the row count, one million by default.

## browser check

checked in headless chromium against a dev server with the store on: a Workshop object table over Flight lists its three objects, the object view shows Flight properties and its Origin airport link, following that link loads the airport and its flights, and Object Explorer search for SFO returns only SFO. picking an object type in the Workshop object set editor needed `ObjectTypeVersionFragment` to also select `propertiesV2`, which `server/lib/gql-synth.ts` now adds. sorting in the Workshop table was not checked in the browser, since the default table only has a title column. sorting is covered in the store tests.
