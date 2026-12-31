# ml live serving

`server/services/foundry-ml-live.ts` serves trained models from `/foundry-ml-live/api`. a live deployment binds to a trained model version produced by a local model studio run, and `transformJson` runs the real prediction.

## endpoints

- `GET /liveDeployments` lists deployments, `POST /liveDeployments` creates one.
- `GET|PUT|PATCH|DELETE /liveDeployments/{rid}` reads, updates or deletes a deployment. delete returns 204.
- `POST /liveDeployments/{rid}/transformJson` predicts.
- `GET /liveDeployments/{rid}/metrics` returns the counters.
- `POST /liveDeployments/{rid}/start` and `/stop` move the lifecycle.

## shapes

- create takes `modelRid`, optional `modelVersionRid` (defaults to the latest trained version), `name`, `replicas` (0 to 32, default 1) and optional `inputSchema` (names only, all typed DOUBLE).
- a deployment has `status` of `AVAILABLE`, `SCALING` or `STOPPED`, plus `replicas`, `activeReplicas`, `bound`, `task`, `target` and `inputSchema`. changing replicas or starting a stopped deployment reports `SCALING` for 250 ms and then `AVAILABLE`. 0 replicas or stop gives `STOPPED`.
- the input schema comes from the trained version's feature list. forecast models have no feature list, so every provided field is coerced and the model decides.
- `transformJson` accepts `{input: {rows: [...]}}`, `{input: [...]}` or a single row object. every row is coerced (numbers, numeric strings, booleans, date strings) before one batched predict call. the response is `{output: {modelVersionRid, task, target, predictions, rows}, liveDeploymentRid, status: "SUCCEEDED"}` where each output row is the input row plus `prediction`.
- a bad row returns 400 `Default:InvalidArgument` with `rowIndex`, `field` and `message`. a stopped deployment returns 409 `Default:Conflict`. unknown deployments return 404 `Default:NotFound`.
- a deployment whose model has no trained version is unbound and echoes its input, which keeps the old contract working.
- metrics are `requestCount`, `rowCount`, `errorCount`, `lastRequestAt` and `latencyMs.p50` and `p95`, computed over the last 500 requests. every transform call counts as a request, and failed ones, including stopped rejections, also count as errors.

## storage

deployments and their metrics persist through `persistentMap` under the `foundry-ml-live` namespace. the model is read through the models service routes, so nothing in `models.ts` changed.

## tests

`server/test/ml-live-serving.test.ts` trains a regression model, deploys it, and covers good rows, bad rows, scaling, stop and start, delete and metrics.
