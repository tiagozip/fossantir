# eddie check-buildable

`POST /eddie/api/pipelines-v2/instantiated-transforms/check-buildable-compacted` (`checkBuildableWithCompaction` in the client) checks a pipeline snapshot and returns one entry per transform and per output. the implementation is `checkBuildable` in `server/services/eddie.ts`. logic transforms still go through `_pipeline-validation.ts`, and the results are merged.

## request

the client sends `{pipeline, branch, backendType, fallbackBranches, pinnedInputs, scope}`. the check reads `pipeline.transforms`, `pipeline.targets`, `pipeline.groups`, `branch` and `fallbackBranches`. input schemas come from `schemaOf` in `server/lib/store.ts`, trying `branch`, then each fallback branch, then `master`.

a transform is `{id, transformId, arguments}`. the older executor format `{id, type: "select"|"filter"|"rename"|"join", input, ...}` is normalized to the same shape, so graphs the executor runs also validate.

## dataset transforms

the corpus has no server-side definition payload for dataset transforms, so ids and parameter names are inferred. the argument value tags (`column`, `columnPair`, `dataset`, `joinType`, `transformOutput`, `composite.list.elements`) are the ones the client bundles define. value readers are tolerant: a column is `{type:"column", column:{columnName}}` or a plain string, and a dataset input is a `transformOutput` reference, `{type:"dataset", dataset:{rid}}` or a rid string.

| id | parameters | output columns |
| --- | --- | --- |
| `select` | `input`, `columns` | the listed columns in order |
| `filter` | `input`, `column`, `operator`, `value` (optional) | input columns |
| `rename` | `input`, `renames` (pairs) | input columns with new names |
| `cast` | `input`, `column`, `targetType` | input columns, the target one retyped and nullable |
| `join` | `left`, `right`, `joinType` (optional), `on` (pairs) | left columns, then right columns, name clashes get `_right`, `_right_2` |
| `aggregate` | `input`, `groupBy` (optional), `aggregations` | group columns, then one column per aggregation |
| `union` | `inputs` | first input's columns, numeric types widened, nullability merged |
| `sort` | `dataset`, `sorting` | input columns |
| `dedupe` | `input`, `columns` (optional) | input columns |
| `derive` | `input`, `columns` (list of `{alias, expression}`) | input columns, then each computed column, or replacing the column with the same name |
| `window` | `input`, `partitionBy` (optional), `orderBy` (optional), `windows` (list of `{function, column, alias}`) | input columns, then one column per window function |
| `pivot` | `input`, `groupBy` (optional), `pivotColumn`, `values`, `aggregations` | group columns, then one nullable column per value and aggregation, named after the value, or `<value>_<alias>` when there are several aggregations |

`sort` uses the client's own argument names (`dataset`, and `sorting` holding a `sort` value with `columns: [{columnName, direction}]`), the same ones `server/lib/pbx-translate.ts` reads, so a Pipeline Builder sort node validates as it is.

## computed columns

a `derive` expression is a column reference (a string or a column value), `{literal: value}` or `{op, args}`. the ops and their types:

- `add`, `subtract`, `multiply`, `mod` need numeric arguments and return the widest one. `divide` returns a nullable `DOUBLE`.
- `eq`, `ne`, `gt`, `gte`, `lt`, `lte` need comparable types and return `BOOLEAN`. `and`, `or`, `not` need booleans. `isNull` and `notNull` return a non-null `BOOLEAN`.
- `concat` returns `STRING`. `upper`, `lower`, `trim` and `length` need a string, and `length` returns `INTEGER`.
- `cast` takes `targetType` and follows the same rules as the `cast` transform.
- `coalesce` and `if` (condition, then, else) return the widest branch type. a null literal makes `if` nullable, and `coalesce` is nullable only when every branch is.

the expression shape is ours, since the corpus has no server payload for Pipeline Builder expressions. a window function is one of `rowNumber`, `rank`, `denseRank` (`LONG`), `percentRank` (`DOUBLE`), `ntile` (`INTEGER`), `lag` and `lead` (the column's type, nullable) or any aggregate function. ranking and offset functions need an `orderBy`.

## other endpoints

- `check-buildable-v2` and `check-buildable-v3` take the same request as the compacted check (the client builds it with the same helper before calling `checkBuildableV3` for trial runs) and return the same body.
- `check-testable-compacted` and `check-testable` take `{pipeline, backendType, scope, tests, testData}` and return `{compactedTypes, result: [{testId, result}]}`. each test runs the buildability check with its input datasets swapped for its test data schemas. a test maps dataset rids to test data ids through `inputs`, or a test data entry names its `datasetRid` (and optionally a `testId`). a test data schema is read from `schema.fieldSchemaList`, `fields` or `columns`. a failing test returns `{transforms, outputs, argumentErrors}` with `outputs` holding the target errors, which is the shape the client's unit test loader reads. the field names inside `tests` and `testData` are inferred, the bundles only show that both are lists.

`GET /transformations/all` lists these in `allTransformDefinitions` next to the logic transforms, with `inputArity` and `argumentOrder`.

## errors

errors use the tagged shapes the client's error visitor reads. a failing graph returns `result.type = "error"` with tagged entries in `result.error.transforms` and `result.error.targets`. a passing graph returns the unwrapped form described in `docs/apps/builder.md`.

- `missingColumn {name}`: a selected, filtered, renamed, cast, joined, aggregated or primary key column is not in the input schema.
- `incompatibleColumnTypes {leftColumn, rightColumn, leftType, rightType}`: join keys or union columns whose types do not match. two numeric types are compatible. `leftType` is the type that was received and `rightType` the expected one.
- `invalidCast {source, target}`: for example boolean to date.
- `wrongDataType {expectedType, actualType}`: ordered comparison on a boolean, `contains` on a non-string, `sum` or `avg` on a non-numeric column.
- `duplicateColumn {name}`: select, rename or aggregate output names collide.
- `transformCycle {}`: on every transform in a loop.
- `transformOutputDoesNotExist` and `transformOutputNotFound`: a reference to a missing transform or to an output other than `output`.
- `transformNotFound {transformId}`: an unsupported transform type, reported on that node only.
- `generic {message}`: missing required arguments, a missing or schemaless input dataset, an unconnected input, bad operators and values, and an upstream node that already failed.
- targets: two targets writing the same dataset both get a `generic` error, and a missing input transform gets `transformOutputDoesNotExist`.

## output schemas

each successful dataset transform gets `contracts.output.structural = {type: "dataset", dataset: {columns: {<name>: {types: [{physicalType}]}}}}`. the client bundles do not show the dataset structural shape, so this is inferred. the response also carries a top-level `outputSchemas` map from transform id to `[{name, type, nullable}]` using Foundry type names, which is the form `dataset_schemas` stores.

## not covered

- the transform ids `dedupe`, `derive`, `window` and `pivot` and their argument names are ours. Pipeline Builder's own window, pivot and expression transforms still answer through the logic check or `transformNotFound`.
- `transformNotFound` is the only answer for transform types the client knows but this check does not, including every dataset transform that needs a server definition payload we do not have.
- unit test expectations are not compared against data, the testable check only validates schemas.
- column origins (`origin: {type: "dataset", parameterId}` on column values) are ignored, so a column is always resolved against the input it belongs to.

`bun test server/test/eddie-check-buildable-v2.test.ts` covers the new transforms, computed column errors, the v2 and v3 endpoints and per-test schemas in the testable check. `bun test server/test/eddie-check-buildable.test.ts` covers a valid multi-step graph with propagated schemas, a missing column, type mismatches, cycles, duplicate outputs, unsupported types and the executor format.
