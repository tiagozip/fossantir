# time series monitors

time series monitors run in `server/services/object-sentinel.ts`. the logic is `{type: "timeSeries", timeSeries: {objectSetRid, condition, evaluationIntervalMs}}`. no bundle builds this body yet, so the shape is ours. `evaluationIntervalMs` defaults to 60000.

## conditions

each object in the set is its own series, keyed by the object rid.

- `threshold` with `operator` `ABOVE` or `BELOW` and `value`: the latest point is above or below `value`.
- `rateOfChange` with `operator`, `value` and `windowMs`: the change per second between the first and last point in `[now - windowMs, now)` is above or below `value`.
- `rollingAverage` with `operator`, `value` and `windowMs`: the mean of the points in `[now - windowMs, now)` is above or below `value`.
- `absence` with `durationMs`: no point in `[now - durationMs, now)`.

string values are converted to numbers, and a point that does not become a finite number is skipped.

## evaluation

the scheduler loop evaluates a time series monitor once its interval has passed, and `executeMonitorNow` evaluates it on demand. search and `getNextExecution` never evaluate it.

an object that starts meeting the condition adds a `triggered` event that lists it as `PRESENT` and runs the monitor effects. an object that stops meeting it adds a `recovered` event that lists it as `REMOVED`, with no effects. the set of objects currently fired lives in `object-sentinel/runtime`, so a restart keeps the state. create and publish reset that set.

if the point source fails or cannot load, the event has status `FAILED`, and the fired set does not change.

## points

`server/lib/ts-points.ts` is owned by the ts-point-store item and exports `getPoints(seriesId, fromMs, toMs, limit?)`, `firstPoint(seriesId)` and `lastPoint(seriesId)`. the service imports it lazily. `setTsPointSource` injects another source, and `server/test/ts-monitors.test.ts` uses an in-memory fake with fake time. `threshold` reads whatever `lastPoint` returns, so the source must not return points after the evaluation time.
