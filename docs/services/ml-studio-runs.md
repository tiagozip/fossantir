# model studio experiment runs

`server/lib/model-studio-runner.ts` runs model studio training as experiments. `runTraining`, `inputDatasetOf`, `outputModelRidOf` and `ROW_LIMIT` keep their signatures, so `server/services/models.ts` is unchanged. `runTraining` now starts an experiment, waits for it and returns the best model.

## run lifecycle

`startExperiment(trainerType, workerConfig)` returns a run in `QUEUED`. It moves to `RUNNING`, then `SUCCEEDED`, `FAILED` or `CANCELLED`. Each run carries `queuedAt`, `startedAt`, `finishedAt`, a `progress` fraction from 0 to 1, and an `error` string on failure. `cancelExperiment(rid)` is cooperative and takes effect between training units. `getExperiment`, `listExperiments` and `settleExperiment` read runs back.

Runs persist in the kv table under `model-experiments/runs`, capped at 200 finished runs. A run that was queued or running when the server stopped loads as `FAILED`.

## how a run works

1. the training dataset is read through `execute(limit(scan(rid), ROW_LIMIT))` from the query layer.
2. rows are split into train and validation with a seeded shuffle. forecast runs split chronologically instead.
3. each setting of the grid is trained on the train part and scored on the validation part with `predict`. regression and forecast report rmse, mae and r2, classification reports accuracy.
4. with `folds` above 1 each setting is also cross validated. forecast uses expanding windows.
5. settings are ranked by cross validation mean when folds are set, otherwise by validation. lowest rmse or highest accuracy wins.
6. the winning setting is retrained on all rows. its metrics are the validation metrics plus `cv_` prefixed cross validation means, and that model is the run's `best`.

## settings

Read from `workerConfig.customConfig`:

- `grid`: object whose keys are `features` (list of column lists), `maxTrainRows` (numbers), `horizon` (numbers), `algorithm` (`linear`, `naive-bayes`, `tree`, `forest`, `gbt`, `logistic`) or the numeric learner options `trees`, `maxDepth`, `minLeaf`, `learningRate`, `k` and `iterations`. the settings are the cartesian product, at most 64.
- `folds`: 1 to 20, default 1.
- `seed`: default 42.
- `validationFraction`: between 0 and 1, default 0.2.

without an `algorithm` key the learner comes from the trainer type through `algorithmOfTrainerType` in `model-training.ts`, so `RANDOM_FOREST_REGRESSION`, `GRADIENT_BOOSTING_CLASSIFICATION` and the other tree trainers train their own learner. the run seed is passed to every fit.

## failures

A run fails with a message for a missing target, feature or time column, an empty dataset, an unreadable dataset, fewer than two rows, a grid key that is not supported, a grid over 64 settings, a non-local runner and an unsupported trainer type.

## studio wiring

`launchTraining` in `server/services/models.ts` starts the run through `runTraining` with an `onStart` callback. The studio run keeps `experimentRid` and the per-setting `settings`, and canceling the build cancels the experiment between training units. `experimentOfVersion(modelVersionRid)` finds the experiment of a trained version, and `ModelVersion.experiment` in the model studio GraphQL resolver is a `ModelExperiment` with `rid`, `status`, `tags`, `parameters` (best setting plus folds, seed and setting count), `seriesMetadata` (the metric names) and empty `artifacts`. The `__typename` values of the status are guessed, the client only selects `__typename`.

## not covered

The studio handlers keep their own `RUNNING` and `CANCELED` state next to the experiment state. Experiment series and artifacts are not exposed.
