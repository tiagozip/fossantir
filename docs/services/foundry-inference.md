# Foundry inference

`inferenceApi` maps to `/foundry-inference/api`. the client is the Sensitive Data Scanner app (`/workspace/foundry-inference-app`). the module is `server/services/foundry-inference.ts` and its state lives in the kv table under the `foundry-inference` namespace.

`server/test/inference-action-operations.test.ts` verifies scoped action creation, update, RID filtering, scoped listing and global listing against the shared registry. Updated actions await the PostgreSQL write before responding. `server/test/foundry-inference.test.ts` also verifies match-condition RID and global reads from persisted registry state, plus scoped deletion isolation and policy-reference blocking. Registry creates and deletes await their PostgreSQL writes before responding. `server/test/inference-dispatch-operations.test.ts` verifies dataset scan counting over existing dataset and folder resources, unknown resources, and bounded counts.

## endpoints

all paths come from the bridge classes in the app's main bundle.

- `/match-condition/*` and `/inference-action/*`: put, get, getForScope, getAll, update, delete by rids and delete for scope. conditions and actions are type-tagged unions. the request form carries `matchConditionName` or `inferenceActionName` plus `description`, and the stored form carries `metadata` with `inferenceResourceName`, creator and edit timestamps. a condition or action referenced by an auto inference config is reported as `resourceUsedInAutoInferencePolicy` under `undeletable*` and is not deleted.
- `/inference-event-listener/*`: auto inference configs (`autoInferenceConfig` GET, POST, PUT, DELETE), `autoInferenceConfigsByScope`, `deleteAutoInferenceConfigsForScope`, `triggerQuery` (starts a scan for a config), `isEventListenerEnabled` (true only when an active config exists) and `getApplicableAutoInferenceConfigsForResource` (active configs whose resource matcher includes the requested resource). POST returns the new config rid as a bare string, which the client passes straight to `triggerQuery`.
- `/dispatch-v2/countNumDatasetsToScan` and `/dispatch-v2/runInferrerV8`: count datasets under a resource filter and start a one-time scan. `runInferrerV8` returns `{triggerQueryRid}`.
- `/inference-run-service/*`: `getTriggerQueries` (paged by scope, `pageToken` is an offset), `getTriggerQueryProgresses`, `getScanQueueStatistics`, `canCancelInferenceScans`, `cancelInferenceScans`, `getDatasetScanRecords`, `getScanHistory`, `reScanResource`, `runPostScanAction` (runs `applyMarkingsAction` actions against matched datasets and records post-scan action progress; reversal is rejected with 400), `getPostScanActionProgress`, `getPostScanActionProgressesByScanQueueId`, and `registerOutputProcessingStart` (attaches an output RID to a post-scan action record).
- `/lms/requestProposal`: asks a configured language model through `answerText()` to generate a `{proposedRegex, matchingExamples}` proposal for `proposeMatchCondition`, validates the returned regex and matching examples, and returns `proposalFailure` when no model is configured or the response cannot be parsed.

## scanning

a scan walks the compass tree under the `compassMatcher` and `compassLocationMatcher` rids, honouring `EXCLUDE` matchers, and keeps datasets. each dataset gets a scan record that goes `QUEUED`, `RUNNING`, then `SUCCEEDED_WITH_MATCHES`, `SUCCEEDED_WITHOUT_MATCHES`, `FAILED` or `CANCELLED`. the trigger query reports `COLLECTING_DATASETS` until records exist, then `ALL_DATASETS_COLLECTED`, and gets a `completionTimestampMillis` when the last record settles.

`regexMatchCondition` and `overlapMatchCondition` are evaluated. a regex column matches when its name matches `columnNameRegex` and, when `piiRegex` is set and not `.*`, at least `piiContentThresholdPercentage` of the first 1000 non-empty values match `piiRegex`. an overlap condition loads the first 1000 non-empty values from `piiDatasetRid` and `piiColumnName`, then matches any scanned column whose overlap percentage meets `piiContentThresholdPercentage`, optionally lowercasing both sides when `isCaseSensitive` is false. `llmMatchCondition` runs through `answerText()`. a `palantirModel.apiName` resolves with `findModel`, and a `registeredModel.rid` resolves with `findModelByRid` in `server/lib/llm-providers.ts`, which matches the catalog rid `ri.language-model-service..language-model.<apiName>` and falls back to the last rid segment as an api name. a condition whose model is not in the provider catalog matches nothing.

when a scan finishes, the configured inference actions run once over the datasets that reached `SUCCEEDED_WITH_MATCHES`. each action produces a post scan action record kept on the trigger query (`id`, `inferenceActionRid`, `type` `INFERENCE_ACTION`, processed and failed dataset rids, `status` `COMPLETE`). `applyMarkingsAction` also has a real side effect: its `markingIds` are added to each matched dataset's `markings` in the shared store, so compass surfaces them. `createIssuesAction`, `obfuscateMatchesAction` and `deleteMatchingRowsAction` record a completed action but have no local side effect yet, because issues, cipher and dataset row rewrites live in other services.

scans interrupted by a restart are rerun on boot.

## graphql scan detail

the scan detail page (`/scan/<triggerQueryRid>`) and its records table are backed by the `inferenceScan` resolver in `server/services/graphql-gateway.ts`, which reads `inferenceScanData(triggerQueryRid)` exported from this module. it returns an `InferenceScan_OneTime` with `filter` (included and excluded `ResourceMetadata`, `scanStrategy`, `scannedResourceTypes`), `matchConditions`, `inferenceActions`, `summary` (`InferenceScanSummary` counts derived from record statuses), `rowSelectionStrategy`, `postScanActionRecords`, and a `status` union (`InferenceOneTimeScanStatus_Running`/`Cancelling`/`Cancelled`/`Complete` chosen from the decomposition status, completion timestamp and cancelling user). the child `records(recordStatusTypeFilter, pageSize, pageToken)` field maps record statuses onto the `InferenceScanRecordResultTypeCategory` filter (`SUCCEEDED_WITH_MATCHES`, `SUCCEEDED_WITHOUT_MATCHES`, `FAILED`, `CANCELLED`, `QUEUED`, `RUNNING`, `SKIPPED`) and returns an `InferenceScanRecordsPage`. each record carries `incrementalScanStatus` as `InferenceIncrementalScanStatus_ScannedFullResource`; `visitTypeUnion` crashes on a null status, so every union field the page reads must carry a `__typename`.

## client rules found

- `scanParameters.scannedResourceTypes` and `includedResourceTypes` use the `TRANSACTION_COMMIT_*` enum. `TRANSACTION_COMMIT_ANY` is "any dataset". the string `DATASET` logs "Encountered unexpected event value" in the console.
- trigger query records need `triggeringTimestampMillis`, or the one-time list throws `Invalid time value`.
- the create page reads `markingCategories` from `GetMarkingsQuery`, which is in `server/data/module-queries.json`.
- the space access check reads `canGetInferenceRunInfo` from the namespace permissions in the graphql gateway.

## verified

`server/test/foundry-inference.test.ts` covers the registries, config lifecycle, delete protection, the graphql scan view, overlap matching, an llm condition on a registered model rid against the fake provider, and a full one-time scan. the one-time list, recurring list, create page and scan detail page (`/scan/<triggerQueryRid>`) render in headless chromium without console errors.

Rescans and post scan actions need read access to the scan scope, the same as starting a scan. Markings are still applied only to datasets the caller can write. Registering an output needs write access to the scope unless the caller created the post scan action.
## config access

a lookup by `configRid` carries no resource rid, so the router cannot check it. reading an auto inference config needs read access on its `configScope.scopingEntityRid`. updating, deleting or triggering it needs write access. `server/test/admin-config-access.test.ts` covers the refusals.

A recurring scan config is returned by `autoInferenceConfig`, `autoInferenceConfigsByScope` and `getApplicableAutoInferenceConfigsForResource` only to its creator, to readers of a scope that is a stored resource, and to admins. `triggerQuery` on a config whose scope is not a stored resource needs its creator or an admin.

A scan config or registry entry scoped to an organization can only be created, moved or run by a member of that organization, or by an instance admin who belongs to no organization. Match conditions and inference actions follow the same read rule as scan configs: their creator, readers of a scope that is a stored resource, and admins. `server/test/inference-config-access.test.ts` and `server/test/inference-registry-access.test.ts` cover both.
