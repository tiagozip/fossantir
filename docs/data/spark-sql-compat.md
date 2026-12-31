# spark sql compat

`server/lib/spark-sql-compat.ts` rewrites Spark SQL into DuckDB SQL before `foundry-sql-server` runs it. the entry point is `compileSpark(sql)`, called at the top of `executeSqlQuery`. response shapes of the service are unchanged.

## how it works

the input is cut into tokens (string literals, comments, backtick and double-quoted identifiers, numbers, words, punctuation). rewrites only touch word and punctuation tokens, so text inside string literals and comments is never rewritten. function calls are found by a word followed by `(`, the matching paren is located, the arguments are split on top-level commas and the call is replaced.

string literals are decoded with Spark escape rules (backslash escapes and doubled quotes) and re-emitted for DuckDB, using an `E'...'` literal when the value holds a backslash or control character. that makes `'\\d+'` mean the same regex it means in Spark.

## rewrites

- backtick identifiers become double-quoted identifiers, so datasets by rid, name or path still resolve in the existing reference scan.
- `nvl`, `ifnull` become `coalesce`. `nvl2`, `isnull`, `isnotnull` become `CASE` or `IS NULL` forms.
- `size`, `cardinality` become `len`. `array_contains` becomes `list_contains`. `array(...)` becomes `list_value(...)`. `array_distinct`, `sort_array`, `array_join` and `map(k, v, ...)` are mapped too.
- `collect_list(x)` becomes `list(x) FILTER (WHERE x IS NOT NULL)`, `collect_set(x)` the same with `DISTINCT`.
- `date_format(x, 'yyyy-MM-dd')` becomes `strftime` with the Java pattern converted to strptime codes. `to_date` and `to_timestamp` with or without a pattern use `try_strptime`. `date_add` and `date_sub` are covered.
- `datediff(end, start)` becomes `date_diff('day', start, end)`.
- `explode(x)` becomes `unnest(x)`. `LATERAL VIEW [OUTER] explode|posexplode(x) alias AS cols` becomes `CROSS JOIN LATERAL (SELECT unnest(x) AS col) AS alias`, or `LEFT JOIN ... ON TRUE` for outer.
- `regexp_extract` gets the Spark default group 1. `regexp_replace` replaces globally and turns `$1` into `\1`. `split` becomes `string_split_regex`. `substring_index` with a literal count becomes a `list_slice` over `string_split`.
- `percentile_approx(x, p)` becomes `quantile_disc(x, p)`.
- `CAST(x AS STRING|LONG|SHORT|BYTE|BINARY|ARRAY<T>)` and `x::type` map to DuckDB type names. every `CAST` becomes `try_cast`, matching Spark's non-ANSI null on failure. the function casts `string(x)`, `long(x)`, `int(x)` and `double(x)` are covered too.
- `<=>` becomes `IS NOT DISTINCT FROM`, `a div b` becomes `a // b`, numeric suffixes (`10L`, `1.5D`, `1BD`) are dropped.
- `LIMIT ALL` is removed, `SORT BY` and `CLUSTER BY` become `ORDER BY`, `DISTRIBUTE BY` is dropped. the service still wraps the final query in an outer `LIMIT`, and a trailing comment is dropped so it cannot swallow that wrapper.
- `a RLIKE p`, `a REGEXP p` and `NOT RLIKE` become the DuckDB `~` and `!~` operators, which match anywhere in the string like Spark. the `rlike` and `regexp_like` functions become `regexp_matches`.
- `element_at(x, i)` becomes `x[i]`, which works for 1-based and negative list indexes and for map keys. `named_struct('a', x, ...)` and `struct(x, ...)` become `struct_pack`, with `struct` naming a field after a bare column or `colN` otherwise.
- `from_unixtime(x [, fmt])` and `unix_timestamp([x [, fmt]])` go through `to_timestamp`, `strftime`, `try_strptime` and `epoch`. `add_months` uses `to_months`, `dayofweek` shifts to Spark's Sunday as 1, `weekofyear` casts to a date first, and `trunc(d, 'MM'|'YEAR'|...)` becomes `date_trunc`, returning NULL on an unknown unit like Spark.
- `locate(sub, s)` becomes `instr(s, sub)`, `get_json_object` becomes `json_extract_string`, `nanvl` a `CASE` over `isnan`, and `initcap` a split, capitalize and join.
- `array_position` returns 0 when absent, `array_union`, `array_intersect`, `array_except`, `array_max` and `array_min` map to the DuckDB list functions.

## statements

- `ANALYZE TABLE`, `REFRESH TABLE`, `CACHE TABLE` and `UNCACHE TABLE` return an empty result with no columns.
- `SHOW COLUMNS IN|FROM t` returns the dataset schema as `col_name` rows. `SHOW PARTITIONS t` returns an empty `partition` result.
- `CREATE [OR REPLACE] [GLOBAL] TEMP|TEMPORARY VIEW name [(cols)] AS select` is scoped to one request. views listed before the last statement are inlined as CTEs in front of the final query, merged into its `WITH` when it has one, so they work on local, external and mixed sources alike. only the last statement returns rows.
- `SHOW TABLES` and `DESCRIBE` keep their existing handlers.
- `CREATE [OR REPLACE] TABLE [IF NOT EXISTS] name [USING ...] [OPTIONS ...] AS query` runs the query and commits its rows as a SNAPSHOT transaction. a name that is not a dataset creates one, in the folder named by its path (`/project/folder/name`) or in the first project when the name has no slash. column types come from the DuckDB result types (BIGINT is LONG, DATE is DATE, and so on). plain `CREATE TABLE` on an existing dataset fails with `already exists`, `IF NOT EXISTS` returns zero rows written, `OR REPLACE` writes a new snapshot.
- `INSERT INTO [TABLE] name [(cols)] query|VALUES ...` commits an APPEND transaction with a file named `part-<txn>.csv`, so earlier files stay in the view. `INSERT OVERWRITE` commits a SNAPSHOT. both keep the dataset schema and match columns by position, or by the listed names with unlisted columns set to null. a column count mismatch or an unknown dataset fails.
- write statements need write access on the target and read access on every source, read up to 1,000,000 rows, and answer with one row of `num_affected_rows` and `num_inserted_rows`. the code is `executeWrite` in `server/services/foundry-sql-server.ts` and the commit helper is `server/lib/dataset-write.ts`.
- anything else still fails with `only read-only queries are supported`.

## not covered

- double-quoted text stays an identifier, while Spark treats it as a string literal.
- `DISTRIBUTE BY` is dropped rather than translated. Spark-only window frames, `json_tuple`, `from_json`, `months_between` and higher-order functions such as `transform(arr, x -> ...)` are untouched.
- writes (`INSERT`, `CREATE TABLE AS`, `MERGE`) are rejected. SQL here never mutates a dataset, builds do that.
- temporary views do not persist across separate requests, because the client sends no session id to key them on.

tests are in `server/test/spark-sql-compat.test.ts` and `server/test/sql-writes.test.ts`.
