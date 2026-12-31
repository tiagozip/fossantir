# Hub computation

`server/services/codex-hub.ts` handles HubComputationService on `/codex-hub/api` and `/opus-server/api/proxy/codex-hub`. Both prefixes share the same evaluator.

- GET `/v1/computation` reads `codex-hub/linked-object-limit` from PostgreSQL KV; POST `/batch-limit` reads `codex-hub/batch-limit` and bounds capacity by the request graph width.
- POST `/batch/blob` evaluates every input using the existing Codex summarizer and Quiver runner. POST `/batch/nested/blob` and `/batch/parameterized/blob` evaluate keyed graphs and return `{type:"finalResult",finalResult:{computedResults:{key:{type:"result",result:...}}}}`. Unsupported nodes yield per-key errors. Parameter substitutions accept the client's `parameterSubstitutions` union and replace parameter leaves.
- POST `/deferrable-blob` and `/deferrable-blob-v2` compute the graph and return `{type:"result",result:...}` (the client's `result`/`backoff` union). POST `/output` evaluates a graph to a summary or a point series. POST `/resolve/series` looks up the registered time series in the time-series-catalog KV store and evaluates its node.
- POST `/stream` and `/formatted-stream` evaluate a point-series node and emit Arrow IPC stream bytes with `application/octet-stream`. Both return an error for summary-only nodes; `limit` truncates the computed points.

Bundle `86906014…` shows `finalResult` and `result` union discriminants and parameterized batch request wrappers; the Conjure method paths are in `74d2edf0…` and the Codex bundles. There are no captured response bodies; the output and series envelopes are inferred. The current evaluator does not yet compute all Codex node kinds (notably ontology property-time-series and interval-statistics). The Arrow stream columns are `timestamp` (milliseconds) and `value`.

`server/test/hub-computation-operations.test.ts` checks numerical results, keyed substitutions, Arrow IPC bytes, stored capacity/configuration and persisted series. Tracer output shows PostgreSQL activity for every tested route.
