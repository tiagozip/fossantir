# ObjectiveService detail operations

ObjectiveService uses `/foundry-ml/api/objectives/v1/objective/{objectiveRid}`. The detail handler is `server/services/foundryml-objective-details.ts`, called by the existing foundryml service.

## Persistence and behavior

The existing objective engine now restores and saves objectives, evaluation configurations, checks and submissions through the Postgres KV helper (`foundryml/objective-engine`). Detail state is stored per objective in `foundryml-objective-details`. No new table is needed. Detail writes take a transaction-scoped advisory lock per objective, so concurrent preference and tab updates do not overwrite each other.

Covered operations include check updates and requirement configuration; description and summary; experimental, linked and input datasets; linked objects; validation sets; metadata preferences and schemas; metric tab creation, replacement, rename and deletion; typespec versions; model runner import/list/enabled; metadata export dataset creation, lookup and unlinking; submission creation/list/detail, metadata, processors, runtime configurations, reviews, check action history and batch history, dependency configurations, dated Python detection, rerun and hard deletion.

Dependency profile reruns resolve the submission's stored conda dependency list locally, persist a successful solve status, and return the computed package names and versions. `server/test/foundryml-objective-details.test.ts` verifies the write and subsequent read.

Input dataset registration validates datasets and branches in the shared catalog. Input rerun scans the referenced branch through the existing query engine, recording row count and columns. Submission rerun uses the existing objective evaluation engine and model predictors, persists its metrics and status, and reports evaluation errors rather than fabricating success. Catalog-backed submission creation verifies the committed transaction. Submission lists retain their existing paging and date/name filters, support exact name matching, and include stored detail state.

Export creation reuses the service's catalog dataset creation helper, writes actual submission metadata as a snapshot file and flushes the shared store outside the detail transaction. Deleting the export configuration unlinks the dataset; it does not delete the catalog resource. Export refresh on later submission changes is not implemented. Model runner import registers supplied image digests, deduplicated by digest; it does not pull or launch containers.

## Contract evidence

`19f27d59...js` contains the ObjectiveService bridge contracts. `fb58a366...js` contains callers: input registration uses `{inputDataset, inferenceFolder, autoMetricPreference}`, metric tab creation and rename send strings, dataset submission sends `{datasetRid, transactionRid, name, metadata, owners, submissionDependencyConfigurations, submissionRuntimeConfigurations}` and expects `{rid}`. Preferences use the `customMetadataPreference` / `defaultMetadataPreference` tagged unions. Python dependency configurations use `environmentConfiguration.python.condaProfiles`; profile solve lookup returns the recorded `condaSolveStatus`. Reviews use `ACCEPT`, `NEUTRAL`, `REJECT`. Both check update variants preserve descriptive fields and tagged request content, while numeric local checks still feed the existing evaluation engine.

No objective-detail API response capture exists locally. Some shapes remain local choices: typespec PUT returns `{tag}`, runner import accepts an array or `{runners}` with `imageDigest`, and the default dependencies endpoint derives profile dependencies from submission configurations. This is not browser verification of every detail screen.

## Dependency profile rerun

`POST .../submissions/{submissionRid}/dependencyConfigurations/v1/{profileType}/rerun` resolves the stored conda dependency list of the named profile locally (exact versions, otherwise `latest`), persists the resulting `condaSolveStatus` on the submission and returns it. It is not a real conda solve: no solver or package index ships locally. An unknown profile returns a `CondaProfile` not-found error. `server/test/foundryml-objective-operations.test.ts` and `foundryml-objective-details.test.ts` call the full client path and read the status back.

## Verification

`server/test/foundryml-objective-details.test.ts` covers the broad detail contract, state isolation, invalid resources, dataset scans, scoring, exports, runners, check history and deletion. `server/test/foundryml-objective-operations.test.ts` names the client paths directly and meaningfully asserts all 35 requested operations that can succeed locally. It also covers the v4 detail and checks-v2 routing variants, which now return the same persisted enriched submission and check history as v3 and v1.

The traced test run uses `scripts/operations/trace-preload.ts`; all 58 successful assigned operations show Postgres state or shared objective-engine memory activity. The ObjectiveService regression coverage names the complete Conjure paths for checks, configuration, description, dataset links and inputs, metadata preferences, metric tabs, default profile dependencies and model runners. Its assertions write identifiable values and read them back; the input rerun also executes a real catalog scan. A focused traced run verifies all 30 of those operations with PostgreSQL state, objective/store memory, or query-engine activity.
The traced operation test uses `scripts/operations/trace-preload.ts`; all 35 successful requested operations show Postgres state or shared objective-engine memory activity. Metadata export additionally asserts that it committed a real catalog transaction.

The client contract in `fb58a366...js` fixes these shapes, and `server/test/objective-client-contract.test.ts` covers them:

- Both submission routes return `{rid}`.
- `configuration/v2` receives the whole loaded configuration. Advanced settings such as `enableAutoInference` are stored even when no evaluation dataset is configured.
- `submissions/search/v3` receives `{filter, evaluationDataset}`. The filter is a tree of `andFilter`, `orFilter`, `metadataFilter`, `metricFilter`, `reviewFilter`, `archivedFilter`, `creatorFilter` and `ownerFilter`. An unknown filter type is a 400.
- Checks are created and updated with `evaluationBasedObjectiveCheckRequest` or `manualApprovalObjectiveCheckRequest`. Only the users and groups in `approvalRequirement` can approve or reject, and anyone with write access can comment.

`getSubmissionMetadataExportDataset` answers `{ metadataExportDataset: { datasetRid, branchName } }`, or `{}` when none is set. An objective without saved runtime, dependency or metadata preferences answers the client's own defaults.
