# modeling objectives engine

`server/lib/objectives.ts` holds the objective lifecycle and `server/services/foundryml.ts` exposes it under `/foundry-ml/api/objectives/v1/objective/{objectiveRid}/...`. state is in memory, like the objectives themselves.

## model

- configuration: `task` (regression or classification), primary `metric`, `evaluationDatasetRid`, `targetColumn`, optional `positiveLabel`. regression metrics are `rmse` and `r2`, classification metrics are `accuracy`, `f1` (macro) and `auc`. `rmse` is the only lower-is-better metric.
- checks: a metric, a comparator (`GTE` or `LTE`, defaulting by metric direction) and a threshold.
- submission: a model version submitted to the objective. status goes `PENDING`, then `EVALUATING`, then `PASSED`, `FAILED` or `ERRORED`. any finished status can go back to `EVALUATING` on a rerun. archiving is a separate flag, blocked while evaluating, and an archived submission cannot change status.

## evaluation

the evaluation dataset is read through the query executor, each row is scored with `predict` from `server/lib/model-training.ts` and the metrics are computed against the target column. a submission passes when every check passes, or when the objective has no checks. rows the model cannot score are skipped and counted in `rowsSkipped`. if no row scores, or the objective has no configuration, the submission becomes `ERRORED` with the message in `error`.

model artifacts come from `registerModelArtifact` first. otherwise the engine calls the models service `predict` route with the submission's `modelRid` and `modelVersionRid`, which covers versions trained by model studio.

## endpoints

- `GET configuration`, `POST configuration/v2`
- `GET` and `POST checks`, `checks/v2`
- `POST submissions` and `submissions/modelVersion` (body `modelRid`, `modelVersionRid`, optional `name`, returns the submission rid, which is the shape the client reads)
- `GET submissions`, `submissions/v3`, `submissions/v4` with `pageStartToken`, `pageSize`, `includeArchived`, `submissionName`, `dateFromInclusive`, `dateToInclusive`
- `POST submissions/search/v3` with `text`, `statuses`, `modelRid`, `passed`, `createdBy`, date bounds, `includeArchived`, `sortBy` (`createdAt`, `name` or a metric), `descending`, `pageSize`, `pageToken`
- `GET submissions/{rid}`, `v3`, `v4`, `checks`, `checks/v2`, `GET submissions/count`
- `POST submissions/{rid}/evaluate` and `PUT submissions/{rid}/rerun` run an evaluation
- `DELETE submissions/{rid}` archives, `DELETE submissions/{rid}/hardDelete` removes
- `GET submissions/leaderboard` with `metric` and `passingOnly`, ordered best first, ties broken by older submission
- `POST /objectives/search/v1` keeps its old response and adds `nextPageToken` only when the body sends `pageSize` or `pageToken`

## inferred

the client only shows the request shape for `createModelVersionSubmission`. the submission view, check shape, configuration shape and leaderboard route are our own design, so a screen that renders them may need field renames.
