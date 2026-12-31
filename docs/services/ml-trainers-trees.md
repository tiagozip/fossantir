# ml trainers: trees, boosting, logistic, k-means

`server/lib/model-training.ts` trains models in pure typescript on flat typed arrays. besides the original linear and naive bayes learners it now has five more, all seeded and deterministic. the same seed and data give byte-identical json.

## learners

pick one with `TrainingOptions.algorithm`. when it is omitted the old defaults apply: linear for regression and forecast, naive-bayes for classification.

- `tree`: CART with histogram splits (128 quantile bins per feature), gini for classification and squared error for regression. defaults `maxDepth` 8, `minLeaf` 2.
- `forest`: bootstrap-aggregated trees, `trees` 50, `maxDepth` 12, `minLeaf` 1, sqrt(features) per split for classification and a third of the features for regression.
- `gbt`: gradient boosted trees, `trees` 100, `learningRate` 0.1, `maxDepth` 3, 80 percent row subsampling per round. regression uses squared error. classification uses logistic loss with newton leaf values and supports exactly two classes.
- `logistic`: multinomial softmax regression on standardized features, full-batch gradient descent, `iterations` 300, `learningRate` 0.5, l2 1e-4.
- `kmeans`: k-means++ with three restarts, `k` 3, `iterations` 100, standardized features. the task is `clustering`, needs no target, and `predict` returns the cluster index.

trees also train for the `forecast` task, using the time column (or the row position) as the only feature. they do not extrapolate beyond the training range.

## model shapes

each model is a member of the `TrainedModel` union and round-trips through `JSON.stringify`. trees are stored as parallel arrays (`feature`, `threshold`, `left`, `right`, `value`) with `outputs` values per node: one for regression, one probability per class for classification. a node goes left when `x[feature] <= threshold`. every new model carries `features`, `rows`, `metrics` and `importances` (normalized to sum to 1, zero for k-means).

## metrics

computed on the held-out fifth of the rows, or on all rows when there are fewer than ten.

- regression and forecast: `rmse`, `mae`, `r2`.
- classification: `accuracy`, `f1` (macro), `auc` (binary uses the second label, multiclass is one-vs-rest macro), `classes`.
- all of them also report `trainRows` and `testRows`. k-means reports `inertia`, `clusters`, `iterations`.

## trainer types

`taskOfTrainerType` still maps `TABULAR_REGRESSION`, `TABULAR_CLASSIFICATION` and `TIME_SERIES`. the bundles only use those three, so the extra names are an assumption: `DECISION_TREE_*`, `RANDOM_FOREST_*`, `GRADIENT_BOOSTING_*`, `XGBOOST_*` with a `_REGRESSION` or `_CLASSIFICATION` suffix, `LOGISTIC_REGRESSION`, `TABULAR_CLUSTERING`, `KMEANS` and `K_MEANS`. `algorithmOfTrainerType` returns the learner for those names.

## not wired yet

`server/lib/model-studio-runner.ts` does not pass `algorithm` yet. calling `trainModel` with it works today, and the runner can use `algorithmOfTrainerType` plus the `customConfig` hyperparameters once someone edits it.
