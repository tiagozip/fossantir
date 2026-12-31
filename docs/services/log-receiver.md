# log receiver

`logReceiverApi` resolves to `/log-receiver/api` in `docs/reference/endpoints.json`.

- `POST /logs` accepts `{ "logs": [...] }` as JSON.
- `POST /beacon` accepts the same JSON in a `text/plain` beacon body.

both return an empty 204 response. malformed envelopes or non-object log entries return 400 with `LogReceiver:InvalidLogs`. an empty batch succeeds. unrelated paths and methods fall through.

the client contract is the `createTelemetryRequestBlob`, `sendTelemetryBlobViaBeacon`, and `sendTelemetryBlobViaXhr` implementation in `bundles/frontend/ca7bacafc3019a259d704affe1e4d820f671a21b646755760ad21a70c2007750.js`. this transport does not use a Conjure service table and does not consume a response body. no captured response was available.

the handler retains the most recent 1000 entries, associates them with the calling user (`currentUser().id`), records receipt time, and snapshots the retained entries to the shared `kv` table so they survive server restarts. the retention limit and 204 status are local choices.

## retrieval (local addition)

`GET /log-receiver/api/logs` is a fossantir-only endpoint, not part of the client contract. it is admin only (403 `LogReceiver:Forbidden` otherwise) and returns `{ "logs": [{ id, userId, receivedAt, value }], "total" }`, newest first. query params: `limit` (1 to 1000, default 100), `userId`, and `since` (ISO timestamp, inclusive). `total` counts matches before `limit`. bad params return 400 `LogReceiver:InvalidQuery`.

verified: `server/test/log-receiver.test.ts`, and a headless chromium load of `/workspace/compass` on a live server, where the client's own `/beacon` telemetry (`entityName: compass-app`) came back from the retrieval endpoint.
