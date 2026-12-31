# logic REST execution

`LogicExecutionService` uses the existing `_logic-execution` block runtime. Both `/ai-fde/api` and `/eddie-logic-executor/api` accept POST `/execute`, `/execute-synchronous` and `/execute-async`.

Requests may contain an inline `function` or `logicRid`, `functionId` and optional `versionId`, together with `arguments`. Stored-function resolution checks resource access and uses strict function/version matching. Runs record the current user, inputs and block telemetry in the existing execution store. Synchronous responses contain `{executionId,executionResult}`. Async requests currently finish execution before returning `{executionId}`; they persist node outputs to postgres. GET `/execute-async/{executionId}/node/{nodeId}/result` reads one output and only permits the submitting user.

`server/test/logic-execution-operations.test.ts` computes string-format output using different arguments, executes an async run and reads its node output. All four operations show postgres activity in the tracer.
