# stream proxy ingest and consume

`server/services/foundry-stream-proxy.ts` owns the publish and consume paths under `/stream-proxy/api`. it uses only the exports of `server/lib/streams.ts`.

## publishing

`POST /streams/<dataset>/views/<view>/{json,jsonRecord,jsonRecords,publish}` and the `/transactional/` variants.

- records are validated and coerced against the dataset schema of the stream's branch. integers and floats accept numeric strings, booleans accept `"true"` and `"false"`, strings accept numbers and booleans, timestamps accept epoch milliseconds or ISO strings and are stored as ISO strings, dates are stored as `YYYY-MM-DD`. a null or missing non-nullable field is rejected, a missing nullable field becomes null. fields outside the schema pass through. a stream whose dataset has no schema accepts any object.
- a rejected batch answers Conjure 400 `StreamProxyService:InvalidRecords` with `parameters` of `index`, `field` and `reason`, and nothing is written.
- limits: 1 MiB per record, 8 MiB per payload, 5000 records per batch. each answers 413 `REQUEST_ENTITY_TOO_LARGE` with the limit and measured size.
- `Idempotency-Key` header or `idempotencyKey` query. the key is scoped to view and partition and kept for an hour, up to 10000 keys in memory. a repeat with the same payload replays the original ack with `duplicate: true` and writes nothing. a repeat with a different payload answers 409 `IdempotencyKeyReused`.
- `publish` returns `{ partitionId, firstOffset, lastOffset, count, nextOffset, duplicate }`. `jsonRecord` keeps its `{ partitionId, offset }` body. `json` and `jsonRecords` keep 204 and carry the ack in `x-partition-id`, `x-first-offset`, `x-last-offset` and `x-duplicate` headers.

## consuming

- `GET partition/<p>/records` and `recordsV2` accept `startOffset` or `offset` (a number, `earliest` or `latest`), `limit` and `timeoutMs`. with `timeoutMs` set (capped at 30000) an empty read waits until a record lands in that partition, the timeout passes or the request aborts. `recordsV2` returns `nextOffset` and both routes set `x-next-offset`.
- consumer groups: `GET groups/<name>/offsets` returns committed offsets, end offsets and lag. `POST groups/<name>/offsets` commits `{ offsets: { "0": 5 } }` or `{ partitionId, offset }`, rejecting offsets outside the partition's retained range with `InvalidOffset`. `GET groups/<name>/records` reads from the committed offset, supports `timeoutMs`, and commits the returned `nextOffset` when `autoCommit=true`. commits persist in the kv table under `stream-consumer-groups`.

## live websocket

`/stream-proxy/ws/<view>/liveRecords` fans each append out to every open subscriber. a subscriber whose `getBufferedAmount()` exceeds 1 MiB, or whose `send` reports a dropped message, is unsubscribed and closed with code 4429 `Slow consumer`.
