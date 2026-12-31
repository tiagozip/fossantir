# SubscriptionsService

`SubscriptionsService` is mounted under `/notifications/api` (`notificationsApi`) and implemented in `server/services/subscriptions.ts` backed by PostgreSQL KV storage (`notification-subscriptions`).

## Endpoints

- `POST /subscribed`: subscribes the specified `users` and `groups` (or the current user when both are empty) to `channels` with an optional `reason`, returning `204`.
- `POST /unsubscribed`: removes matching user and group subscriptions from `channels` (or all channels when `all: true`), returning `204`.
- `GET /subscribed/channel/{channel}`: returns a boolean indicating whether the current user is subscribed to `{channel}`.
- `GET /subscribed/channel/{channel}/details`: returns the stored subscription record (`{channel, memberId, memberType, reason, createdAt}`) or `null`.
- `POST /subscribed/list`: returns distinct subscribed user IDs across the requested `channels`.
- `POST /subscribed/map`: returns a map from each requested channel to its subscribed user IDs.
- `POST /subscribed/members`: returns a map from each requested channel to `{id, type}` member descriptors (`USER` and `GROUP`).
- `POST /subscriptions/list` returns the current user's channels (or those of requested `users`); `POST /subscriptions/list/all` returns all users' channels when no `users` filter is supplied. Both read the persisted subscription store.

## Verification

Covered by `server/test/subscriptions.test.ts`, including all-channel unsubscribe without removing group membership and an unrelated user's channel visible only in the all-users listing. All nine requested operations show PostgreSQL state in a traced run; the bundle's service methods establish the paths and body arguments.
