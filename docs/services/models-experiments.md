# models experiments

`server/services/models-experiments.ts` owns `/models/api/experiments`, the ExperimentService of the models backend. It is longer than the `/models/api` prefix of `models.ts`, so the router sends these paths here first.

State is kept in a persistent map of experiments, each with parameters, named series, tags, summary metrics, tables, plots and an llm context.

## endpoints

- `POST /experiments` creates an experiment from `modelRid`, `name` and `tags`.
- `POST /experiments/session` creates a hidden experiment that `list` skips.
- `POST /experiments/experiment-set` creates several at once and returns `experimentRids`.
- `GET /experiments?experimentRids=` and `GET /experiments/{rid}` return the experiment view.
- `POST /experiments/list` pages with `pageToken` and `pageSize` and filters on `modelRid`.
- `POST` and `DELETE /experiments/{rid}/tag` add or remove `tags`.
- `GET /experiments/model-tags/{modelRid}` returns the union of tags.
- `POST /experiments/{rid}/log/parameters`, `log/series/batch`, `log/register-summary-metrics`, `log/plot`, `log/image` and `log/artifacts/table` append logged data and answer 204. `log/image` stores base64-encoded request bytes with the point's caption, timestamp, and step. `log/artifacts/table` stores uploaded bytes or structured rows when the upload contains JSON rows.
- `POST /experiments/series/read/v2` returns `{experiments: {rid: {series: {name: {paginatedSeries}}}}}` using `pageSize` and `offset` from the first selector.
- `POST /experiments/search/v1` and `search/v1|v2/get-parameters|get-series` search visible experiments by `experimentRids`, `modelRid`, `branch`, name `query` and required `tags`. The v1 experiment results accept `pageSize` and `pageToken`; parameter and series endpoints return distinct sorted names from matching experiments.
- `PUT` and `GET /experiments/llm/{rid}/context` store and read a context.
- `GET /experiments/llm/{rid}/can-explain` answers `{canExplain}`, true when the experiment has at least one numeric series point.
- `PUT /experiments/llm/{rid}/explain` takes `{locale}` and answers `{explanation}` as markdown, which the "Summarize with AI" panel renders. The server builds a fact sheet from the parameters and, for each series, its point count, first and last value and the step of its minimum and maximum, then asks the first model in the AI models catalog to summarize it in that locale. When no model is configured or the call fails, it returns the fact sheet itself with a note saying so. Model Studio training runs, which live in `server/lib/model-studio-runner.ts` rather than this map, are explained the same way, with one series per validation metric across the search settings.
- graphql `modelExperiment(experimentRid)` resolves `canExplainExperiment`, which the client checks before calling explain. tested in `server/test/models-experiments-explain.test.ts`.

- `POST /experiments/artifacts/table/read` takes `{experimentRid, artifactName, format}` and answers `application/octet-stream`. `JSON` (what the model app sends) is a JSON array of row objects, `CSV` has a header row, and `PARQUET` is written with duckdb. an unknown table is a 404 `Experiment:ArtifactNotFound`.
- `POST /experiments/series/read/parquet` takes `experiments` (or `experimentRids`) and an optional `series` list or map, and answers a parquet file with one row per point: `experimentRid`, `series`, `step`, `timestamp`, `value` and `text` for image values. no bundle calls it, so the column names are our choice.

## training runs are experiments

every Model Studio training run (`server/lib/model-studio-runner.ts`) is also an experiment, under the same `ri.models.main.experiment.*` rid. nothing is copied: `fromRun` builds the experiment view from the stored run on each read, so a run that is still going shows up as in progress and fills in when it finishes.

- parameters are the best setting's hyperparameters plus `trainer`, `runner`, `rows`, `folds`, `seed`, `validationFraction` and `settings`.
- each validation metric becomes a series whose step is the setting index, `score` is the search score per setting, and `fold <metric>` is the best setting's cross validation metric per fold.
- the tables are `settings` (one row per setting with rank, score, params and metrics) and `folds` when cross validation ran.
- the run carries `modelRid` (from the worker config output), `branch` and a `name` (`<config name> run <n>`), set by `server/services/models.ts` when it starts the run.

training experiments are read only. logging calls against them answer 400 `Experiment:ReadOnlyTrainingExperiment`.

## graphql

`server/services/graphql-gateway.ts` resolves `modelExperiment(experimentRid)`, `modelExperiments(filter: {model: {modelRid, branchName}})` and `searchModelExperiments(modelRid, searchClause)` from the same data. the model app only knows four statuses, `ModelExperimentStatus_InProgress`, `_Committed`, `_ReadyForCompaction` and `_Compacting`, and it drops anything that is not one of the last three from the experiment list, so finished, failed and cancelled runs are all `Committed`. `source` is `ModelExperimentSource_Container` for training runs and `_Authoring` for experiments logged through REST, both with `branch`.
## model studio runs

Every finished Model Studio run logs an experiment through `recordExperiment` in `server/services/models-experiments.ts`, so it shows up in `POST /experiments/list` for its model and in `series/read/v2`.

- builtin learners reuse the runner experiment rid. Each metric is a series with one point per search setting, the step is the setting index, the parameters are the best setting plus the setting count, and a `settings` table holds every setting with its rank, score, params and validation metrics.
- python trainers get a new experiment rid, stored as the studio run's `experimentRid`. The python runner collects `log_epoch(step, **metrics)` calls from `mlcommon.py` into `manifest.history`. pytorch logs the mean training loss per epoch, the transformers image trainer logs it per epoch and the language model fine tune logs it per optimizer step. Each history metric becomes a series, and each final metric without history becomes a single point at the last step. sklearn, xgboost and lightgbm have no epochs, so they only log final metrics. The parameters are the estimator and its params, and the tables are `metrics` and, when there is history, `history`.

`ModelVersion.experiment` in the studio GraphQL falls back to this logged experiment when the runner has none, which is the python case.

## inferred shapes

`readSeriesV2` selectors come from the client: `{type: "series"}`, `{type: "paginatedSeries", paginatedSeries: {pageSize, offset}}`, `{type: "last" | "min" | "max"}`. the answer per series is keyed by the selector type: `series: {type: "doubleV1", doubleV1: {series: [{step, timestamp, value}]}}`, `paginatedSeries: {series, totalSeriesValues, fullSeriesLength}` and `last: {type: "doubleV1", doubleV1: point}` (or `{type: "none"}`). a selector without a `type` is read as paginated. the logging bodies accept either an object keyed by name or an array of `{name, value}`. the explain request `{locale}` and response `{explanation}` were read from the client. the search, table, plot and image bodies are guesses and tolerate missing fields.

## proof

`server/test/models-experiments.test.ts` covers binary image and table round-trips, staged initialization, summary metrics, plot metadata, context, and a DuckDB read of the generated series Parquet. `server/test/models-experiments-operations.test.ts` exercises the listed experiment operations through the router, including hidden sessions, staged initialization, search filtering and pagination, both versions of the name indexes, and explanation from logged data. The tracer reports PostgreSQL writes and shared service memory reads.

`server/test/models-experiments-training.test.ts` trains a regression run through Model Studio and reads it back through every route above and through the graphql node builders. a 2026-11-26 headless chromium check on port 6305 opened `/workspace/model/info/ri.models.main.model.demo?tab=experiments` after two real house price training runs (8 settings, 4 folds each), and the Metrics tab drew line charts for every series, the parameter table listed the run's parameters and the Tables tab listed the `settings` rows.
