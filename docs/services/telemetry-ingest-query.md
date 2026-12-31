# telemetry ingest and query

the metrics store behind `foundry-telemetry-service` keeps each series in its own ring. the library lives in `server/lib/telemetry-metrics.ts` and the routes stay in `server/services/foundry-telemetry-service.ts`.

## ingest

each metric in a write batch becomes a sample stamped with the server clock. a series is a metric name plus its tags.

- each series keeps its newest 1024 samples, set by `RING_CAPACITY`.
- each write drops the samples of that series that are older than 24 hours, set by `RETENTION_MS`. a series that stops receiving writes keeps its last samples, and reads do not filter by age.
- counters and meters accumulate into running totals. gauges, timers and histograms keep the raw values.
- a histogram payload may carry `buckets`, a list of upper bounds. each bound adds a `<name>.bucket` series tagged with `le`, plus a `+Inf` series. the values are cumulative counts, so `le` `100` counts every observation up to 100. histograms without `buckets` behave as before. no client bundle builds histogram payloads, so a list of numbers is our own shape, not one read from the client.

## server request metrics

`recordRequest(service, durationMs, status = 200)` is exported from the service and writes to the `fossantir-server` owning rid. the dispatch path does not call it yet. it records two series:

- `fossantir.requests`, a counter tagged `service` and `status`.
- `fossantir.request.duration`, a histogram tagged `service` with bounds 5, 10, 25, 50, 100, 250, 500, 1000, 2500 and 5000 milliseconds.

these samples live in memory. they reach the persisted store only when another write saves it.

## queries

search, read, aggregated and expression requests take the same time range and tag filters as before.

- step bucketing keeps the last value of each bucket on the `stepSize` grid that starts at `fromInclusive`.
- the `rate` function is the increase over `window`. `rollingSum` and `rollingAvg` use a trailing window.
- aggregations combine series per bucket, grouped by `groupBy`. they are `SUM`, `AVG`, `MIN`, `MAX`, `COUNT`, `P50`, `P75`, `P95` and `P99`.
- `RATE` sums the series per bucket and then reports the change per second between buckets.
- an unknown aggregation name returns 400 `MetricsDataQueryService:UnsupportedQueryExpression`.

## tests

`server/test/telemetry-ingest-query.test.ts` covers the rings, the retention window, the rate function, step bucketing, group-by with percentile and rate aggregations, histogram buckets and `recordRequest`. each test writes to its own session, so reruns against the same database do not mix results.
