# pipeline builder graph translation

file: `server/lib/pbx-translate.ts`. it turns a graph in the shape the Pipeline Builder client saves into the query `Plan` types of `server/query/plan.ts`, one plan per output dataset. `runPipelineBuild` in [pipeline-executor.md](pipeline-executor.md) calls it, so a graph pushed by the builder runs the same way the executor's own `select`/`filter`/`rename`/`join` graph does, with the same commit, write mode and watermark logic.

## telling the formats apart

a snapshot is a client graph when one of its `transforms` has a `transformId` or one of its `targets` has a `source`. everything else keeps going through the old path.

## shapes read from the client

the shapes below come from the builder helpers in the bundle, not from a captured payload. the corpus has no captured `transforms` body, so argument names the client code never spells out are marked as guesses.

an instantiated transform is `{ id, transformId, transformVersion, arguments }`. an argument value is a Conjure union, `{ type, [type]: body }`. `primitive` and `composite` wrap the real value, and the translator looks through both.

| value | shape |
| --- | --- |
| dataset input | `{ type: "dataset", dataset: { rid } }` |
| another transform's output | `{ type: "transformOutput", transformOutput: { id, parameterId } }` |
| column | `{ type: "column", column: { columnName } }` |
| literal | `{ type: "literal", literal: { type: "string", string: { value } } }`, also `integer`, `long`, `double`, `float`, `short`, `decimal`, `boolean`, `null` |
| expression call | `{ type: "columnExpression", columnExpression: { id, expressionId, expressionVersion, arguments } }`, wrapped in `{ type: "expression", expression }` as an argument |
| enum | `{ type: "enum", enum: { value } }` |
| sort | `{ type: "sort", sort: { columns: [{ columnName, direction }] } }` with `direction` `ASCENDING` or `DESCENDING` |
| list | `{ type: "list", list: { elements } }` |
| tuple | `{ type: "tuple", tuple: { left, right } }` |

a target is `{ id, target: { type: "dataset", dataset: { datasetRid } }, source }`. `source` is `{ type: "transform", transform: { instantiatedTransformId, outputParameterId } }` or `{ type: "dataset", dataset: { rid } }` to copy an input. the `push` handler in `eddie.ts` adds a top-level `datasetRid` to every target, and the translator reads that first. a target also takes an optional `writeMode` (`SNAPSHOT`, `APPEND`, `UPDATE`) and `primaryKey`, which are the executor's extensions.

## transforms

| `transformId` | arguments | plan |
| --- | --- | --- |
| `noOpTable` | `dataset` | the input unchanged |
| `filter` | `dataset`, `filterCondition` | `filter` |
| `project` | `dataset`, `columns`, `keepRemainingColumns` | `project`. an alias call names a computed column, a bare column keeps it. with `keepRemainingColumns` true, a same-named column is replaced in place and new ones are appended |
| `applyExpression`, `applyExpressionStateful`, `computeExpressionIfAbsent` | `dataset`, `expression` (and `disableStore: true` on `computeExpressionIfAbsent`) | `project` that keeps every column and adds or replaces one. when `expression` aliases `useLlm`, distinct `(prompt, systemPrompt)` pairs (up to 1,000) run against the configured language model for string outputs with `outputMode = simple` |
| `sort` | `dataset`, `sorting` | `sort` |
| `aggregate` | `dataset`, `groupByColumns`, `aggregations` | `aggregate`. each aggregation is an alias around `sum`, `avg`, `min`, `max`, `count`, `countDistinct`, `median`, `stddev` or `variance`. `count` with no column counts rows |
| `unionByName`, `wideUnionByName`, `narrowUnionByName`, `firstUnionByName` | `datasetsToUnion` | `setOp` `UNION` by name, folded left to right. the wide, narrow and first variants are treated as plain union by name |
| `frontendJoin` | `left`, `right`, `type`, `joinKey`, `leftColumnsToKeep`, `rightColumnsToKeep`, `rightSidePrefix` | `join` with `selectColumns`. `type` is `inner`, `left`, `right`, `full_outer`, `semi` or `anti`. an empty keep list means every column of that side. a right column is named `<prefix><name>`, and a name that is still taken gets `_right`. semi and anti joins return only left columns |

| `windowedProject` | `dataset`, `partitionBy`, `orderBy`, `expressions` | `project` that keeps every column and adds one `over` expression per aliased call. see the window section |
| `drop` | `dataset`, `columns` | `project` of every column not listed |
| `dropDuplicates` | `dataset`, `columns` | a `row_number()` over the listed columns (every column when empty), filtered to the first row. the kept row is the smallest one in column order |
| `pivot` | `dataset`, `groupByColumns`, `pivotColumn`, `aggregations`, optional `values` | `aggregate` with one `CASE WHEN` metric per pivot value. without `values` the distinct values are read from the input at plan time. a value column is named after the value, or `<value>_<alias>` when there is more than one aggregation |
| `unpivot` | `dataset`, `columns`, `nameColumn`, `valueColumn` | the `unpivot` plan. the other columns are kept. names default to `name` and `value` |
| `projectOnCondition` | `dataset`, `condition`, `expressionToApply`, `outputColumnName`, `keepRemainingColumns`, `keepMatchedColumns` | `project`. `expressionToApply` runs once per input column that `condition` matches, with every `currentColumn` call replaced by that column. `outputColumnName` is `{ type: "concat", concat: { prefix, suffix } }` or `{ type: "regexReplace", regexReplace: { pattern, replace } }`, and an empty concat keeps the name. kept columns come first in input order and the new ones are appended. `keepRemainingColumns` defaults to true and `keepMatchedColumns` to false |
| `aggregateOnCondition` | `dataset`, `condition`, `groupByColumns`, `expressionsToApply` | `aggregate` with one metric per matching column and aggregation. group columns never match. an alias may contain `{column}`, and an unaliased metric is named `<fn>_<column>`. an aggregation without an operand uses the matched column |
| `histogramChart` | `dataset`, `column`, `binCount` (default 10), optional `binWidth` | `bin_start`, `bin_end`, `count`, sorted. min and max are read from the input at plan time and the maximum falls in the last bin. nulls are skipped |
| `kmeans` | `dataset`, `columns`, `k` (default 2), `maxIterations` (default 20), `outputColumn` (default `cluster`) | Lloyd's algorithm runs at plan time over the non-null rows, starting from evenly spaced distinct points in sorted order, so it is deterministic. the plan keeps every column and adds a `CASE` that picks the nearest centroid by squared distance, lowest index on ties, null when a feature is null |
| `textBlock` | none | a note on the canvas. using it as an input fails with `transform <id> is a text block and has no output` |

the client's form code names the arguments `condition`, `expressionToApply`, `keepRemainingColumns`, `keepMatchedColumns` and `outputColumnName` for `projectOnCondition`, and `condition`, `groupByColumns` and `expressionsToApply` for `aggregateOnCondition`. the column condition is a metadata expression in the client whose ids are not in the corpus, so the condition ids are ours: `columnNameEquals`, `columnNameIn`, `columnNameMatches` (a regex), `columnNameContains`, `columnNameStartsWith`, `columnNameEndsWith`, `and`, `or`, `not`, a boolean literal, or a list of columns. type based conditions are not covered because plans only expose column names at translate time. the `currentColumn` placeholder and the `histogramChart` and `kmeans` arguments are ours too.

the transform ids `windowedProject`, `drop`, `dropDuplicates` and `pivot` come from the client's `tabularTransformNames` table. their argument names are not in the corpus, so the names above are ours. `unpivot` is not in that table and is our own id.

any other `transformId` fails the build with `unsupported transform type <id>`. a cycle fails with `pipeline cycle through <id>`.

## expressions

the translator reads `expressionId` and takes operands from the call's `arguments` in object order, flattening lists, because the argument names of the expression catalog are not in the corpus. that holds for the ids below, so `left` and `right` are the first and second operand.

| ids | result |
| --- | --- |
| `equals`, `notEquals`, `lessThan`, `lessThanOrEquals`, `greaterThan`, `greaterThanOrEquals` (and the short forms `eq`, `ne`, `lt`, `lte`, `gt`, `gte`) | comparison |
| `and`, `or`, `ossAnd`, `ossOr`, `not` | boolean logic |
| `isNull`, `isNotNull` | null checks |
| `add`, `subtract`, `multiply`, `divide`, `mod` | arithmetic. more than two operands fold left |
| `concat`, `lower`, `upper`, `trim`, `length`, `contains`, `startsWith` | string basics |
| `abs`, `floor`, `ceil`, `sqrt`, `coalesce` | numeric and null basics |
| `cast` | `cast` to `string`, `integer`, `long`, `short`, `byte`, `double`, `float`, `decimal`, `boolean`, `date` or `timestamp` |
| `alias` | its inner expression, with the alias used as the column name |

the full function catalog is owned by the expression library work. any other id fails with `unsupported expression <id>`.

## window expressions

each call inside `windowedProject` becomes a `{ op: "over" }` expression in `server/query/plan.ts`, rendered as `fn(args) OVER (PARTITION BY ... ORDER BY ... frame)`. a call can carry its own `partitionBy` or `orderBy` argument, which replaces the transform-level one for that column.

| ids | sql | notes |
| --- | --- | --- |
| `rowNumber`, `rank`, `denseRank`, `percentRank`, `ntile`, `lag`, `lead` | `row_number`, `rank`, `dense_rank`, `percent_rank`, `ntile`, `lag`, `lead` | need an order |
| `first`, `last` | `first_value`, `last_value` | |
| `sum`, `avg`, `min`, `max`, `count` | the same | a running frame when ordered, the whole partition otherwise |

## parameters and variables

before planning, the translator replaces every argument value whose union type is `parameter`, `reference` or `variable` with a stored value. the id is read from `parameterId`, `variableId`, `id` or `name` in the body. values come from the snapshot's `parameters` and `variables`, either a list of `{ id, name, value | defaultValue }` or a map from name to value, and `translateGraph`'s `parameters` option overrides them. the stored value is an ordinary argument value, so a parameter can hold a literal, a column or a whole expression, and may point at another parameter. an unknown id fails with `unknown pipeline parameter <id>`. these shapes are ours, the corpus has no captured parameter body.

groups only exist in the builder's display state and have no effect on what is built, so the translator ignores them.

## api

- `isClientGraph(snapshot)` tells the two formats apart.
- `clientOutputsOf(snapshot)` lists `{ datasetRid, writeMode, primaryKey }` without planning.
- `clientInputsOf(snapshot, datasetRid)` lists the input datasets that feed one output. the executor uses it for branch resolution, watermarks and `pipelineInputDatasetsOf`.
- `translateGraph(snapshot, { outputs?, columnsOf?, rowsOf?, parameters? })` returns `{ datasetRid, writeMode, primaryKey, plan, inputs }` per output. `columnsOf` resolves a plan's column names for joins and `keepRemainingColumns`. it defaults to a zero row `execute()`, and the executor passes one bound to the build's branch options. `rowsOf` runs a plan for pivot values and is bound the same way.

## not covered

- the media and external transforms, plus persistent `computeExpressionIfAbsent` stores, non-string `useLlm` outputs and `with_errors` output mode.
- column type conditions in `projectOnCondition` and `aggregateOnCondition`.
- the join argument names `joinKey`, `rightSidePrefix` and the keep lists are read from the client's form code. the semantics of an empty keep list are a guess.
