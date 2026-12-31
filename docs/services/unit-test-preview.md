# unit test preview

`server/test/unit-test-preview.test.ts` verifies request, result and cancellation through the loaded router. Assertions cover actual dataset rows, different schemas for different input datasets, and persisted job transitions. Cancelled jobs have no stored result. All three operations trace PostgreSQL work.

`UnitTestPreviewService` uses `/eddie/api/unit-test-preview`, as confirmed by the Pipeline Builder bundle's `fetchClient(..., "eddieApi")` calls. The request takes the bundled `pipelineUnitTest` union with a pipeline snapshot and `nodeToPreview` transform. It creates an owner-scoped job in PostgreSQL and returns `result.success.jobId`.

The first `POST /result` poll claims the job, translates the selected transform with the existing Pipeline Builder translator, executes a bounded tabular preview through the query engine, and persists the result. `POST /cancel` cancels pending jobs and prevents an in-flight result from being published. It does not interrupt an already running query. Cancelling a finished job leaves its stored rows available to subsequent polls.

Local previews support the existing translator's dataset-backed graph operations and test parameters; inline test data, preview postprocessors, and distributed execution are not implemented.
