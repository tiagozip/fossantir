# evals suite runner

`server/services/foundry-evals.ts` stores evaluation suites and now executes them. The client calls `PUT /foundry-evals/api/evals/execute/v3/<suiteRid>/run`, then reads `history`, `summary` and `testCases`. Those routes are unchanged. The runner adds scoring behind them.

## when a run is real

A run is real when the execution target (the `executionTarget` in the request body, else the suite's first `executionTargets` entry) is one of the types below and at least one evaluator is configured. Evaluators come from `target.evaluators`, else from `evaluationSuite.evaluators`. Any other suite still gets the old behaviour: every case passes unless it sets `shouldFail`, and the run finishes before `run` returns.

Real runs are asynchronous. `run` returns `status: "RUNNING"` and the runner fills the record case by case, so `summary` and `testCases` show partial results while it works.

## targets

- `function`: `{ type: "function", function: { ridAndVersion: { functionRid, functionVersion }, inputParameterMapping?, outputPath? } }`. Calls the function-executor service's `executeUntyped` route. `outputPath` is a dotted path into the return value. The function rid `smoke` echoes its parameters.
- `prompt`: `{ type: "prompt", prompt: { model, template, system? } }`. `model` is the catalog apiName from `lib/llm-providers`. `{{name}}` in the template is filled from the case parameters.
- `model`: `{ type: "model", model: { artifact | training } }`. `artifact` is a `TrainedModel` from `lib/model-training`. `training` is `{ task, columns, rows, options }` and is trained once per run. The case parameters are the feature row passed to `predict`.

Case parameters are `providedParameterValues`. The `expected` parameter is the reference value and is not passed to the target.

- `agent`: `{ type: "agent", agent: { agentRid, template? } }`. Runs the stored Agent Studio agent once through the same tool loop as its sessions (`runAgentOnce` in `aip-agents.ts`), so the profile tools run. `template` defaults to `{{prompt}}`. `outputPath` picks into the answer.
- `logic`: same shape as `function`, under a `logic` key. Logic functions run through `function-executor`, which executes registered AIP Logic functions.

## evaluators

Each is `{ id, name?, type, threshold?, ...config }`. The config can also be nested under the type key. Every evaluator yields a score from 0 to 1 and passes when the score reaches `threshold` (default 1).

- `exactMatch`: trimmed text equality with `expected` or `value`, `caseSensitive: false` to fold case.
- `contains`: the actual output contains `expected` or `value`.
- `regex`: `pattern` and `flags`, tested against the actual output.
- `numericTolerance`: `tolerance` (absolute) and `relativeTolerance`.
- `jsonSchema`: `schema`, supporting type, properties, required, items, enum, string and number bounds, pattern and `additionalProperties: false`.
- `llmJudge`: `model` is a catalog apiName, `prompt` is a template over `{{input}}`, `{{expected}}` and `{{actual}}`. The reply is parsed for `SCORE: <n>`, else the first number. Values from 1 to 10 are divided by 10.

A case score is the mean of its evaluator scores. A case passes when every evaluator passes. A target error makes the case `ERRORED` with score 0.

## routes added

All take the suite rid in the path and a JSON body.

- `.../status` with `executionId` returns status, pass rate, mean score and progress.
- `.../cancel` with `executionId` stops after the current case.
- `.../rerun` with `executionId` replays the stored request and records `rerunOf`.
- `.../compare` with `baseExecutionId` and `headExecutionId` (or `executionIds`) returns per-case score deltas, a change label, and pass rate and mean score deltas.

Each entry in `testCaseExecutionResults` also carries `expected`, `actual`, `score`, `metricScores`, `latencyMs` and `error`. The summary carries `status`, `passRate`, `meanScore`, `meanLatencyMs` and `evaluatorScores`.

Runs still marked running when the server starts are marked failed.

## not covered

The client does not call status, cancel, rerun or compare, and its evaluator editor is not wired to these evaluator types. Pipeline targets still use the stub runner.
