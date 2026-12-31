# time series model training

`POST /ai-fde/api/timeseries/compile`, `/evaluate` and `/metrics` back the Quiver forecaster and regression metrics cards (`TimeseriesModelTrainingService`, `server/services/timeseries-model-training.ts`). The bundles route the service through the `codexmlApi` key, which this repo's endpoint table does not carry, so the handler sits under the ai-fde base where the operation probe finds it.

- `compile` takes `{type: "forecast", forecast: {modelSpecification, features: [], targets: [node], sampleWeight?}}` where nodes are codex-compute graphs (`point-set`, `time-range` over a child, and anything `evaluate` in `lib/codex-compute.ts` supports). It fits a `constant` curve (weighted mean) or a `linear` curve (weighted least squares on `t / timeScaling`) and returns `{model, metadata: {num_points}, computationGraph: null}` in the shape the client maps to a custom expression model. Other model types (arima, prophet, sklearn, keras, rupture) return 400.
- `evaluate` takes `{computation: [{type: "uncompiled", uncompiled}], inputs}`, refits each computation and predicts at every input timestamp, returning `{results: [{t, y}]}` with `t` in nanoseconds as the client divides by 1e6.
- `metrics` takes `{metricsType: "regression", actual, predicted, sampleWeight?}` and returns `{metrics: {type: "regression", weighted, unweighted}}` with mean absolute error, mean squared error, R squared and max error over timestamps present in both series. Classification returns 400.

No captured bodies exist; shapes are read from `n9I`/`rrL` in the Quiver chunk. `server/test/timeseries-model-training.test.ts` asserts fitted coefficients, weighting, predictions and metric values.
