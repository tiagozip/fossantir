# foundryml evaluation configuration

`server/services/foundryml-evaluation-config.ts` serves EvaluationConfigurationService at `/foundry-ml/api/evaluations/v1/objective/{objectiveRid}`.

All 19 assigned operations have traced tests in `server/test/foundryml-evaluation-config.test.ts`. Configurations append versions; reads select latest or numbered versions. Evaluators have independent version and evaluator archive flags. Listing evaluators filters by objective RID, paginates with `pageToken` and `pageSize`, and shows the latest version after upgrades; the test asserts the stored entries across multiple objectives and pages. Data configs can be added, read and removed; pipeline configuration and transform profiles persist.

Compatibility resolves `evaluationDataLocator.datasetAndBranch` against the existing dataset schema and checks required `evaluationTypespec.exampleEvaluationTypespec.actualFields` names and types. Missing schemas, missing columns and incompatible types produce reasons instead of unconditional compatibility.

The client supplies `{locators: [...]}` for inference/metrics batch lookups. Each locator includes `submissionRid` and `evaluationDataConfigId`; metrics locators also include `objectiveEvaluatorLocator`. Both API versions return `{pipelines: [{locator, pipeline, ...}]}`. Pipeline records are persisted using the existing Postgres KV helper and stable locator keys. They represent pending generation requests, not completed dataset builds. Transform profile updates propagate to existing records; rerun increments generation for the selected data config. Deletion removes its pipeline records. Unknown data configs are rejected.

No captured evaluation response exists. Existing config/evaluator response fields are retained; pipeline locator and array structure come from `fb58a366...js` call sites. Pending generation still needs a worker that creates inference/metric output datasets; this implementation does not claim pipelines have succeeded.
