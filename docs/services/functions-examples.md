# functions examples

`server/services/functions-examples.ts` handles `FunctionsExampleService` under `/ai-fde/api/examples` and `/eddie/api/examples`.

- `GET /examples/all` compiles representative calls from the Pipeline Builder expression catalog in `server/lib/pbx-expressions.ts`, evaluates them with DuckDB, caches the catalog in PostgreSQL `kv`, and returns `examples`.
- `POST /examples/get` filters that catalog by structural equality against `identifiers` and wraps matches as `{ type: "success", success }`.
- `POST /examples/run` compiles `identifier` and `arguments` into SQL through `compileExpression`, executes the scalar expression in DuckDB, and returns `{ type: "success", success: { value, outputType } }` or a structured error union.

Bundle `dd5d5b17…` binds `getExamplesForFunctions` to `eddieApi` with `{ identifiers, pipelineRid }`, visits `success` and `error` results, and renders `category`, `ansiMode`, `arguments.arguments`, and `data.noData.output`. No response capture exists for `/examples/all` or `/examples/run`, so their top-level envelopes are inferred.

`server/test/functions-examples.test.ts` checks catalog evaluation, filtered retrieval on `/eddie/api/examples/get` and `/ai-fde/api/examples/get`, and live execution across distinct inputs. Remaining depth: table, row, aggregate, and generator example fixtures are not populated yet.
