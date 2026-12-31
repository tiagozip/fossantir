# Time series point store

`time-series-catalog.ts` only holds series metadata. The points live in the `ts_points` table, created by `server/db/migrations/100_ts_points.sql`. The primary key is `(series_id, t)`, with `t` in epoch milliseconds, and each row has either a `num` or a `str` value.

## Library

`server/lib/ts-points.ts` exports:

- `putPoints(seriesId, points)` upserts in batches of 10000 and returns the number of distinct timestamps written. Duplicate timestamps inside one call keep the last point.
- `getPoints(seriesId, fromMs, toMs, limit?)` returns points ascending over `[from, to)`.
- `firstPoint(seriesId)` and `lastPoint(seriesId)` return a point or `undefined`.
- `downsample(seriesId, fromMs, toMs, bucketMs, aggs)` returns one entry per non-empty bucket with `t` (bucket start, aligned to `fromMs`) and the requested `min`, `max`, `avg`, `count`, `first`, `last`. `min`, `max` and `avg` only consider numeric values.
- `deleteRange(seriesId, fromMs, toMs)` deletes over `[from, to)` and returns the count.

## HTTP routes

Prefix `/time-series-catalog/api/points/v1`, in `server/services/time-series-points.ts`. The series id is the last path segment. A `put` that writes at least one point also registers the series id as a raw `Series` row in the catalog when it has none, so `POST /quiver/api/series/v1/search` finds synced series by name.

- `POST /put/<id>` with `{"points":[{"t":1,"v":2}]}`, a bare array, or `application/x-ndjson` with one point per line. Returns `{written}`.
- `GET /query/<id>?from=&to=&limit=` returns `{points}`.
- `GET /downsample/<id>?from=&to=&bucketMs=&aggs=min,max` returns `{buckets}`.
- `GET /first/<id>` and `GET /last/<id>` return `{point}`, `null` when empty.
- `DELETE /delete/<id>?from=&to=` returns `{deleted}`.

These shapes are our own, since the client does not read raw points through this service yet. The catalog has no seed series, so nothing is seeded.
