# Stream transform engine

`server/lib/stream-transforms.ts` runs streaming jobs from a source stream to a sink stream. It reads and writes through the logs in `server/lib/streams.ts` and checkpoints through `server/lib/persistent-state.ts`.

## Job spec

A job has an `id`, a `source` and a `sink` view rid, and optionally `timeField`, `latenessMs`, `ops`, and either a `window` or a `join`.

- `ops` run in order on each source record: `filter` (eq, ne, gt, gte, lt, lte, in, exists, contains), `project`, `map` (an expression tree with add, sub, mul, div, concat, upper, lower, round, abs, coalesce) and `dedupe` (by key columns, bounded by `maxKeys`).
- `window` is `tumbling` (`sizeMs`), `sliding` (`sizeMs`, `slideMs`) or `session` (`gapMs`), with an optional `keyBy` column and `aggs` of count, sum, avg, min and max. Output records carry the key column, `windowStart`, `windowEnd` as ISO strings and one column per aggregate.
- `join` buffers both streams and emits a flat record for every pair with equal keys and event times at most `withinMs` apart. Columns are prefixed with `leftPrefix` and `rightPrefix`, default `left_` and `right_`.

## Time

Event time comes from `timeField`, as epoch milliseconds or an ISO string. The watermark is the largest event time seen minus `latenessMs`. For joins it is the smaller of the two sides. A window is emitted when the watermark reaches its end. A record whose windows have all closed is counted in `lateDropped`. Records without a parsable event time are counted in `invalidDropped`.

## Checkpoints and resume

After every batch the job saves its offsets, watermark inputs, open windows, join buffers, dedupe keys and counters under the `stream-transform-checkpoints` namespace. `startJob` always reads the checkpoint, so stop and start, or a server restart, continues from the saved offsets. Delivery is at least once: a crash between the sink append and the checkpoint write replays that batch. Job definitions live in `stream-transforms/jobs`, and `resumeJobs` restarts the ones that were running.

## Worker routes

Under `/stream-worker/api`:

- `GET /transforms` lists job statuses.
- `POST /transforms` defines a job (400 on an invalid spec).
- `POST /transforms/{id}/start` and `/stop`.
- `GET /transforms/{id}/status` and `DELETE /transforms/{id}`.

A status has `state`, `lag`, `recordsIn`, `recordsOut`, `lateDropped`, `invalidDropped`, `watermark` and `offsets`. Run summaries and the Flink UI shim also carry `lag`, `recordsIn`, `recordsOut` and `transforms` for jobs whose sink stream belongs to the run's dataset.

## Not covered

Jobs read every partition of their source, one partition at a time, so `latenessMs` has to cover the event-time skew between partitions. Only partition 0 of the sink is written. The right side of a join takes no `ops`. Window state lives in one checkpoint document, so very large key counts need a different store.
