# monitor executor

`server/services/object-sentinel.ts` handles `MonitorExecutor` under `/object-sentinel/api/executor/v0/monitors/*`, including `executionEffectSummary`, `validateRun`, `validateRunRetry` and `retryEvents`. No captured response bodies exist.

Client contracts extracted from the bundles show `getExecutionEffectSummary({monitorEventId, monitorRid, branchRid})` reading `{summary:{effectSummaries:{[effectId]:{SUCCEEDED?:{count},FAILED?:{count},SKIPPED?:{count}}}}}`, `validateBatchExecution({requestToValidate:{monitorRid, batchSize, objectSetSource, branchRid, ...}})` reading `{errors, warnings, validatedValue}`, `validateRetryEvents({requestToValidate:{...}})` returning the same validation shape, and `retryEvents` accepting `{monitorRid, eventIds}` or `{validatedValue}`.

`executionEffectSummary` counts individual per-object or per-record effect executions rather than only top-level effect runs, and enforces branch matching. `validateRun` requires a positive integer batch size, an existing monitor and, when given, a resolvable `objectSetRid`. `validateRunRetry` checks branch-scoped source event existence. `retryEvents` rejects disabled monitors and mixed stream/object scopes, replays effects against the source events' affected objects or stream records, records `retryOf` event lineage and persists the resulting event to PostgreSQL KV.

A traced verification of `server/test/monitor-executor.test.ts` confirms all four operations succeed with real work: validation and effect summary calls access shared monitor/event memory and compute different outcomes, while retries write PostgreSQL. Regression assertions also reject effect-summary requests for the wrong branch and ensure retries create a distinct event ID.

Retry validation accepts `eventIds` and `monitorEventIds`; either spelling remains usable when the resulting `validatedValue` is passed to retry. `server/test/monitor-executor.test.ts` exercises validation failures, per-execution effect summary counts and end-to-end event retry persistence. The test now dispatches requests through the loaded router and parses real request bodies. Rechecked on r15: all four listed executor operations succeed with shared monitor/event memory or PostgreSQL trace evidence; validation and summary calls also record compute.

r16: `scripts/operations/extract.ts` now binds `MonitorExecutor` to `objectSentinelApi`, because the client builds it through a `fetchClient` call the extractor could not follow. With that binding the probe resolves every listed operation to the right base, and a traced run of the test marks each one live and verified.

r17: a targeted probe gives non-catch-all verdicts on `objectSentinelApi` for all four executor operations, and a traced run of `server/test/monitor-executor.test.ts` marks them live and verified.

batch status is `FAILED` when the batch event has a failed effect, with every object counted in `numFailed`.
