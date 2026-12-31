# Logic execution annotations

`PUT /ai-fde/api/annotations/upsert` accepts the AIP Inspect batch shape `{requests: [{executionId, header, summary, blockAnnotations}]}`. It saves annotations per caller and execution in Postgres KV. Blocks with an equal `stackTrace` are updated in place; omitted fields stay unchanged.

`PUT /ai-fde/api/annotations/list` accepts `executionIds` and returns only matching `executionSummaries`, each with `logicExecutionAnnotation` and `logicBlockAnnotations`. No matching response was captured. The test checks batch creation, partial updates and filtering by execution.
