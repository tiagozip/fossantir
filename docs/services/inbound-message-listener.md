# inbound-message-listener

`docs/reference/endpoints.json` maps this service to `/inbound-message-listener/api`. an exhaustive search of the bundle corpus for the `inbound-message-listener/api` path prefix and for an `InboundMessageListenerService` Conjure contract tuple finds nothing: there is no REST caller for this prefix anywhere in `bundles/frontend/`.

the real client contract for listener targets is GraphQL, served through `graphql-gateway`, not through this REST prefix. the `data-ingestion-app` bundle's "Listeners" tab calls operations such as `TargetPageQuery`, `ListenerSubdomainQuery`, `RemoveTargetSubdomainMount` and `RequestInboundConnectionPolicyMutation` against types like `InboundMessageListenerTarget` and `InboundMessageListenerTargetDefinition`. that tab shares the same missing lazy chunks that block the rest of `data-ingestion-app`, so the GraphQL operations cannot be checked against a real screen yet. the gap is tracked in `docs/apps/data-ingestion-app.md` and `docs/todo.md`.

the REST routes below remain a local inference with no known caller. they are self-consistent and tested, not confirmed against client code.

## target endpoints

- `GET /targets` returns `{values, nextPageToken: null}`. secrets are not included.
- `POST /targets` accepts a JSON object and returns a new record with a generated rid, timestamps, the shared store user as creator, and a `secret`, 64 hex characters,. the secret is returned only by this response.
- `GET /targets/{rid}` returns a record without its secret.
- `PUT /targets/{rid}` merges fields into an existing record, keeps its rid, secret and creation fields, and returns the record without its secret.
- `DELETE /targets/{rid}` removes the record, its delivery log, and returns HTTP 204.

a target points at a destination with `datasetRid` and `branch`, defaulting to `master`,. the destination is the latest stream view for that dataset and branch, resolved when a message arrives. an optional `parentRid` must identify a resource in the shared store.

unknown rids return HTTP 404 with `errorName: "InboundMessageListenerService:TargetNotFound"`. records are snapshotted to the shared `kv` table and survive restarts.

## receive route

`POST /targets/{rid}/messages` is public: senders authenticate with the target secret, not a Foundry session.

- auth: send either `x-inbound-token: <secret>` or `x-inbound-signature: sha256=<hex>`, where the hex is HMAC-SHA256 of the raw request body keyed by the secret. a bad or missing credential returns 401 and writes nothing.
- bodies: `application/x-ndjson` or `application/jsonl`, one object per line,, `application/x-www-form-urlencoded` or `multipart/form-data`, one record with string values,, and anything else as JSON, one object or a non-empty array of objects,. anything else returns 400.
- rate limit: the `external` bucket, keyed by target rid and `x-forwarded-for`, checked before auth. over the limit returns 429 with `retry-after`.
- destination: each body record is appended as-is to partition 0 of the destination stream through `appendRecords`. a missing destination returns 404, and a closed stream returns 409.
- response: `{targetRid, viewRid, accepted, partitionId, startOffset, endOffset, deliveredAt}`.

`GET /targets/{rid}/deliveries` returns the last 50 outcomes for a target as `{values, nextPageToken: null}`. each entry has `at`, `status` (`delivered` or `rejected`), `accepted`, and offsets or a `reason` for rejections. the log lives in memory, so a restart clears it. other routes and methods fall through.

this implementation does not execute integrations or write Iceberg files directly. the tests in `server/test/inbound-listener-ingest.test.ts` cover valid JSON, NDJSON and form posts, bad credentials, malformed bodies, rate limiting, the bounded log, missing and closed destinations, and delete.

## validation

Biome passed. `bun test server/test/inbound-listener-ingest.test.ts server/test/inbound-message-listener.test.ts` passes 16 of 16 against a fresh database.

## Access

Target reads, updates, delivery logs and deletes are limited to the target's creator, an admin, or a caller who may read its destination dataset; anyone else gets the same 404 as an unknown rid, so a target rid cannot be probed. Creating or repointing a target needs `compass:write-resource` on the destination dataset, because the returned secret is an unauthenticated write channel into that stream.
