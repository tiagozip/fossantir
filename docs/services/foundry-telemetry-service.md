# foundry telemetry service

the endpoint key `foundryTelemetryServiceApi` maps to `/foundry-telemetry-service/api`.

the local client contracts name `RemoteMetricRegistryService`, `MetricsDataQueryService`, and `MetricsMetadataQueryService`. source bundles include `c6f01f193e885f3d880631aadef9492884f440ffae2cf3cc2b73a7574bb9de21.js` and `e71479145685cd0b97c36033490ad7bfe8de8502274407a4b211e433b42d9de8.js`. no captured telemetry bodies were present.

## covered requests

all routes below use POST.

- `/remote-metric-registry/owningRid/{owningRid}/metrics/write` and `/remote-metric-registry/sessions/{sessionId}/metrics/write` retain metric batches (with the batch `sessionTags`) in a process-local map and return 204.
- `/containers/{containerRid}/metrics/read` and `/containers/{containerRid}/sessions/{sessionId}/metrics/read` return `{metricSeries: [{id: {name, tags}, values}]}` for the requested `metricSeriesIds` and interval.
- `/containers/{containerRid}/metrics/aggregated` takes `{sessionTags, queryExpression, fromInclusive, toExclusive, stepSize}` and returns `{metricSeries: [{id, values}]}` evaluated on the step grid.
- `/containers/{containerRid}/metrics/search`, the session variant and `/v2/containers/{containerRid}/sessions/{sessionId}/metrics/search` take `{query: {filter}, fromInclusive, toExclusive, sessionTags}` and return `{matchingSeriesIds: [{name, tags}], nextPageToken: null}`.
- `/containers/{containerRid}/metrics/expression` and `/owning-rid/{owningRid}/metrics/expression` return `{results: [{tags, values}]}`.
- `/owning-rid/metrics/expression/bulk` takes `{owningRids, request}` and returns `{results: {[rid]: {type: "results", results: {results}} | {type: "noMetrics", noMetricsReasons}}}`. unknown rids give `UNKNOWN_OWNING_RID`, empty evaluations `NO_METRICS_AVAILABLE`.
- `/execution-history-query/logs/metrics/expression` evaluates the supplied metric expression against samples stored for `producingRid` (or `owningRid`); it is covered alongside the other execution-history operations in `server/test/execution-history-query.test.ts`.

## shapes (from the client bundles)

series ids and result tags are lists of `{key, value}` on the wire. write requests and `series.tags` filters use the same list form, and the write handler also accepts the `{key: value}` map the workshop client sends.

- query expression union, tagged by `type`: `series {metricName, tags}`, `function {functionType: {type, [type]: {window}}, subQuery}` with `rate`, `rollingAvg` and `rollingSum`, `aggregation {aggregationType, subQuery, groupBy: [tagKey]}` with `SUM`, `MAX`, `MIN`, `AVG`, `COUNT`, and `binaryOperation {operator, left, right}` where an operand is `{type: "query", query}` or `{type: "scalar", scalar}`. operators `DIV` and `TIMES` are used by the client, `PLUS` and `MINUS` are accepted as well.
- search filter union: `name {name}`, `and {and: [filter]}`, `or {or: [filter]}`. The name member accepts the client union payload `{name: "memory.usage"}` and legacy plain strings. An unknown filter type gives a 400. `server/test/metrics-data-query.test.ts` and `metrics-metadata-query.test.ts` assert session isolation, requested-series reads, exclusive time bounds, and v2 session search against recorded samples; traced calls show PostgreSQL, shared memory, and compute.
- `sessionTags` is a list of `{key, value}`. a sample matches when the batch it was written with carries every requested pair. an empty list matches everything.
- expression evaluation: samples are grouped into series by metric name and tags. counters and meters accumulate into running totals, timers and histograms also expose derived series `<name>.count`, `.mean`, `.min`, `.max`, `.p50`, `.p75`, `.p95` and `.p99` over all samples so far. gauges and unknown kinds are raw samples. every series is resampled onto buckets of `stepSize` starting at `fromInclusive` (default step 30000) keeping the last value per bucket. `rate` is the increase over `window`, `rollingSum` and `rollingAvg` use the trailing window. aggregations combine series per bucket, grouped by `groupBy`. a binary operation between two series pairs series whose tags contain the other's tags, on matching timestamps.
- a malformed expression, a non-positive step or window, or an unsupported type returns 400 `MetricsDataQueryService:UnsupportedQueryExpression`. `NaN` values are sent as the string `"NaN"` as the client expects.

## data and limits

owning rids and container rids resolve against `byRid` in the shared store. unknown rids return a Conjure-style 404. session writes create their in-memory bucket on first use. writes require a metrics array. data disappears when the server restarts.

the only update the client bundles emit is `timer` with `{update: number}`, from the workshop load timers (`workshop.totalLoadTime`, `workshop.firstWidgetDataLoadFromInit`, `workshop.firstUserInteraction`). the `counter`, `histogram` and `meter` payloads are assumed to share that shape, since no bundle builds them or reads their fields. updates of any kind that lack a numeric `update` are accepted with 204 but give no series. the `rank` expression exists only in the union helper (`isRank`, `rank(e)`, `visit`, four copies), so nothing constructs it, its fields are unknown, and it returns 400. both points were re-checked over the whole corpus and in a headless browser pass. they stay blocked until a chunk that builds them turns up. see `docs/todo.md`.

## execution log retention

`POST /foundry-telemetry-service/api/execution-history-query/logs/retention/execution/load` answers `{serviceLogRetentionMetadata, traceLogRetentionMetadata}`, each `{currentLogRetentionDuration, minLogTime, maxLogTime}`. the duration is a fixed 30 days in milliseconds and the window ends now. the workflow builder run details read `traceLogRetentionMetadata`. `POST .../logs/retention/metric/load` takes `{producingRid}` and answers `{metricLogRetentionMetadata}` with the same window, which the metric log views read. `server/test/telemetry.test.ts` covers both, and a curl against a running server on 2026-11-26 returned both bodies.
Execution retention now reads persisted service and trace logs independently, not unrelated metric samples. Metric retention reads the producing rid's metric samples. Unknown rids get the full 30 day window. See [execution-history-query.md](execution-history-query.md) for query, search and stream contracts.
