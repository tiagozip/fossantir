# Stream materialization

`server/lib/stream-materialize.ts` reads a stream view and writes its records into a dataset as committed transactions, so the dataset page, SQL, previews and object types backed by that dataset see stream data without waiting for the log archive.

## Spec

A materialization has `id`, `source` (a stream view rid), `datasetRid`, an optional `branch` (default `master`) and a `mode`.

- `append` writes each batch of records as one `APPEND` transaction with a CSV file under `materialized/{id}/`.
- `upsert` needs `keyField`. It keeps the latest row per key, merging fields, and writes the whole table as one `SNAPSHOT` transaction per batch, replacing the previous materialized file. A record whose `deleteField` is `true` or `1` removes its key.

`batchRecords` (default 5000) commits as soon as that many rows are pending, and `flushMs` (default 200) commits whatever is pending after that delay. Columns come from the dataset schema when there is one, then from new record fields in the order they first appear. Nested values are written as JSON text.

## Live object updates

In `upsert` mode, `objectTypeId` makes every committed batch emit one `ObjectEdit` per changed key (`create`, `modify` or `delete`, with `before` and `after`) through `server/lib/object-changes.ts`. The object set watcher pushes those to subscribed clients, and the transaction commit also tells the object store to resync the backing dataset. The edits carry the origin `stream-materialization:{id}`.

## State and resume

Offsets, columns, upsert rows and counters are saved under the `stream-materializations` namespace after each commit. Stopping flushes pending rows first, and starting again continues from the saved offsets, so no record is written twice in normal operation. Definitions live in `stream-materializations/specs`. The ids of running materializations live in `stream-materializations/running`, and the stream worker restarts them with `resumeMaterializations` the first time it handles a request, alongside the transform jobs.

## Worker routes

Under `/stream-worker/api`: `GET` and `POST /materializations`, `POST /materializations/{id}/start` and `/stop`, `GET /materializations/{id}/status` and `DELETE /materializations/{id}`. A status has `state`, `recordsIn`, `rowsWritten`, `rows`, `transactions`, `objectEdits`, `pending`, `lag`, `lastTransactionRid` and `lastFlushAt`. An invalid spec answers 400 and an unknown id 404.

## Throughput

`server/test/stream-materialize.test.ts` pushes 40,000 keyed records over four partitions through a tumbling window job into an append materialization. On the dev laptop with about 200 other agents running two runs took 1.6 and 0.3 seconds, between 25,000 and 130,000 records per second, and every record was counted in exactly one window. That test also covers the fix that made transform jobs read every partition of their source instead of only partition 0.
