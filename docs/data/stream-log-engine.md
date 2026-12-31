# Stream log engine

`server/lib/streams.ts` holds the stream catalog and the record log behind the stream proxy. The log used to be one in-memory partition capped at 10,000 records. It is now a partitioned log with retention, compaction, an archive into the stream's dataset and restart recovery. Every earlier export keeps its behaviour.

## Settings

All settings live in the stream's `settings` object, so they travel with the existing stream catalog calls.

| setting | default | meaning |
| --- | --- | --- |
| `partitions` | 1 | partition count, capped at 64 |
| `keyField` | `key` | record field hashed to pick a partition and used by compaction |
| `retention.maxRecords` | 10000 | live records kept per partition |
| `retention.maxAgeMs` | unset | records older than this leave the live log |
| `retention.maxBytes` | unset | JSON size budget per partition |
| `compaction` | off | `true` or `{ enabled, minRecords }`, keeps the newest record per key |
| `archive` | on | `false` drops trimmed records instead of archiving them |

## Offsets

Each partition has a `base` (first live offset) and a `next` (end offset). Offsets are never reused. Compaction leaves gaps, so live reads binary search by offset instead of indexing. `startOffsets` is the live base, `endOffsets` is `next`, and `archivedOffsets` is the archive watermark per partition.

## Archive

Records trimmed by count, age or size first wait in a per partition pending buffer. When the buffer reaches 1,000 records, or when the sweeper runs, it is written to the stream dataset as a committed `APPEND` transaction on the stream's branch. The file is `stream-archive/<viewRid>/p<partition>/<first>-<last>.csv` with the columns `partition,offset,timestamp,value` where `value` is JSON. `readRecords` below the live base reads archived segments first, then the pending buffer, then the live log, so a read can start anywhere in the history.

## Persistence

Live and pending records stay in `stream_records` with an `ingested_at` column that `ensureSchema` adds on first use. Rows are only deleted once their archive transaction exists and its segment manifest is stored in the kv namespace `stream-log` under `archive:<viewRid>`. `stream_partitions.base_offset` stores the base, and the end offset is rebuilt as the highest stored offset plus one. `flushStreams` waits for queued writes and `reloadStreams` rebuilds all in-memory state from postgres, which is what the restart test uses.

Writes go through one serialized queue so inserts always land before the deletes that follow them.

## Added exports

`appendKeyed(viewRid, values, partition?)` hashes the key field (FNV-1a) to pick the partition, `partitionForKey`, `compactStream`, `archiveStream`, `sweepStreams`, `flushStreams`, `reloadStreams`, `archivedOffsets`, `archiveSegments`. A 30 second sweeper started by `loadStreams` applies time retention, compaction and archive flushes.

## Not wired yet

The stream proxy still passes `partitionId` (default 0) to `appendRecords`, and the catalog reports `partitionIds().length` without a view. Calling `appendKeyed` from the proxy when no `partitionId` is given, and reading the partition count from the view in the catalog, needs edits to those two services.
