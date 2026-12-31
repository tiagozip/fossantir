# stream proxy

`foundryStreamProxyApi` maps to `/stream-proxy/api` and `foundryStreamProxyWebsocket` to `/stream-proxy/ws`. the `StreamProxyService` contract is in bundle `3a80301dd88aae1f04b3f280fdcb2c5ac8d6e1a88223416c839321f0e3f5f4a6.js`. there are no captured responses, so every response shape below is inferred from how the client reads it.

records live in the postgres database in `server/lib/streams.ts` (see `docs/data/foundry-stream-catalog.md`). a stream has to be created through the stream catalog first; unknown datasets, branches and views return 404 `StreamProxyService:StreamNotFound`.

## rest

paths are under `/stream-proxy/api`. `{ref}` is a branch for `branches` paths and a view rid for `views` paths, where `latest` also works.

- `GET /streams/{datasetRid}/branches/{branch}/records?limit=` returns `{records: [{offset, value}]}`, the newest `limit` records (default 100, max 1000). the live preview falls back to this when the socket is down and sorts by `value.timestamp`.
- `GET /streams/{datasetRid}/views/{viewRid}` returns `{partitions: [{partitionId, startOffset, endOffset}]}`.
- `GET /streams/{datasetRid}/views/{viewRid}/partition/{partitionId}/records` returns a bare array and `.../recordsV2` returns `{records}`; both take `limit` and `startOffset`.
- `POST /streams/{datasetRid}/branches/{branch}/jsonRecord` writes one object and returns `{partitionId, offset}`. `.../json` writes `{records:[...]}` or an array. `POST /streams/{datasetRid}/views/{viewRid}/json` and `.../jsonRecords` do the same for a view. items may be bare objects or `{value}` wrappers. `?partitionId=` picks a configured partition (one by default), a bad one is 400. non-object bodies are 400 and inactive streams are 409.
- `GET /transactional/streams/{datasetRid}/views/{viewRid}/offsets/end` returns `{partition: offset}` and `.../metadata/{partitionId}` returns `{partitionId, startOffset, endOffset}`. `POST /transactional/streams/.../json` and `.../jsonRecords` append immediately and record queue transaction metadata; they do not provide commit isolation.

## websocket

the bare `/stream-proxy/ws` endpoint key upgrades through the shared inert websocket shim.

`/stream-proxy/ws/{viewRid}/liveRecords?pollLimit=N&startOffset=0&deflationConfig=true` is handled by `upgradeStreamProxy` in `server/services/foundry-stream-proxy.ts`, called from the upgrade chain in `server/index.ts`. on open it sends the backlog from `startOffset` (last `pollLimit` records) as `{type:"records", records:{records:[{offset, value}]}}`, then one message per later write. `{type:"keepAlive"}` from the client is ignored; other invalid frames close the socket with 4400. the browser's `Bearer-<token>` subprotocol is echoed back so the handshake completes; authentication is the session cookie as for the other sockets.

## checks

`server/test/streams.test.ts` covers the rest routes, offsets after reset, and the socket backlog, push and keepAlive. headless Playwright on port 6404 against a created stream on `orders` received the backlog and a record posted afterwards over a `Bearer-` subprotocol socket.
