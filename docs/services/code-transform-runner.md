# code transform runner

python and SQL transforms in code repositories can be executed. `runCodeTransform(repoRid, branch, outputDatasetRid)` in `server/lib/transform-runner.ts` runs python transforms, and `sqlSourcesFor` in `server/lib/sql-transform-runner.ts` plus `executeRepositorySql` in `server/services/foundry-sql-server.ts` run `.sql` files that contain `CREATE TABLE <dataset-or-path> AS SELECT ...`. `buildCodeOutput(datasetRid, branch)` in `server/services/code-transform-build.ts` finds the repository transform for the dataset, runs it, and records SQL input dataset dependencies on the dependency graph. `startRun` and `runBuildGraph` in `build2.ts` build repository outputs through `buildHooks`.

## how a run works

1. the repo files at the branch head are written to a scratch directory. a branch the repo does not have falls back to the default branch.
2. every `.py` file that mentions the output dataset rid or its compass path (and is not `test_*.py` or `conftest.py`) is imported by a python subprocess, with the shim on `PYTHONPATH`. the decorators register transforms, and the one whose `Output(...)` equals the rid or the path is selected. its `Input(...)` paths are written to a plan file.
3. each input (a rid or a compass path) is read through the query executor on the input branch (falling back to master), written as csv together with its column types, and loaded by the shim with those types applied.
4. a second subprocess runs the transform. it writes `output.csv` and a column type file. the runner commits both as a SNAPSHOT transaction with a `data.csv` file and replaces the dataset schema, the same shape `pipeline-executor.ts` commits.

on Linux the in-memory shim runs under bubblewrap with no network, a read-only system tree and interpreter, the shim directory read-only and only the run's scratch directory writable, so repository code cannot read host files or reach the network. without `bwrap` (or off Linux) a run is refused unless `FOSSANTIR_TRANSFORM_UNSANDBOXED=1` is set. Spark runs and runs on a non-local compute provider are not wrapped.

the subprocess gets a minimal environment, no stdin, `RLIMIT_AS`, `RLIMIT_CPU`, `RLIMIT_FSIZE` and `RLIMIT_NOFILE`, and is killed with SIGKILL at the timeout. a non-zero exit becomes an `Error` whose message holds the python traceback (last 6000 characters of stderr), so a build run records it as the failure message.

| env | default | meaning |
| --- | --- | --- |
| `FOSSANTIR_CODE_PYTHON` | `python3` | interpreter |
| `FOSSANTIR_SPARK_MASTER` | unset | Spark cluster master (`spark://...`, `local-cluster[...]`, `yarn`, `k8s://...`) for distributed PySpark execution |
| `FOSSANTIR_SPARK_PYTHON` | `FOSSANTIR_CODE_PYTHON` | interpreter with `pyspark` for distributed runs |
| `FOSSANTIR_SPARK_SHARED_DIR` | `$TMPDIR` | shared filesystem directory for staged Spark CSV inputs and outputs |
| `FOSSANTIR_TRANSFORM_TIMEOUT_MS` | `60000` | wall clock limit per subprocess |
| `FOSSANTIR_TRANSFORM_MEMORY_MB` | `1024` | address space limit, ignored where the platform refuses it |

when `FOSSANTIR_SPARK_MASTER` is set to a cluster master, `runCodeTransform` runs `server/lib/transform-shim/transforms/distributed.py` instead of the in-memory shim. local CSV-backed dataset files are staged directly for `spark.read.csv(...)`, while virtual, streaming, connection-backed or row-policy-guarded inputs still pass through the query executor first. Spark writes partitioned CSV output files that `commitCsv` commits as dataset parts (`server/test/distributed-spark.test.ts`).

## builds

`runPipelineBuild` runs every hook in `buildHooks` before it looks for a pipeline graph. a hook can return a transaction rid, and the code repository hook returns the rid of the snapshot it committed. when a hook returns a rid the build ends there and reports that transaction, so a dataset that both a pipeline graph and a code repository write gets one snapshot, the repository's. a repository output with no pipeline graph is built the same way, so `startRun` and the scheduler build it.

## the shim

`server/lib/transform-shim/transforms/api.py` provides `transform`, `transform_df`, `transform_pandas`, `Input`, `Output`, `configure` and `incremental`. `transform` passes `TransformInput` and `TransformOutput` objects (`dataframe()`, `pandas()`, `write_dataframe()`, `write_pandas()`). `transform_df` passes frames positionally in input order and takes the returned frame.

frames are a small list-of-dicts class with `select`, `filter`/`where`, `withColumn`, `withColumnRenamed`, `drop`, `join` (inner, left, right, full, semi, anti, on column names or a column condition), `groupBy().agg()`, `orderBy`, `distinct`, `dropDuplicates`, `limit`, `union`, `collect`, `count` and `toPandas`. `col`, `lit`, `when`, `sum`, `avg`, `min`, `max`, `count`, `upper`, `lower`, `trim`, `length`, `abs` and `coalesce` live in `transforms.api.functions`, together with the window and nested functions below. when pyspark is not installed the shim registers `pyspark.sql` and `pyspark.sql.functions` so `from pyspark.sql import functions as F` works. pandas is only needed for `transform_pandas`, `toPandas` and `pandas()`, and a pandas dataframe is accepted as an output when it is installed.

## window functions

`Window.partitionBy(...).orderBy(...)` and `.rowsBetween(start, end)` build a spec, with `Window.unboundedPreceding`, `Window.currentRow` and `Window.unboundedFollowing`. `row_number`, `rank`, `dense_rank`, `ntile`, `lag` and `lead` (with offset and default) take `.over(spec)`, and so does every aggregate (`sum`, `avg`, `min`, `max`, `count`, `first`, `last`, `collect_list`, `collect_set`). with an order and no explicit frame an aggregate covers the partition up to the current row and its ties, like Spark's default range frame. without an order it covers the whole partition. a window column can be nested in other expressions, and `select`, `withColumn` and `filter` evaluate it over the whole frame first. `from pyspark.sql.window import Window` and `from pyspark.sql import Window` both work.

## struct and array columns

`array`, `struct`, `explode`, `explode_outer`, `collect_list`, `collect_set`, `size`, `array_contains`, `element_at` (1-based), `split`, `concat_ws`, `sort_array` and `array_distinct` are provided. `col("s.field")`, `Column.getField` and `col["key"]` read struct fields and array items. lists are written as type ARRAY and dicts as STRUCT, stored as JSON text in the csv. when a later transform reads a column whose schema type is ARRAY, STRUCT or MAP, the shim parses the JSON back into lists and dicts. a SQL read of the same column returns the JSON text.

## incremental mode

`@incremental()` above or below the decorator marks a transform incremental, and the plan reports it. after a successful run the runner stores the last committed transaction of each input in the `code-transform-incremental` kv namespace, keyed by output rid and branch. the next run is incremental when the output already has a commit, every input has a stored transaction, and every transaction committed after it is an APPEND. then each input is read with `sinceTxnRid`, so the frame only holds the new rows, and the output is committed as an APPEND that keeps the existing schema. any other case, such as a new SNAPSHOT on an input, runs the whole input and commits a SNAPSHOT. `output.set_mode("replace")` forces a SNAPSHOT, and `dataframe("added")` and `dataframe("current")` both return the frame the runner passed. `runCodeTransform` returns `mode` as APPEND or SNAPSHOT. the run output file is now `{fields, mode}`, and a bare field list is still accepted.

output column types are inferred from the values: bool is BOOLEAN, int is LONG, int and float mixed is DOUBLE, datetimes are TIMESTAMP or DATE, lists are ARRAY, dicts are STRUCT, anything else is STRING. a column with an empty value is nullable.

## window functions, udfs, arrays and structs

`Window.partitionBy(...).orderBy(...)` builds a window spec, with `rowsBetween` and `rangeBetween` (both treated as row offsets). `row_number`, `rank`, `dense_rank`, `percent_rank`, `ntile`, `lag` and `lead` work with `.over(w)`, and so does any aggregate. an aggregate over an ordered window is a running total that includes ties, the spark default, and over an unordered window it covers the whole partition. `udf(fn, returnType)` works as a call or decorator, and the return type is ignored. `array`, `struct`, `size`, `array_contains`, `split`, `concat`, `concat_ws`, `element_at`, `sort_array`, `array_distinct`, `collect_list`, `collect_set`, `countDistinct`, `first`, `last`, `explode` and `explode_outer` are in `functions`, and `getItem`, `getField` and `col[...]` read array elements and struct fields. `pyspark.sql.types` holds placeholder type classes so `cast(LongType())` and `udf(..., StringType())` import. `server/test/transform-shim-spark.test.ts` covers these.

## not covered

- when a pipeline graph also targets a repo output, the hook commits the repo's snapshot and the pipeline then commits a second one on top.
- no file based (`filesystem()`) inputs or outputs, no schedules for repos. incremental mode has no `dataframe("previous")` on outputs and `dataframe("current")` does not read the full input.
- the frame is not spark. there are no MAP builders and no RANGE frames with offsets. array and struct columns are written to the output as json text in a STRING column, since the dataset layer has no ARRAY or STRUCT type yet. tests are in `server/test/code-transform-spark.test.ts` and `server/test/transform-shim-spark.test.ts`.
