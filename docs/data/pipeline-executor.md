# pipeline executor

file: `server/services/pipeline-executor.ts`. it runs a pipeline graph when a build targets one of its output datasets. the build entry points are the ones in [build2.md](build2.md), so `POST /build2/api/manager/runDatasetBuild/branches/{branch}`, `POST /build2/api/builds`, the submit variants and the scheduler's run-now all reach it through `startRun`.

## where the graph comes from

the executor reads the latest saved version of each pipeline. the builder pushes a version to `POST /eddie/api/pipelines-v2/{rid}/sandboxes/{sandbox}/push`, and the body's `snapshot` is kept per version in `server/services/eddie.ts`. the pipeline and version state is persisted in the `kv` table under `eddie/pipeline-state`, so a graph survives a restart. `pipelineGraphs()` in `eddie.ts` returns the latest snapshot of every pipeline.

a build of dataset `D` runs the first pipeline whose `targets` contains `D`. a dataset with no matching target keeps the seeded success path from build2 and writes nothing.

## graph shape

the executor reads two arrays from the snapshot. this is the executor's own format. the builder client's transform shape is not known yet, so a graph only runs when it is pushed in this form.

```json
{
  "transforms": [
    { "id": "late", "type": "filter", "input": "ri.foundry.main.dataset.flights", "column": "delay_min", "op": "gte", "value": "10" },
    { "id": "slim", "type": "select", "input": "late", "columns": ["flight_id", "origin", "dest", "delay_min"] },
    { "id": "named", "type": "rename", "input": "slim", "renames": { "dest": "destination" } }
  ],
  "targets": [{ "datasetRid": "ri.foundry.main.dataset.delayed", "input": "named" }]
}
```

an `input` is either a dataset rid or the `id` of another transform. a dataset rid reads that dataset as a scan.

| type | fields | notes |
| --- | --- | --- |
| `select` | `columns` | keeps the listed columns in the listed order |
| `filter` | `column`, `op`, `value` | `op` is `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `isNull` or `notNull`. `contains` ignores case. a numeric column coerces a numeric string `value` to a number |
| `rename` | `renames` | maps old names to new ones and keeps every other column |
| `join` | `left`, `right`, `on`, `joinType` | `on` is a list of `[leftColumn, rightColumn]` pairs. `joinType` is `inner` (default) or `left`. a right-side column whose name is already taken on the left is renamed to `<name>_right`, so a join of two datasets that both have `id` writes `id` and `id_right` |

the target's `input` names the transform or dataset whose rows become the output. a target also takes a `writeMode` of `SNAPSHOT` (default), `APPEND` or `UPDATE`, and `UPDATE` needs a `primaryKey` list of output column names.

## execution

1. the executor builds one query plan from the target's input, following transform references. a cycle fails the build.
2. every `select`, `filter` and `rename` checks its columns against the input, so a missing column fails with `transform <id> uses unknown columns: <names>`.
3. the plan runs on the shared DuckDB instance through `execute()` in `server/query/executor.ts`. reads are branch aware: each input dataset is read on the build's branch when it has a committed transaction there, and falls back to `master` otherwise. `ExecOptions` carries a per-dataset `branches` map and a per-dataset `since` map for this, plus `maxRows` to opt out of the default 10,000 row cap.
4. the output rows become one committed transaction on the build's branch, of the target's write mode.

| write mode | transaction | file | schema |
| --- | --- | --- | --- |
| `SNAPSHOT` | `SNAPSHOT` | replaces `data.csv` | replaced with the output columns |
| `APPEND` | `APPEND` | one new `append-<stamp>.csv` per build | kept when the column names still match |
| `UPDATE` | `UPDATE` | rewrites `data.csv` with merged rows | replaced with the output columns |

`APPEND` and `UPDATE` are incremental. the executor remembers the last transaction it read on every input dataset and branch, in the `kv` table under `pipeline-executor/watermarks`, and the next incremental build scans only the transactions after that mark (`activeFiles(datasetRid, branchId, sinceTxnRid)`). `UPDATE` reads the current output rows, drops the ones whose `primaryKey` tuple appears in the new rows and writes the union, so an incremental run upserts. a `SNAPSHOT` target always rescans everything.

the executor writes with `maxRows: 0`, so there is no row cap on a pipeline output. duplicate output column names still fail the build (`output columns are not unique`), but a plain join no longer produces them because the right side is renamed first.

DuckDB types map to Foundry types by `foundryType` in `pipeline-executor.ts`: `BYTE`, `SHORT`, `INTEGER`, `LONG`, `FLOAT`, `DOUBLE`, `DECIMAL`, `BOOLEAN`, `DATE`, `TIMESTAMP`, `BINARY`, `ARRAY`, `MAP`, `STRUCT` and `STRING`. the inverse map in `server/query/executor.ts` (`duckTypes`) casts `DATE`, `TIMESTAMP` and `BINARY` on read as well, so a date column survives a round trip through csv.

## markings through builds

Pipeline and Python repository outputs inherit the union of their actual inputs' markings, including markings inherited from Compass parents. Existing output markings remain. Propagation happens after successful computation but before the transaction commit notification; failed computations do not alter the output. Resource metadata persists the union in Postgres, and normal read enforcement applies to derived data. Build2 also refreshes markings when an unchanged build is skipped, so changing input security does not require a new data transaction.

`server/test/data-lineage-markings.test.ts` covers a two-step pipeline, inherited and unrelated labels, skipped builds, a Python union, failed builds, the build2 endpoint and stored resource metadata. Propagation is conservative: removing an input marking does not automatically remove it from previously materialized output, and unmarking approvals are not applied by this executor.

## build records

`startRun` in `server/services/build2.ts` records every build in `server/lib/build-runs.ts`. the list is stored in the `kv` table under `build2/runs` and written after each build. a run has `buildRid`, `jobRid`, `datasetRid`, `branch`, `status` (`SUCCEEDED` or `FAILED`), `startedAt`, `finishedAt`, and on success `transactionRid`, or on failure `error`.

the job tracker, the build2 reports and the scheduler read the same list, so a run-now build appears in the builds overview with its real status. the failed count and the status filter use the run's status, not a fixed value.

## publishing

`POST /pipelines-v2/{rid}/sandboxes/publish/{sandboxId}` and `POST .../sandboxes/set-published` (body `{sandboxIds}`) update the pipeline's `publishedSandboxes`, persist it in `eddie/pipeline-state`, and start one build per output dataset for every sandbox that was not published before. `unpublish/{sandboxId}` only removes it. the build runs through `startRun` on the sandbox's backing branch: `master` for the first sandbox, otherwise the slug of the sandbox name. the build reads the graph from that sandbox's head version (`pipelineGraphs(branch)`), and creates the output dataset's branch from `master` if it is missing. a sandbox that is not published never feeds a branch build, and a graph with no executor-format `targets` starts nothing.

## checks

`server/services/pipeline-executor.test.ts` covers a filter, select and rename chain that writes a snapshot, a missing-column failure with no transaction, a dataset without a pipeline, a join of flights and airports, a join of two datasets that share every column name, an incremental `APPEND` that only picks up the new input transaction, an `UPDATE` that upserts on a primary key, a build on a branch whose inputs resolve per branch with a master fallback, and a 12,000 row output with date, timestamp, decimal and boolean columns.

## not covered

- the builder client cannot author transforms yet. the transform palette still lacks the executor's `select/filter/rename/join` graph types, even though `/eddie/api/transformations/all` no longer returns an empty catalog. `check-buildable-compacted` therefore still reports `transformNotFound` for executor transforms because the client contract in this corpus never advertises those dataset transforms.
- the executor only writes to a branch the output dataset already has, and `DELETE` transactions are not produced. an `UPDATE` with no `primaryKey` fails rather than guessing a key.
- aggregations, unions, casts and expression columns: the internal graph still has only `select`, `filter`, `rename` and `join`.
- the builder's deploy endpoints answer typed `deployable` and `succeeded` envelopes and are covered by `server/services/eddie.test.ts`. the earlier client crash `Cannot read properties of undefined (reading 'canCreateLinkTypes')` came from `allOntologies` returning an empty list when no dataset had a schema yet. the gateway now always returns the local ontology with its permissions, and `server/test/builder-lineage.test.ts` checks the permissions field. a 2026-11-26 Playwright run on a fresh pipeline loads the deploy panel without page errors. `Deploy pipeline` stays disabled until the pipeline has an output, so starting a real run from the button still needs a seeded pipeline with a target.
