# stream catalog

`foundryStreamCatalogApi` maps to `/stream-catalog/api`. the local `StreamCatalogService` contract is in bundle `0d868ea6d13ffaaab24a5157bb3528f271b3d56da762a08d4e9d48452e623569.js`, module 727983. there are no captured stream catalog responses.

implemented paths beneath that prefix:

- `POST /catalog/streams`, `/catalog/streams2`, and `/catalog/streams3` create a persisted stream on an existing shared-store dataset.
- `POST /catalog/streams/{datasetRid}/branches/{branch}` and its `streams3` variant create a branch. their `/views` paths create another view.
- `GET /catalog/streams/{datasetRid}/branches/{branch}/views/latest` and `GET /catalog/streams/views/{viewRid}` read views.
- `POST /catalog/streams/bulk/views/latest` returns matching views in `{values, nextPageToken: null}`. requests accept an array or a `streams` or `requests` array of dataset and branch pairs.
- `DELETE /catalog/streams/{datasetRid}` deletes local views, optionally restricted by the contract's `viewRid` query parameter.
- view settings, archive settings, provenance, and active state writes persist and appear on subsequent reads and reloads.
- view logical mappings, end offsets, start offsets and queue transactions come from the local queue in `server/lib/streams.ts`. `GET .../transactions/hanging` (`getViewHangingTransactionsMetadata`) returns `{hangingTransactions, values, nextPageToken: null}` combining open queue transactions recorded by transactional stream-proxy writes and open catalog transactions on the stream's dataset and branch, with each entry shaped as `{transactionalId: {id, checkpointId}, transactionId, checkpointId, lastTimestamp}` as read by `RemediateStreamDialog` in `982a3f82ad7b4c9a642bba2a8b1511eae31c9e293997e9ca61c45d8f5303c049.js`. `PUT .../transactional/abort` (`abortQueueTransaction`) validates `{transactionId}` (400 if missing, 404 if unknown) and aborts the matching queue or open catalog transaction, while `POST .../transactions/abort` (`abortViewTransactions`) aborts all open queue and catalog transactions on the view's dataset branch. `reset/topic` clears the log and open queue transactions while keeping offsets monotonic (the base offset advances by the number of dropped records).

unknown datasets and views return Conjure-style 404 errors. existing dataset records are not presented as streams until a create request succeeds. create responses contain `datasetRid`, `branch`, `viewRid`, `createdBy`, `createdAt`, `isActive`, `settings`, and optional archive settings. response fields are local inferred shapes, not verified captured response types.

## local queue

there is no Kafka or Flink in this repository, so streams are backed by a persistent log per view in `server/lib/streams.ts` (one partition, capped at 10,000 records). the queue system is named `FOSSANTIR_LOCAL` and a view's topic is `fossantir.<viewRid>`. the stream proxy and the worker read and write the same log, see `docs/data/foundry-stream-proxy.md`.

- `GET .../views/latest/storage`, `.../views/{viewRid}/storage` and `GET /catalog/streams/views/{viewRid}/storage` return `{storageLocation: {datasetRid, branch, viewRid, queueSystem, topic, partitions}}`. the only client consumer (bundle `2a6f5eb...`) reads `storageLocation.viewRid`; the rest of the shape is inferred.
- `GET .../views/latest/readBundle` returns `{storageLocation, startOffsets, endOffsets}`.
- `GET /catalog/streams/views/{viewRid}/queueSystems/connectionProperties` returns `{queueSystem, topic, properties}` where `properties` carries `fossantir.proxy.api` and `fossantir.proxy.ws` built from the request origin.
- `GET /catalog/streams/views/{viewRid}/kakfaProducerProperties` (the contract's spelling) returns `{properties}` with the same two proxy URLs plus `client.id` and `acks`.
- `POST /catalog/streams/fastMerge` returns 204 for a known `viewRid` or `datasetRid` and `branch`, and 404 otherwise. nothing needs merging because the log is already the merged state.
- `GET .../views/latest` and the bulk lookup also include `view: {viewRid, datasetRid, branchId, isRaw, isActive, createdAt}` and `streamSettings: {partitions, streamTypes}` on top of the stored fields, because the dataset page reads `view.isRaw`, `view.rawTelemetryContainerRid` and `streamSettings.partitions` from `getStream`. without `view` the page threw `Cannot read properties of undefined (reading 'rawTelemetryContainerRid')` once a stream existed.

earlier curl checks on port 5407 passed for an empty bulk request, unknown dataset and view lookups, create on a shared-store dataset, settings write and readback, latest-view lookup, and deletion followed by a 404. biome passed and the server loaded without router skip lines. browser rendering remains unverified.

`GET /catalog/streams/{datasetRid}/branches/{branch}/views/latest` returns 204 for an existing dataset that has no stream, which the client reads as an absent optional stream. unknown datasets still return the 404 error. this removes the console 404 on batch dataset pages and in the ontology datasource picker.

`server/test/streams.test.ts` covers the storage, read bundle, queue and producer properties, fast merge, reset and the `view` shape. headless Playwright on a dataset with a created stream renders the dataset page with no page errors, no console errors and no `[stub]` lines.
