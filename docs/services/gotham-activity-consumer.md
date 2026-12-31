# Gotham activity consumer

The thirteen GothamActivityConsumerService operations are served under `/ai-fde/api/activity` by `server/services/gotham-activity-consumer.ts` and tested in `server/test/gotham-activity-consumer.test.ts`.

Activity events are the hash chained audit log rows that carry a resource rid, read through `queryAudit` and filtered by `authorize` so a caller only sees resources they can read. `recordGothamActivity` writes an event through `recordAudit` with `eventType`, `externalTags` and a `group` aggregation key in its detail.

- `bulkLoad`, `searchLatestActivity` and `load/{rid}` filter by event type, user, external tag and date range, page with `pageSize` and `pageToken`, and return `{events: [{resourceGid, aggregatedEvent}], pagingToken}`. search also matches the free-text query.
- `load-aggregation/{rid}` returns the events of the requested `aggregationKeys`.
- `read-state/{rid}` stores a per-user last-read timestamp in postgres kv. `unread-events/status` and `unread-events-v2/status` compare it with the newest event and honour `eventTypeDenyList`.
- `subscription-status` get, set, `bulk-modify` and `user-subscriptions` persist per-user subscription records with overrides in kv.
- `feature-flags` derives its flags from stored state.

Inferred from the bundle: the request argument names, `{events, pagingToken}`, `{hasUnreadEvents}`, `{timestamp}` and `{isSubscribed, subscriptionOverrides}`. The user-subscriptions and bulk-modify wire shapes are guesses.
