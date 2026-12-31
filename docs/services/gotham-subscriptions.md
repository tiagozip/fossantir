# Gotham Inbox subscriptions

The public UK G-Cloud 14 pltcorp Gotham service definition, page 9, describes search feeds, object watches and geofence alerts. This is our own Gotham API, not a recovered bundle contract: the Gotham client is not in the shipped bundle corpus. The [Inbox flows reference note](../reference/footage/ref-gotham-inbox-flows.md) was read from the flows branch initially and is now included by merging that branch into this subscription branch.
The public UK G-Cloud 14 pltcorp Gotham service definition, page 9, describes search feeds, object watches and geofence alerts. This is our own Gotham API, not a recovered bundle contract: the Gotham client is not in the shipped bundle corpus. The reference note is `docs/reference/footage/ref-gotham-inbox-flows.md` on the Inbox flows branch (commit `c6317bd1f`); it is absent from this branch's starting snapshot.

## API and persistence

- `GET /gotham/api/v1/subscriptions` lists only the signed-in user's subscriptions.
- `POST /gotham/api/v1/subscriptions` creates one. Common fields are `alertType`, `title` (1–200 characters), and `enabled` (defaults to true).
- `PUT /gotham/api/v1/subscriptions/{id}` merges and validates changes. `DELETE` unsubscribes. Other users, including administrators, cannot address someone else's subscription.
- `GET /gotham/api/v1/inboxmessages` and `GET /gotham/api/v1/inboxmessages/{id}` return private immutable event snapshots. POST, PUT and DELETE are refused. Unsubscribing does not remove old messages.

Both kinds reuse `gotham_items`; no schema change or migration is needed. Session identity supplies `created_by`, not the request body. Read/starred/archived flags remain in the existing `notifications` kind, keyed by the immutable event's `key`.

Subscription shapes:

```json
{"alertType":"object","title":"Harbor watch","objectType":"airports","primaryKey":"SUB1"}
{"alertType":"search","title":"Harbor results","objectType":"airports","query":"harbor"}
{"alertType":"geofence","title":"Port boundary","polygon":[[-1,-1],[1,-1],[1,1],[-1,1]],"transition":"both","objectType":"airports"}
```

Geofences accept `enter`, `exit` or `both`; `objectType` is optional for fences, required for the other types. Coordinates are longitude/latitude pairs, 3–500 vertices, with finite geographic ranges and nonzero polygon area. Boundaries count as inside. Coordinates come from `lat`/`lon` or `latitude`/`longitude` properties. Search queries are case-insensitive substring matches within any raw property value, not arbitrary Object Explorer paths or a Conjure search AST.

## Evaluation

`server/lib/gotham-subscriptions.ts` registers with the existing `onObjectEdit` bus. Object actions, writeback and direct-write changes that emit this event can produce alerts. The evaluator uses before/after properties rather than polling or reconstructing current objects:

- object watch: actual property changes, including creation and deletion;
- search: a nonmatching before snapshot becomes a matching after snapshot;
- geofence: membership changes from outside to inside or inside to outside.

Creating a subscription does not replay existing objects. Disabled subscriptions do not emit. Each hit checks that the recipient is active and can read the underlying dataset. The subscription creator must also be able to read an explicitly selected object type's dataset.

Each edit receives an event UUID before it is queued. The stored message key and row id are `subscription:<subscriptionId>:<eventUUID>`. The same edit object evaluated again produces the same key; SQL `ON CONFLICT DO NOTHING` preserves the snapshot. Separate changes, including later repetition of the same transition, produce separate messages. Reads never regenerate messages or change their keys.

Messages contain `subscriptionId`, `alertType`, `transition`, `title`, `detail`, `from`, `feed`, `app`, `at`, `href`, `object: { type, pk }`, `before`, and `after`. Snapshots are raw property dictionaries or null for creation/deletion. `feed` and `from` are the subscription title at delivery time. `transition` is `create`/`modify`/`delete`, `match`, or `enter`/`exit`. Links open Dossier objects or select the matching object in Gaia. Detail renderers must use these immutable snapshots, not substitute the current object.

## Client integration

`web/gotham/subscribe.tsx` handles loading, retry, subscribe/unsubscribe, pending writes and error display. Identity-keyed controls prevent a late result for a previously selected object from replacing the current selection's subscription. Browser exposes the control on ontology-backed documents. Gaia exposes it beside polygon annotations and snapshots the drawn polygon; subscriptions outlive map/annotation removal.

Inbox `loadNotes` reads stored events as a fourth category, preserves the event detail fields, and merges the existing notification flags by key. Default channels distinguish object watches, search feeds and geofence alerts. No Inbox CSS, keyboard handlers, context menus or mute handlers are changed. The Inbox flows branch is merged here: keyboard triage, context menus, mute, queued per-key notification writes, custom feed channels and target-app deep links coexist with the alert-type default groups. Subscription feeds participate in mute and custom channel operations exactly like the existing derived feeds.
Inbox `loadNotes` reads stored events as a fourth category, preserves the event detail fields, and merges the existing notification flags by key. Default channels distinguish object watches, search feeds and geofence alerts. `web/gotham/inbox-watch.tsx` renders changed properties from each immutable snapshot and groups the recipient's stored events for that object in History, including archived events and events from different subscriptions. History is alert history, not a complete ontology audit trail. Linked objects are fetched as current data, not historical snapshots, with at most 200 objects per link type. Transient errors can be retried; deleted or missing objects leave the snapshots readable. Integration must preserve newer Inbox flow handlers and custom channel mapping when merging `loadNotes` and the default groups.

Explorer's owner is integrating a simple-query Subscribe control beside Save, only for nonempty `query` and `path.length === 0`. That hunk is intentionally not duplicated here. The shared component accepts `{ alertType: "search", objectType, query }` and a title.

## Verification and limits

`server/test/gotham-subscriptions.test.ts`: four tests, 54 assertions using an isolated PostgreSQL database. Real HTTP actions create/modify objects; assertions cover private visibility, stable keys, retained archived/starred/read state after unsubscribe, search result transitions, geofence enter/exit, disabled/invalid subscriptions and forged inputs. Chromium subscribes in Browser, renders the real alert in Inbox, mutes/unmutes that subscription feed, moves it into a custom channel, and subscribes/unsubscribes to a saved Gaia polygon through the real API. The merged `gotham-inbox-flows.test.ts` also passes all seven Chromium tests; the combined run passes 11 tests and 88 assertions.

Run with `bun test --timeout 60000 server/test/gotham-subscriptions.test.ts`. The full Gotham frontend bundle also builds successfully.
`server/test/gotham-subscriptions.test.ts`: four tests, 52 assertions using an isolated PostgreSQL database. Real HTTP actions create/modify objects; assertions cover private visibility, stable keys, retained archived/starred/read state after unsubscribe, search result transitions, geofence enter/exit, disabled/invalid subscriptions and forged inputs. Chromium subscribes in Browser, renders the real alert in Inbox, and subscribes/unsubscribes to a saved Gaia polygon through the real API.

`server/test/gotham-inbox-watch.test.ts` covers real HTTP object modifications, private stored alerts, archived history, immutable snapshot values after later edits, real linked objects, retry, object deletion and historical rendering after deletion. It runs Chromium against a separate test database. Set `INBOX_WATCH_SCREENSHOT` to a fresh path to capture the populated modified-alert state. For paired same-event CSS comparisons, also set `INBOX_WATCH_CSS` to a stylesheet path and `INBOX_WATCH_STYLED_SCREENSHOT` to a second fresh image path; the test captures the baseline first, injects only that stylesheet into the mounted page, then captures the styled state without changing production files.

Run with `bun test --timeout 60000 server/test/gotham-subscriptions.test.ts server/test/gotham-inbox-watch.test.ts`. The full Gotham frontend bundle also builds successfully.

The edit bus is process-local, not a durable outbox: crashes, failed delivery or dataset transaction changes that do not emit object edits are not replayed. Live map feeds do not emit ontology object edits. Dateline-crossing/spherical polygons, compound saved searches, external producer API, notification delivery across multiple server processes and subscription management after deleting the originating map are follow-up work. Historical delivered snapshots stay visible to their recipient after subsequent permission changes, like retained Inbox messages.

The public reference gives behavior, not matching open subscribe controls. Pixel comparisons for these new controls are N/A, not claimed as 1:1. No tracer command was specified by the task; the real HTTP write/read and Chromium assertions above are the state/compute verification.

## Object watch thumbnails

Inbox rows for object watch alerts show a 16 × 16 picture of the watched object in place of the eye icon when the object itself carries raster media. G-Cloud 14 p9 xref88 shows such a photograph. No image is copied from that still and nothing is generated.

- source: when an object watch fires, `thumbnailSource` in `server/lib/gotham-inbox-thumbnail.ts` scans the post-edit row (or the pre-edit row on delete) for a cell of the form `mediaset:<mediaSetRid>/<mediaItemRid>`, the same cell convention the vulcan `mediaReference` uses. It qualifies only when that item exists in the media set, its mime type is png, jpeg, gif, webp or bmp, and the alert owner holds `mio:read-media-set` on the set. The first qualifying property is recorded on the stored alert as `thumbnail: { property }`. The alert stores the property name, not the media bytes or rid.
- read: `GET /gotham/api/v1/inboxmessages/<id>/thumbnail` re-resolves the media from the alert's own recorded snapshot, re-checks the owner's read permission, centre-crops to a square and returns a 32 × 32 PNG (2x for the 16 px slot). It answers 404 to anyone but the alert owner, when the media was deleted, when permission was withdrawn, or when the alert has no thumbnail. Historical alerts therefore stop showing the picture once the media or access is gone.
- render: `web/gotham/inbox.tsx` `NoteIcon` renders `img.gx-ib-thumb` in the row and in the detail From line, and falls back to the existing eye icon when the alert has no thumbnail or the image request fails.
- tests: `server/test/gotham-inbox-thumbnail.test.ts` (3 tests): real HTTP object edits, media upload, no thumbnail for plain rows and non-image media, 32 px crop pixel check, owner privacy, deletion giving 404, and Chromium checks for the 16 px image, the fallback icon and the 404 fallback.

Limits: the cell must use the `mediaset:` convention, so dataset-file references and attachment properties are not used. Only object watches get thumbnails, not search or geofence alerts. The picture shows the current media for the recorded property, not a historical snapshot, since media bytes are not copied into the alert. There is no tracer command for this, the HTTP and Chromium assertions are the state check. Pixel parity with xref88 is N/A: the pictured photo differs from any local media.
