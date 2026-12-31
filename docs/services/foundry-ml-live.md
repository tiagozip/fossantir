# ML live inference

`foundryMlLiveApi` maps to `/foundry-ml-live/api`. The Conjure client in the bundles calls `InferenceService`, `InferenceLedgerService`, and `LiveDeploymentService`; no captured responses are available. The deployment routes and model-serving API share the persistent live deployment store described in [ml-live-serving.md](ml-live-serving.md).

`POST /inference/transform/{liveRid}` accepts the bundle's `{requestData, requestParams}` envelope and returns `{responseData}`. The v2, function, udf, debug and ontology-transform routes use the same local trained-model row predictor. They accept a row, an array of rows or `{rows: [...]}` (also wrapped in `input`); responses include predictions and rows. The debug result adds an approximate single-request timing tree, not a model-runtime flame graph. The Arrow variant accepts and returns Arrow IPC streams with a `prediction` column. A model version must be bound, and stopped deployments reject inference.

Health and readiness reflect the deployment's current status. Telemetry metadata exposes a locally allocated telemetry container and session plus deployment counters; successful inference writes request counts to the shared telemetry service. Inference calls write their inputs and predictions to the optional [inference ledger](inference-ledger.md).

## deployment management

The 30 `LiveDeploymentService` operations under `/deployment` create, upgrade, disable, start, refresh, query, and delete persisted deployments. Direct and legacy creation retain runtime configuration, metadata, parent, model, version, ontology, branch, generation, and event history. Status translates the serving lifecycle to the client's `ACTIVE`, `STARTING`, and `DISABLED` states. Model and ontology indexes are derived from the same deployment store, and event pages use numeric page tokens.

Direct-deployment functions are registered in the function registry with a locator for their live deployment. Updating a branch function creates a new function version, and function-executor calls run inference against the associated deployment. A deployment bound to a trained model therefore returns real predictions through both the inference and published-function paths.

Except for the v1 envelope and Arrow media type, request and response shapes are local conventions. In particular, ontology object conversion, the exact function and UDF envelopes, profiling semantics, remote runtimes and client-specific health/telemetry shapes need captured contracts. The status endpoints report local deployment state, not remote health probes. Session metric samples follow the telemetry service's in-memory retention policy.
