# notifications

`server/services/notifications.ts` supplies the notification data used by the GraphQL gateway and the older REST handlers. the browser route is `/workspace/notifications`.

## booting the app

main already supplies a captured notifications shell and the optional chunk loader.

## persistence and integrations

notifications are persisted per user using the `kvWriter` and `kvGet` utilities under the `"notifications"` namespace. this means unread state, bell badges, and historical notifications correctly persist across server restarts. 

an `addNotification(userId, type, args, resource, sharer)` async helper function generates new notifications and immediately pushes them through GraphQL subscriptions to the target user's own connections only (`addNotification` takes an optional author; the default is the acting user). this helper is currently integrated into:
- `server/services/approvals.ts` (triggers `approvals:added-as-reviewer`, `approvals:request-closed`, `approvals:reviewer-nudge`, `approvals:request-created`, `approvals:invocation-succeeded`, each to the right recipient with `arguments.task.rid`, see [approvals.md](approvals.md))
- `server/services/comments.ts` (triggers `foundry-comments:comment-created` for comments on approval tasks)
- `server/services/build2.ts` (triggers `build2:build-succeeded`, `build2:build-failed`, `build2:build-canceled`, `build2:job-failed`, `build2:job-succeeded`)

these services produce real user notifications rather than demo payloads.

## GraphQL contracts

all requests use POST `/graphql-gateway/api/bulk`. `server/data/notifications-queries.json` contains the inbox operations. 

- `NotificationsQuery` accepts `types` and an optional string `pageToken`. `notifications` returns `UserNotificationPage` with `values` and a nullable `nextPageToken`.
- `NotificationsPageQuery` reads organization permissions for the announcement-management control.
- `NotificationsPopoverQuery` reads the same notification state for the shell bell popover.
- `AcknowledgeNotificationMutation` accepts `notificationIds`. `acknowledgeNotificationsV2` returns the matching user notifications with `acknowledged: true` and their stable `_id` values.
- `NotificationSubscription` is delivered over Server-Sent Events, not a WebSocket. the client opens `POST /graphql-gateway/api/graphql?q=NotificationSubscription` with a `text/event-stream` body and parses each `data:` frame as JSON. the handler in `server/services/graphql-gateway.ts` keeps the stream open, subscribes through `subscribeNotifications`, and enqueues one `data:` frame per new notification resolved through `resolveQuery`. keepalives are sent as `event:ping\ndata:\n\n` because the client's SSE link skips `ping` events but runs `JSON.parse` on every other frame; a bare `:\n\n` comment would dispatch an empty frame and throw `Unexpected end of JSON input`, which was the live-delivery bug fixed here.
- `/notifications/ws` and `/notifications/ws/inbox` still upgrade (the former through the shared inert websocket shim, the latter through the graphql subscription socket) so the client's optional WebSocket probes do not fail, but live delivery itself runs over the SSE path above.

each `UserNotification` has `id`, `_id`, `acknowledged`, nullable `prerenderedHtml`, and a nested `notification`. the backend supports different types (`ResourceSharedNotification`, `BuildSucceededNotification`, etc.) and seamlessly links to existing entities.

## Conjure inbox operations

Under `/notifications/api`, POST `/notifications` creates an inbox entry for the current user and delivers it through the existing subscription path. PUT `/notifications/{id}/state` updates pin, revocation and acknowledgement flags. GET `/notifications/pinned/latest` filters by pin, type and revocation; POST `/notifications/acknowledge` acknowledges the returned page. PUT `/acknowledged` applies ID additions/removals and GET returns acknowledged IDs. GET `/notifications/latest` supports the client query parameters `notificationTypes`, `pageLimit`, `pageStart`, and `includeRevoked` over the same persisted entries. The three list endpoints add the fields the client's inbox reads (`notificationType`, `author`, `timestamp`, `state: {pinned, revoked}`, `safeEmailXmlMetadataArguments`, `channels`, `attachments`), and the state PUT takes `{pinned, revoked}`. These operate on the same per-user notifications as GraphQL. `notifications-latest-operations.test.ts` routes all six inbox operations through the router dispatcher, checking acknowledgement additions, removals, revocation filtering on `/notifications/pinned/latest`, acknowledge-on-read against the created notification IDs, and persisted state in the `notifications` kv namespace; all six inbox operations have successful state or shared-memory traces.

## REST compatibility

- GET `/notifications/api/notifications/latest` returns the latest notification items (supporting polling).
- GET `/notifications/api/notifications/unread-count` counts unacknowledged entries.
- POST `/notifications/api/notifications/mark-read` accepts `{ ids: string[] }` and marks those entries as acknowledged.

these REST paths predate the browser investigation. the inbox itself uses GraphQL.

## verification and remaining gaps

run `bun scripts/notifications/verify.ts` with the server on port 5456. it checks the captured query contracts, populated and empty category filters, paging, acknowledgement and unknown identifiers, then opens the real app with headless Playwright. screenshots are written under `/tmp/notifications-evidence/`.

category filters send gql type names, and `gqlTypeByApiType` in `notifications.ts` maps api types to them. recipe types map to the `RECIPES_WORKFLOW_*` names the client asks for under its Recipes filter, so recipe runs from [recipes.md](recipes.md) list there.

the verified inbox screenshot at `/tmp/notifications-evidence/inbox.png` shows the three dataset names, dates and links. the Files category uses the backend filter. the captured client has no inbox create dialog, sort control or separate notification detail page. resource links open the dataset app.

the old branch reported a missing Settings shell. main now includes that shell. settings behavior was rechecked with headless Playwright: opening `/workspace/settings/notifications` renders the Platform notifications and Updates and news tabs, and flipping a toggle sends `POST /notifications/api/settings` with the delivery-mechanism boolean map the handler expects (e.g. `{"ignorePushTypesByDeliveryMechanism":{"WEBSOCKET":{"*":true}}}`). GET returns the full shape, POST adds and removes the listed types without clobbering other preferences, and the JSON file persists the result.

announcement creation, publishing and revocation are driven only by the `enableAnnouncementsV2` feature flag (`5a867861-27d1-45cb-9630-5d770618da63`, declared in `@foundry/shell-application` and `@foundry/workspace-banner-components`), which is off in the captured client. with the flag off the `announcementsEntry`, banner and management sidebar never render, so no create dialog, publish or revoke control exists and there is no client contract to serve. a Playwright pass of `/workspace/notifications` confirmed no announcement affordance appears. this is a client-flag limitation, not a backend gap. live notification delivery over SSE is implemented and can be triggered via `POST /notifications/api/trigger-live`.

## port verification

ported the missing work from `swarm/notifications` onto current main. `bun test server/test` passed all 300 tests, and `npx biome lint` passed for all six changed code and data files. headless Playwright on port 5456 verified the populated inbox, Files filter, dataset link and clipboard copy with no console errors or page exceptions. the API checks covered empty filters, paging, acknowledgement and unknown identifiers. `docs/todo.md` had no notifications-specific item to remove, and its shared branch merge item remains open for the other services.

## settings preferences

`GET /notifications/api/settings` returns `customSettings`, `ignorePushTypes`, `ignorePushTypesByDeliveryMechanism`, and `emailOff`. delivery mechanisms contain arrays of ignored notification types. `POST /settings` accepts boolean maps and adds or removes each type without replacing other preferences. preferences persist in `server/data/notification-settings.json`.

the Updates and news tab maps over `administratorCommunicationControls.disallowedCommunicationChannels: []`. settings toggles (e.g. global "In-platform" toggle sending `*`) properly update the JSON and persist.

## known unfixable client bugs

- a hover-only "Copy notification ID" button behavior that requires raw hover states for display.
- a `useHotkeys() was used outside of a <HotkeysProvider>` Blueprint console warning.
- a "GraphQL subscriptions are not supported over HTTP/1. Aborting the subscription." warning in environments lacking native HTTP/2.
- a "foundry.whats-new No release notes loaded" informational log that is not directly related to notifications data.

