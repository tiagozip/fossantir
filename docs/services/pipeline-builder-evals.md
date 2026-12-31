# pipeline builder evals

`PipelineBuilderEvalsService` is mounted at `/eddie/api/builder/evals` and `/ai-fde/api/builder/evals`.

- `POST /builder/evals/check-evaluable` validates each requested pipeline with `checkBuildable` and checks that each evaluator references an existing transform ID. It returns `{results: [{evaluationId, result}]}` using the client's `success`, `transformErrors`, `evaluatorErrors` and `configErrors` branches.
- `POST /builder/evals/put-evaluation-jobspec` saves `{pipelineRid, evaluationId, jobspec}` on the pipeline in `eddie/pipeline-state` and returns 404 when the pipeline is unknown. The request and response shapes are inferred because the bundle defines the client method without a caller. This route persists jobspecs only and does not run evaluation builds.

`server/test/pipeline-builder-evals.test.ts` covers valid and invalid graphs, invalid evaluator references and persisted jobspecs.
