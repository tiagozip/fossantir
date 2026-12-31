# Logic execution telemetry

`LogicExecutionTelemetryService` uses `/eddie-logic-executor/api/telemetry` and the existing persisted `_logic-execution-store`, also written by the Logic runtime.

- `POST /get-executions-page-for-function-and-current-user/{logicRid}/{functionId}` filters recorded executions by logic, function and authenticated user, then applies timestamp direction, start point and page size.
- `POST /get-execution-metadata-batch` and `/get-execution-details-batch` select requested execution IDs; unknown IDs are omitted.
- `POST /get-debug-messages-page/{executionId}` slices recorded messages using page size and numeric offset page tokens. Unknown executions return no messages.

Bundle call sites confirm `executionIds`, `executions`, `executionMetadata`, `executionDetails`, and `messages`. Debug message cursor tokens are locally interpreted as numeric offsets.

`server/test/logic-telemetry.test.ts` records two users' executions, verifies user filtering, metadata and arguments, missing IDs and message pagination. All four operations have successful compute traces.

The current-user page filters both the logic/function pair and the caller identity, including percent-encoded path components. The contract test checks ascending and descending order, timestamp and execution-ID continuation, and an unrelated function; the tracer records computed paging results.
