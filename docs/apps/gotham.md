# Gotham-style apps

pltcorp Gotham's web client is not in the bundle corpus and cannot be captured legitimately, so the Gotham apps are our own implementation. It is original code built on Blueprint 6 in dark mode. It ships no pltcorp assets, logos or artwork. The research behind this choice is in [gotham.md](../guides/gotham.md).

With the product set to Gotham or Maven, open `http://localhost:5173/workspace/gaiaHomeApp` after signing in. Each app has a workspace path taken from the pltcorp workspace app registry, listed in [Routes](#routes). `/gotham/assets/*` and `/gotham/api/*` stay where they were, and `/gotham/<app>` no longer serves anything.

## Layout

- `server/services/gotham.ts` exports `gothamWorkspacePage`, which `server/index.ts` calls for `/workspace/<path>` to serve the HTML shell, builds `web/gotham/main.tsx` with `Bun.build` on first request, and serves the bundle at `/gotham/assets/app.js` and `/gotham/assets/app.css`. The css is Blueprint's `blueprint.css` followed by `web/gotham/gotham.css`. Set `FOSSANTIR_GOTHAM_REBUILD=1` to rebuild on every request while developing.
- `web/gotham/` holds the frontend. Icons are Blueprint icon paths rendered as inline svg, loaded with the static `allPaths` loader because the iife build cannot split chunks.
- Object data comes from the public Ontology API v2 under `/api/v2/ontologies/fossantir`: object types, object lists, single objects, outgoing link types and linked objects. The apps add no ontology endpoints of their own.
- Saved items go to `/gotham/api/v1/<kind>` with `GET`, `POST`, `PUT /{id}` and `DELETE /{id}`. File-like kinds are Compass resources, see "Compass resources" below. The kinds are maps, graphs, dossiers, boards, documents, sheets, decks, channels, messages, notifications, rooms, shipments, detections, clips, video detections and settings. Items live in the postgres table `gotham_items` (kind, id, data jsonb). `PUT` merges the body into the stored item. Each item has `id`, `createdAt` and `updatedAt`. Json files left in `FOSSANTIR_GOTHAM_STATE` by older versions are imported on first use and renamed to `.imported`.
- Every `/gotham/api` route needs a session or token and returns 401 otherwise. The handlers live in `server/lib/gotham-store.ts`.

Blueprint buttons click when Enter or space is released, and some popover targets open on every repeated keydown. A menu that closes while the key is still held would open again as soon as focus returned to its button. `web/gotham/key-release.ts` prevents that for every app. It remembers which element saw the press, then ignores repeats and releases that land on a different button, link, tab or menu item. Escape cancels a held press. `web/gotham/ui.tsx` imports it, so an app mounted on its own in a test has it too. The guard blocks the click and lets the `keyup` event through, because `menu-exit.ts` and several apps listen for it.

## Compass resources

Maps, graphs, dossiers, boards, documents, sheets, decks, rooms, LogX boards, Maverick detection reviews and video clips are Compass resources, the way Gotham artifacts sit in projects when pltcorp Foundry runs with Athena. Channels, messages, notifications, prefs and settings stay internal and never show in Compass.

| kind | resource type | opens at |
| --- | --- | --- |
| maps | `gaia-map` | `/workspace/gaiaHomeApp?map={rid}` |
| graphs | `otgraph-otgraph` | `/workspace/graph?graph={rid}` |
| dossiers | `dossier` | `/workspace/dossier?dossier={rid}` |
| boards | `workbench-board` | `/workspace/targetWorkbench?board={rid}` |
| documents | `document` | `/workspace/browser?document={rid}` |
| sheets | `sheet` | `/workspace/sheets?sheet={rid}` |
| decks | `deck` | `/workspace/slidesHomeApp?deck={rid}` |
| rooms | `war-room` | `/workspace/operation?room={rid}` |
| shipments | `logx-board` | `/workspace/logx?plan={rid}` |
| detections | `maverick-review` | `/workspace/maverick?review={rid}` |
| clips | `fmv-clip` | `/workspace/fmv-player?clip={rid}` |
| simulations | `satellite-simulation` | `/workspace/satellites?simulation={rid}` |
| sources | `gotham-live-source` | `/workspace/gaiaHomeApp?source={rid}` |

- Rids look like `ri.gotham-artifact.0-0.gaia-map.<uuid>`. The corpus uses the `gotham-artifact` service with `<n>-<n>` instances and types such as `gaia-map`, `otgraph-otgraph`, `workbench-board` and `document`, for example `ri.gotham-artifact.0-1.gaia-map.a1A2bcD3e45fg6h7ij`. The other type names are ours.
- `server/lib/gotham-kinds.ts` holds the table above. The open url, the type label and the icon reach Compass as `default` actions appended to `/compass/api/registry/actions`, which is how the client picks both for any resource type. The compass bundle has no `gotham-artifact-*` svgs, so the icons reuse Foundry ones such as `pt-svg-icon-vortex-map`.
- The resource in `server/lib/store.ts` owns the name, parent and trash state. `gotham_items` keeps the payload with the rid as its `id`. Reads put the resource name into the title field (`name` for boards, `title` for the rest) and add `rid`, `parentRid` and `inTrash`.
- `POST` takes an optional `parentRid` and defaults to the Home folder, `ri.compass.main.folder.home`. It needs edit access on that folder. A title in a `POST` or `PUT` renames the resource, and a taken name gets a ` (2)` suffix. `PUT` moves the item when the body has `moveTo`. `parentRid` in a `PUT` body is ignored, because apps send back stale copies of the item.
- `DELETE` moves the item to the Compass trash, and `/compass/api/batch/trash/restore` brings it back. Trashed items return 404 and drop out of lists.
- Reads need `compass:read-resource`, writes need `compass:write-resource` and `DELETE` needs `compass:delete`, all checked with `authorize` from `server/lib/access.ts`. Grants made in the Compass sharing dialog apply right away. Without a grant on the item or a folder above it, the usual permissive defaults apply.
- Migration 227 copied every existing file-like row into `resources` under Home, named from its title with ` (2)` style suffixes for duplicates, and rewrote the row ids to rids. Json files that older versions left in `FOSSANTIR_GOTHAM_STATE` get the same treatment on import.

The top bar shows the Compass path of the open item as links into Compass, followed by the title. Clicking the title edits it in place and renames the resource through `POST /compass/api/resources/{rid}/name`. The caret menu has "Save to…" and "Move…", which open a folder picker that browses `/compass/api/folders/{rid}/children`, and "Open…", which searches `/compass/api/search` for the current app's type. Apps join in with one call, `useArtifactFile(kind, rid, onOpen, onRename)` from `web/gotham/files.tsx`. It tells the bar what is open, keeps `?<param>=<rid>` in the url, and loads the item when the url names one. "Save to…" on an unsaved item sets a one-shot `parentRid` for the next `saved.create` and runs the app's save command. On a saved item it moves the item and then saves. Slides creates a deck when the save command runs with no deck open, so "Save to…" works before the first deck exists.

Each sheet is its own file and stores the `objectType` it triages and the `statuses` it has set. Picking an object type in the sidebar while a saved sheet is open starts a new unsaved sheet of that type, and the first save creates it, so one type can have many sheets. Opening `?sheet={rid}` loads the sheet with its type and statuses. Migration 228 copies a legacy `type` field into `objectType` and gives sheets without `statuses` an empty map, and the json import does the same for old state files.

Slides takes objects from other apps in three ways. Objects sent with `sendTo` (the shared `gotham.workspace` payload that Sheets and others write) land as object slides after the current slide once a deck is open, and refs that fail to load stay in the payload for a retry. An object link dragged from Dossier, Browser or War Room onto the preview inserts the same slide. Right-clicking an outline row, thumbnail or preview frame opens Duplicate, Move up, Move down and Delete, and the outline and thumbnail rows take arrows, Home, End, Alt with an arrow to reorder, Delete and ctrl or cmd+D. Slides also supports reusable conditional templates (`slide.template.definition` and `slide.template.values` in `web/gotham/slides-template.ts` and `web/gotham/slides-conditional.tsx`): sections and fields can depend on `when` conditions, retain hidden answers when toggled, auto-populate from linked object properties via `source`, compute completion over visible required fields, render in the outline, preview and presentation view, and export visible resolved values to PPTX and PDF. See [the Slides flows note](../reference/footage/ref-gotham-slides-flows.md).

Sheets rows select by clicking the row, shift-click for a range, ctrl or cmd click to toggle one, ctrl or cmd+A for all and Escape to clear. Up and Down move the focused row, Space toggles it and Enter opens it in the dossier. Double-clicking a row and ctrl or cmd+C on the selection do the same as the Open in dossier and Copy menu items. Each column header has a caret menu with Sort ascending, Sort descending, Move left, Move right, Hide column and Configure columns. Property headers can also be dragged onto another property header to reorder them, while Status and Title remain fixed. The sheet stores the hidden columns and column order as `hiddenColumns` and `columnOrder`. The row menu also has Copy, which puts the rows on the clipboard as tab-separated text, and Export to CSV for the selection or every row that passes the filters. Right-clicking a row opens a menu that acts on the selection if the row is in it, with the statuses, Open in dossier, Send to graph and Send to map. Keys 1 to 4 set the status of the selection unless an input has focus. The logic is in `web/gotham/sheets-select.ts`, see [the Sheets flows note](../reference/footage/ref-gotham-sheets-flows.md).

Compass search, folder listings, `/compass/api/all-resources`, the Compass favorites search, `/foundry-search/api/compass/v0/search` and `v2/search`, and unified search only list a resource when the user can read it. `readabilityFor` in `server/lib/access.ts` runs the same role check as `authorize` with `compass:read-resource`, so a resource with grants that leave the user out is hidden even when authz is not enforced. Folders and projects only need `compass:discover`. This applies to every resource type, not only Gotham kinds, because datasets and other files leaked the same way.

A LogX board (`shipments`) stores `stages`, a map from order id to `{ stage, deliveredAt }` for every order moved off its default stage. Moving a card with no board open creates "LogX board" in Home on the first move. A detection review (`detections`) stores `images`, a map from image id to the `{ id, label, status }` of each reviewed box, and is created the same way on the first confirm or dismiss. A video clip (`clips`) stores `sourceId`, `start`, `end`, an optional `object` link and `annotations`, a list of `{ id, t, text, by, status, object }` observations. Civilian detector samples are additive `videodetections` items with `{ sourceId, timestamp, count, label? }`; the FMV timeline queries its source and inclusive recording range, sums counts into 96 bins and scales bar heights to that result's peak. Invalid timestamps and counts outside the positive integer range 1–1,000,000,000 are rejected. Empty sources therefore show an empty density series rather than seeded illustration. Tagging an observation with no clip open creates a clip for the whole source, and Mark in and Mark out create a new clip for that range with the observations inside it. Migration 230 folds the old per-row items into files: every legacy shipment row into one "LogX board", every detection row into one "Detection review", each legacy clip row into a clip with the annotations in its range, and the remaining annotations into one "Notes on <source>" clip per source. The Compass icons reuse the `machinery`, `image` and `mio-media-set` resource icons, because the `gotham-maverick` and `gotham-fmv` names in the bundle don't render as row icons. `server/test/gotham-ops-files.test.ts` covers create, the Compass listing, the registry action, merge on `PUT`, rename and trash for all three.

`server/test/gotham-compass.test.ts` covers create, the Compass listing and search, rename both ways, move, trash, restore, a user without a grant getting 403, and search and listings hiding a board and a dataset from a user without a grant.

## Creating and adding things

Every app that makes a file uses the same rules, so a new map, graph or dossier behaves the same way.

- **File > New <noun>** is the one create action, with the noun the file is called: New map, New graph, New dossier, New board, New sheet, New deck, New room and New channel. The shell builds it from `createNouns` in `web/gotham/main.tsx` and sends the `new` command, which each app handles with `useCommands`. Apps with a home or an empty screen also show a primary button with the same label there. Apps that don't make files, such as Inbox, Satellites and Settings, have no New item.
- A new file opens straight away with its title selected for typing. `focusTitle()` in `web/gotham/files.tsx` focuses the title in the top bar once the menu has closed. War Room and Chat ask for the name first, in a dialog or an inline field that has focus.
- Objects open as a profile, separate from the document reader. `web/gotham/browser-profile.tsx` loads the object, its type and every outgoing link type from the ontology API, then shows Overview, Properties, Links, Media (only when the object has image values) and the still-working Document and Tags tabs. Properties and Media render as soon as the object loads, while Links show a spinner until the link pages arrive. Properties follow the type's declared order and display names. Links group by link type, collapse per group and open the linked object's own profile. Each group loads one page of 50. A trailing `+` marks groups with more, and Load more on the Links tab fetches the next page by its token. Media come from image URL or data URL property values, and the first one becomes the header avatar. Source-less saved documents keep the original Overview, Document, Links and Tags tabs. Tagging a source object still saves a document row and annotations.
- New pushes a browser history entry, so Back returns to the file you had open and Forward returns to the new one.
- "Add …" puts something into the open file: Add layer, Add objects, Add card, Add text slide and Add object slide. Adding selects what was added.
- An empty screen says what belongs there and offers one action, which is the New or Add action for that screen.
- Opening, saving and going home live in the File menu: Open…, Save, and for Gaia, Save as new map and Gaia home. Recent files are on Gaia home and in the shell's recent activity menu, not in side panels.

Where the create and add actions are in each app:

| App | Create | Add into the open file |
| --- | --- | --- |
| Gaia | File > New map, New map on Gaia home | Add layer and Search for objects at the top of Map layers, Create object and Draw annotation on the map toolbar, the same three in the Map menu |
| Graph | File > New graph | Add objects in the canvas search box, on the empty canvas and in the Selection menu |
| Dossier | File > New dossier, New dossier on the dossier list with a caret for templates | mentions and object links in the editor |
| Slides | File > New deck, New deck in the deck switcher and the empty screen | Add text slide, Add object slide |
| Sheets | File > New sheet, New sheet in the sheet header | rows come from the object type |
| Workbench | File > New board | Add card in the toolbar and the empty board, which searches objects in place |
| War Room | File > New room, New room in the room switcher and the empty screen | Add a task |
| Chat | File > New channel, the plus beside Channels and the empty screen | messages |

On a saved Gaia map, choose **Start Follow Along** and share the session code with someone who can read the same map. They enter the code and choose **Join**. The leader can select a participant and choose **Hand off** before leaving to keep the session running. See [Follow Along](../services/gotham-gaia-follow-along.md) for reconnect and access behavior.

Gaia's timeline toggle is the clock button in the status bar and the Map menu. Aircraft altitude is in the Map menu. The old Tools tab and its saved map list are gone. Save progress and save errors show in the status bar.

### Data sources

Every object type layer in Gaia's Map layers and Data sources tabs, and every object type in Graph's Layers helper, has a database button. It opens the backing object type and dataset with links to edit the object type in Ontology Manager at `/workspace/ontology/object-type/<apiName>/overview` and to open the dataset at `/workspace/data-integration/dataset/preview/<rid>/master`. The lookup uses `POST /ontology-metadata/api/ontology/search/v0/objectTypes` for the dataset rid and `GET /compass/api/resources/{rid}` for its name and path. The component is `web/gotham/data-source.tsx`.

`server/test/gotham-create-flows.test.ts` covers New map from the File menu on a saved map, from Gaia home and from the home File menu, including history and the focused title, plus each app's create action, Graph's empty canvas, Workbench's Add card and the data source links in Gaia and Graph.

## Users, groups and permissions

The apps use the real user and group directory from `server/lib/accounts.ts`, the same one Control Panel manages. There is no separate Gotham user store.

| route | what it does |
| --- | --- |
| `GET /gotham/api/users?q=&limit=` | searches active users by username, display name and email. Exact matches rank first, then prefixes, then word prefixes, then substrings. `limit` defaults to 20 and caps at 200 |
| `GET /gotham/api/users/me` | the signed-in user with `initials` and `isAdmin` |
| `POST /gotham/api/users/resolve` | takes `{ keys }`, up to 500 ids, usernames or emails, and returns `{ data: { key: person } }`. Disabled users still resolve, with `active: false`, so old authors keep their names |
| `GET /gotham/api/groups?q=&limit=` | groups whose name or description matches, each with its active members |
| `GET`, `PUT /gotham/api/users/me/prefs` | per-user `stars` (top bar favorites), `favorites` (Object Explorer types), `muted`, `seen` and `emoji` (Chat), and `feedChannels` (Inbox). Stored as `gotham_items` rows of kind `prefs`, keyed by user id |
| `GET`, `POST /gotham/api/presence` | `POST { room }` marks you present, and both return who was seen in the last 45 seconds. Chat pings the `chat` room every 20 seconds. This is in memory only |

Saved items record `createdBy` and `updatedBy` from the session in two columns added by migration 226, and the server drops those fields from request bodies. On create the server sets `owner` to the creator, or `author` for messages, and later writes can't change either. New War Room log entries get `author`, Browser annotations get `by`, and new Workbench card log entries get `by`, all from the session. Entries that already exist keep their stored value.

Visibility and permissions:

- Inbox state (`notifications`) is per user. Each person only sees and changes their own read, starred and archived flags.
- A private channel is visible to its creator and its members. A DM (`kind: "dm"`) is visible only to its members, and the creator is always added. Messages follow their channel, and posting to a channel you can't see returns 403.
- Only a message's author or an admin can edit or delete it. Compass role grants decide who can read, change and trash file-like items. Other items can be deleted by their creator or an admin, and items from before migration 226 have no creator, so anyone can delete them.
- Writes count against the `pgWrite` rate limit bucket per user. Reads use the global `read` bucket.

The shared preferences client retries after failed GETs and PUTs instead of caching failed results. A failed GET still resolves to `{ stars: [], favorites: [], muted: [], seen: {} }` for its current callers; a failed PUT still rejects. Cache invalidation checks promise identity so an older overlapping failure cannot discard a newer cached write. These fallbacks are not an authoritative server read for read/merge/write operations.

On the client, `web/gotham/api.ts` has `fetchMe`, `searchPeople`, `searchGroups`, a batched `resolvePeople` cache and `prefs`. `web/gotham/ui.tsx` has `useMe`, `usePeople`, `PersonAvatar`, `UserPicker` (a Blueprint `Suggest` for one person) and `UsersInput` (a `MultiSelect` for people, where picking a group adds all its members). Both pickers search the server as you type and work from the keyboard.

Where the apps use real users:

- Chat: message authors are user ids shown by display name, `@` suggests people before objects, "New direct message" picks a person and reuses an existing DM, "Edit members" uses `UsersInput`, unread counts and muting are per user, and DM rows show a green dot when the other person is online.
- Workbench: the assignee is a user id picked with `UserPicker`. New boards start unassigned, and the old placeholder initials GR, AV, MK and TS load as unassigned.
- War Room: task owners are picked with `UserPicker`, rooms have members, and charts, facets and the log show display names.
- Inbox: "Assigned" matches the Workbench assignee against your id, and "Mentions" matches user mentions of you and DMs sent to you. "Shared with me" only lists items someone else owns. Muted feeds are stored per user in prefs `muted` as `inbox:<feed>`, and they drop out of the combined views and unread counts. Feeds moved into user channels are stored in prefs `feedChannels` as `{ feed: channel }`. Keyboard triage, the context menus and archive behaviour are in [ref-gotham-inbox-flows](../reference/footage/ref-gotham-inbox-flows.md).
- Sheets shows who triaged last, and Browser shows who edited the document and who made each annotation.

## Inbox subscriptions

Object watch, simple search and polygon geofence subscriptions are private `subscriptions` rows. The existing ontology edit bus evaluates before/after snapshots and stores immutable `inboxmessages` only for subscribed users; existing `notifications` rows retain read, starred and archived state by stable event key. Browser exposes object watches on ontology-backed documents, Gaia exposes subscriptions beside drawn polygons, and Inbox groups those alerts by type. See [Gotham subscriptions](../services/gotham-subscriptions.md) for the API, event fields, tested behavior and limitations. The Object Explorer owner is integrating the shared Subscribe control for nonempty simple searches without path filters.
Object watch, simple search and polygon geofence subscriptions are private `subscriptions` rows. The existing ontology edit bus evaluates before/after snapshots and stores immutable `inboxmessages` only for subscribed users; existing `notifications` rows retain read, starred and archived state by stable event key. Browser exposes object watches on ontology-backed documents, Gaia exposes subscriptions beside drawn polygons, and Inbox groups those alerts by type. The selected alert shows watched-object metadata, a property diff computed from its immutable `before` and `after`, all retained events for that object (including archived alerts) under History, and current linked objects under Linked objects. A deleted object keeps the historical snapshot but cannot be reopened or queried for links. Linked object requests have retry for transient failures and a missing-object state. See [Gotham subscriptions](../services/gotham-subscriptions.md) for the API, event fields, tested behavior and limitations. The Object Explorer owner is integrating the shared Subscribe control for nonempty simple searches without path filters.

## Chat

Chat lives in `web/gotham/chat.tsx`, with message rendering and link previews in `web/gotham/chat-text.tsx` and the emoji picker in `web/gotham/emoji-picker.tsx`. The server side is `server/lib/gotham-chat.ts`, which `gothamApi` in `server/lib/gotham-store.ts` calls before its generic `/v1/{kind}` handler. `server/test/gotham-chat.test.ts` covers it.

| route | what it does |
| --- | --- |
| `POST /gotham/api/v1/messages` | creates a message. The server sets `author`, drops `reactions` and `pinned`, refuses archived channels, and checks that `parentId` and `replyTo` point at a message in the same channel. A `parentId` on a reply is rewritten to the thread root |
| `PUT /gotham/api/v1/messages/{id}` | edits `text`, `mentions` and `files`, author only, and sets `editedAt` |
| `DELETE /gotham/api/v1/messages/{id}` | author or admin. It also deletes the thread replies |
| `POST /gotham/api/chat/messages/{id}/reactions` | `{ emoji, on? }` toggles your reaction. Stored on the message as `reactions: { emoji: [userId] }`, serialized per message so concurrent clicks don't lose updates |
| `POST /gotham/api/chat/messages/{id}/pin` | `{ pinned }`, any channel member. Stores `pinnedBy` and `pinnedAt` |
| `GET`, `POST /gotham/api/chat/typing` | `POST { channel }` marks you typing for 6 seconds and pushes it to the channel, `GET ?channel=` returns the others. Typing state is in memory and is cleared when you send a message |
| `POST /gotham/api/chat/files?channel=&name=` | stores the raw request body as an attachment in `gotham_chat_files` and returns `{ id, name, type, size }`. Members only, not on archived channels, 8 MB cap, 413 above it |
| `GET /gotham/api/chat/search?q=&limit=` | case-insensitive substring search over channel names and message text across every channel the caller can read (same visibility as reading: public channels, channels they created or belong to, own DMs; never other people's private channels or DMs). Returns `{ query, channels, messages }` with each message carrying `channelName`. `%` and `_` match literally, membership events are skipped, `limit` defaults to 25 and caps at 50, 400 for an empty query or one over 200 characters. The Multi-view sidebar's Search Chat input calls it and opens the hit's channel and message |
| `GET /gotham/api/chat/files/{id}` | the attachment bytes, for members of its channel only, 404 for anyone else. Raster images are served inline and everything else as a download, with `nosniff` and a sandboxed CSP |
| `GET /gotham/ws/chat` | the push websocket, see below |
| `GET /gotham/api/unfurl?url=` | title, description, `og:image` and site name of an http(s) page, or `null`. Every hop resolves DNS and refuses loopback, private, link-local and multicast addresses, `localhost` and `.local`/`.internal` names, credentials in the url and ports other than 80, 443, 8080 and 8443. The request then goes to the exact address that passed the check, with the `Host` header and TLS server name set to the original hostname, so a host that rebinds DNS between the check and the fetch can't redirect it. Up to 3 redirects, a 5 second timeout and a 512 KB body cap. Results, `null` included, are cached in the `gotham_unfurl_cache` table for an hour, and misses go through the `external` rate limit bucket |
| `GET /gotham/assets/emoji.json` | the emoji dataset, loaded only when a picker opens |

Every route checks channel visibility first, so a private channel's messages, reactions, pins, typing state and files return 404 to non-members.

Messages carry attachments as `files: [{ id, name, type, size }]`. The client uploads each file first and sends only the ids. The server looks the ids up again, refuses ones that belong to another channel, and fills in name, type and size from the stored row. Deleting a message deletes its files, an edit deletes files it drops, and deleting a channel deletes all of its files. Migration `231_gotham_chat_files_and_unfurls.sql` moved the old base64 data-url attachments out of message rows into `gotham_chat_files`, and the legacy JSON state import does the same for messages it loads later.

Changing a channel's `members` through `PUT /gotham/api/v1/channels/{id}` posts membership events as messages with empty `text`, `system` and `subject`. Each added person gets `invited` authored by the actor followed by `joined` authored by the new member. An actor who removes themselves gets `left`. Removing someone else, other channel edits and DMs post nothing. The message API never sets `system`, and system messages can't be edited. Chat shows them as one-line rows without message actions, and they don't count as unread. The sequence comes from the official Europa Chat demo, see [ref-gotham-chat-flows](../reference/footage/ref-gotham-chat-flows.md).

The push channel is a websocket at `/gotham/ws/chat`. It goes through the normal auth gate, so it needs a session cookie or token, and a cross-site upgrade is refused like any other cookie request. Every 30 seconds the server checks each socket's session again and closes the socket with code 4001 when the session is gone. The server sends JSON events, and each one goes only to sockets whose user can read the channel:

| event | when |
| --- | --- |
| `ready` | the socket is registered. The client reloads messages and channels so it doesn't miss anything from before the connection |
| `message` | a message was created, edited, reacted to, pinned or unpinned. Carries the full message |
| `delete` | `{ channel, ids }`, a message and its thread replies were deleted |
| `channel` | a channel was created or changed. Carries the channel |
| `channel-removed` | `{ id }`, the channel was deleted, or a membership change means you can't see it anymore |
| `typing` | `{ channel, user, ms }`, at most once every 1.5 seconds per user |

The client sends `{ type: "typing", channel }` over the socket instead of the typing POST. When the socket closes, chat goes back to polling messages every 4 seconds and typing every 2.5 seconds, and it reconnects with a backoff from 2 to 30 seconds. Polling stops again once a socket is ready. The sockets live in one server process, so several server processes behind a load balancer would need a shared bus such as Postgres `LISTEN`/`NOTIFY` before they push to each other's clients.

- `web/gotham/emoji.json` is 1898 emoji generated from `emojibase-data` 15.3.2 (`en/data.json` plus the emojibase shortcodes), about 155 KB raw and 45 KB gzipped. Each row is `[emoji, name, group, search keys, skins?]`, with `skins` holding the five tone variants. Group 2, the skin tone components, is left out. Recent emoji and the skin tone are stored per user in prefs as `emoji: { recent, skin }`.
- Messages render a small markdown subset: `**bold**`, `*italic*` or `_italic_`, inline code and fenced code blocks. Bare URLs are linked. Links to the app's own origin open in place, `dossier?object=type/pk` links show the object card, other Gotham links show an "Open in" card, image URLs render inline and other links go through unfurl.
- Unread state is the `seen` pref. "Mark unread" sets it to just before the message, which brings back the badge and the "New" line.
- Drafts are kept per channel and per thread in `localStorage` under `gotham.chat.draft.`.

## Public links

The Share menu has an "Anyone with the link can view" switch for every saved artifact except live sources. It publishes a frozen snapshot at `/s/<token>` that opens without signing in, with an expiry from 1 day to 1 year, a republish action and a "New link" action that replaces the token. An admin turns the feature on from the Product page, and turning it off stops every link. Endpoints, the snapshot model and the tables are in [gotham-public-links.md](../services/gotham-public-links.md).

## Dossier

A dossier is a Compass file of type `dossier`, and you can make as many as you like. Each one stores `content`, a list of blocks, and `objects`, the object references it links, written as `type/pk`. A dossier can link no objects or many, and many dossiers can link the same object.

- Blocks are `{ type, spans }` with `type` one of `h1`, `h2`, `h3`, `p`, `ul` and `ol`. A span is either `{ text, href?, bold?, italic?, underline?, strike? }` or an object mention `{ object, label }`. Pasting an HTTP(S) link preserves its URL on save and reopen; other URL schemes become plain text. Links open in a separate tab. Word exports preserve safe HTTP(S) links as clickable hyperlinks; PDF exports currently contain only the link label. `server/lib/gotham-dossier.ts` cleans every write: unknown block types, unknown span fields and bad object references are dropped, and `objects` is deduplicated and capped at 500.
- Blocks are `{ type, spans }` with `type` one of `h1`, `h2`, `h3`, `p`, `ul` and `ol`. A span is either `{ text, href?, bold?, italic?, underline?, strike? }` or an object mention `{ object, label }`. Pasting an HTTP(S) link or adding one to selected text from the toolbar preserves its URL on save and reopen; other URL schemes become plain text. Links open in a separate tab. Word exports preserve safe HTTP(S) hyperlinks, while PDF exports contain the link label without a clickable destination. `server/lib/gotham-dossier.ts` cleans every write: unknown block types, unknown span fields and bad object references are dropped, and `objects` is deduplicated and capped at 500.
- Blocks are `{ type, spans }` with `type` one of `h1`, `h2`, `h3`, `p`, `ul` and `ol`. A span is either `{ text, href?, bold?, italic?, underline?, strike? }` or an object mention `{ object, label }`. Pasting an HTTP(S) link preserves its URL on save and reopen; other URL schemes become plain text. Links open in a separate tab. Word and PDF exports preserve safe HTTP(S) evidence links as clickable hyperlinks, including wrapped labels. `server/lib/gotham-dossier.ts` cleans every write: unknown block types, unknown span fields and bad object references are dropped, and `objects` is deduplicated and capped at 500.
- `/workspace/dossier` lists the dossiers, newest first, with a filter and a "New dossier" button. `?dossier={rid}` opens the editor through `useArtifactFile`. `?object=type/pk` shows the object profile, which is where every other app's "Open dossier" links land, and its Dossiers card lists the dossiers that link the object and creates a new one linked to it. Home also lists saved templates in a Templates section, so they can be reopened, edited and trashed; "New dossier" > From template… copies one into a new report.
- The editor is a `contentEditable` page with an outline of the headings on the left, a toolbar with undo, redo, the text style, bold, italic, underline, strikethrough, text and highlight color, both list types, links and "Insert", which searches objects and drops in a mention chip, or links another dossier. A dossier link opens that report in place, and hovering or focusing it previews the target title and opening text. Insert can also attach a saved map, graph or slide deck as an in-place link; dropping a dossier URL into the editor inserts the same link at the drop point. Mentioning an object links it. Mention chips are focusable, and Enter or Space opens the object profile. In a template, Insert also offers Placeholder: a highlighted span (`placeholder: true` on the text span) that is selected on click and turns into ordinary text once typed over. The "Linked objects" button opens a side panel that links or unlinks objects without mentioning them. Edits save 600 ms after the last keystroke.
- Older dossiers were one per object with plain `notes`. Migration 229 rewrites them to `objects: [object]` and one paragraph per blank-line-separated block of notes, and `upgradeDossier` does the same for `dossiers.json` files imported from `FOSSANTIR_GOTHAM_STATE`. `server/test/gotham-dossier.test.ts` covers the import, the migration, several dossiers on one object and write cleaning.
- The editor frame follows the Dossier figure on page 11 of the public pltcorp Gotham G-Cloud 14 service definition: a 27 px dark app bar, 37 px pale toolbar and white outline/document canvas. The isolated overrides live in `web/gotham/dossier-frame.css`. See the [frame comparison](../reference/footage/ref-gotham-dossier-look-frame.md) for the source, native 1165 × 701 measurements, pixel differences and remaining gaps.
- Right-clicking a Home row offers Open, Open in new tab, Copy link, Save copy as template (New dossier from template on templates) and Move to trash. Right-clicking a mention chip offers Open object, Add to graph, Add to map, Copy link and Unlink object. Arrow keys, Home and End move focus along the formatting toolbar and the outline, and Ctrl or Cmd+K runs Add link on the selection.
- File > Export as Word and Export as PDF save pending edits and download from `GET /gotham/api/v1/dossiers/{id}/export/{word|pdf}`. The endpoint requires the same read access as opening the file and returns 404 for a trashed dossier. The existing Notepad renderers handle headings, text and list numbering; Word preserves bold/italic/underline, while PDF uses the renderer's limited text encoding. Object mentions become labels.
- The layout follows the Dossier figure in the pltcorp Gotham G-Cloud 14 service definition document, mapped to the dark tokens. The copy is `research/gotham/media/apps/dossier/gcloud-sdd-dossier.png`, not in git.

## Visual match

The shell and Gaia were matched against one 1920x1080 frame of a 2025 Gaia demo that is kept locally under `research/gotham/media/`, not in git. Sizes and colors were read straight off the frame. The top bar is 32px on `#111418` and holds the launcher, inbox tag, artifact title, status icons, menu bar, share and search. The left panel is 328px on `#252A31` with tabs underlined in `#2D72D2`, a 30px search on `#2F343C`, 28px tree rows and a basemap bar. The floating tool column and map controls are 30px buttons with 3px radii. The right panel is 288px, with 34px section headers on `#1C2127` and a bordered properties card. The status bar runs across the whole width. Side-by-side crops are saved as `research/gotham/compare/side-*.png`.

Video follows the tagging figure in the pltcorp Gotham G-Cloud 14 service definition document (page 15, "Tagging an observation flagged by an AI detection"), saved as `research/gotham/media/apps/fmv-player/gcloud14-video-tagging.png`, plus two stills of the FMV player from a public pltcorp conference demo in the same folder. It has the Tagging panel on the left with Actions, a source picker, the blue "Tagging to" bar, the source card, expandable observation cards with the orange QC status row and the blue link button, a title and timestamp bar over the video, telemetry text on the frame, the transport bar with the blue zulu clock, skip, step, Pause and Archived controls, and a timeline with zulu ticks, orange observation markers and a yellow detection histogram. The footage is a moving satellite view of an airport apron, and all labels are civilian. Missing against the reference: live streams, AR map overlays and the AI feedback button.

Maverick and LogX have no usable public reference. The frames saved under `research/gotham/media/apps/maverick/` and `apps/logx/` are from the same conference demo and show the FMV player and a Workbench board, not these apps, and their content is military, so none of it was copied. Maverick reuses the FMV chrome: a Detections panel with the same header, Actions and Show controls, blue context bar and expandable cards with a review status row, a title bar over the image, an AI detections legend with class checkboxes and counts like the FMV player's, a transport bar with confirm and dismiss, and an image strip in place of the timeline. LogX reuses the Workbench toolbar, columns, group heads and cards, with a KPI strip under the toolbar and a details panel on the right.

Workbench is checked against the public pltcorp Autopilot Kanban docs screenshots as well, saved under `research/gotham/media/apps/workbench/`. Workbench, the Gaia globe and its filter and board panels follow three redacted screenshots that the repo owner supplied, kept under `research/gotham/media/workbench/`. Every label, stage and step was renamed to a generic case workflow, and nothing from the original workflow was kept. The panel colors were sampled from the full-resolution files.

Object Explorer and the Dossier object profile follow the layouts in public pltcorp Foundry docs screenshots of the Object Explorer home page, its search results page and a full object view. Those screenshots are light mode, so the layouts, sizes and spacing were copied and the colors were mapped onto the same dark tokens as Gaia. The copies are kept under `research/gotham/media/docs/`, not in git. Graph follows the public G-Cloud 14 Graph figures for its frame and selected controls. See the [frame comparison](../reference/footage/ref-gotham-graph-look-frame.md) for native measurements, pixel differences and remaining gaps.

The typeface is Source Sans Pro, which is what Foundry's own css uses. The shell loads the 400, 600 and 700 woff2 files from the bundle corpus at `/assets/content-addressable-storage/frontend/`, and the base size is 14px. Controls are Blueprint React components, mostly `Button`, with `gotham.css` scoped under `html.bp6-dark body.bp6-dark` so its measured sizes win over Blueprint's minimal button rules. Browser is the one app with a light workspace surface: the direct modern G-Cloud 14 Browser screenshot is light, so `browser.css` overrides Blueprint surface and typography tokens under `.gx-br` while the shared 32px Gotham shell bar remains dark. The launcher shows the instance logo from `/fossantir/api/settings/logo.svg`.

## Apps

| route | app | what works |
| --- | --- | --- |
| `/workspace/gaiaHomeApp` | Gaia map | layers for object types with point or shape geometry, a separate annotation/object authoring mode, permission-checked point, line and polygon object creation and geometry editing through ontology Actions, area of interest circles, flight arcs, selection, measuring, a date histogram, and saved maps |
| `/workspace/graph` | Graph | Finder searches ontology objects, saved artifacts and link instances; selected results import or drag their linked objects and graph edges without duplicates. Double-click opens an object in Browser; Search Around expands along outgoing links. Supports drag, pan, zoom, layouts, object histogram and saved graphs. |

The Finder in `web/gotham/graph-finder.ts` searches `/api/v2/ontologies/fossantir/objects/{type}` and paginated `/objects/{type}/{pk}/links/{linkType}` using `/objectTypes/{type}/outgoingLinkTypes`, alongside POST `/compass/api/search?limit=500` and GET `/gotham/api/v1/{graphs,maps,dossiers,documents,boards}`. Saved files supply linked refs as graph `nodes: [{type,pk}]` and `edges: [{id,from,to,label}]`, dossier `objects: ["type/pk"]`, document `source`, board `cards: [{type,pk}]`, and map `droppedLayer.members` or annotation `links`. Finder resolves refs through GET `/objects/{type}/{pk}`; missing refs are omitted. Result rows and preview show object type, file kind, or relationship type. Object and artifact hits appear as soon as they resolve; matching ontology link types then appear as typed metadata rows with no importable endpoints, and the slower link crawl later adds matching relation instances. Link type metadata rows remain searchable even when no instances exist; they are previewable but cannot be imported or dragged without actual linked objects. Individual failed link endpoints do not hide other available relations; ontology object-search outages still leave healthy artifact results visible. Artifact object GETs honor query cancellation, and the relation crawl bounds concurrent endpoint requests to six while preserving every paginated link result. Edges already on the canvas with the same endpoints and label are not duplicated when a saved graph uses a different edge-id convention. Import and canvas drop use one deduplicated object/edge payload. Artifacts without resolvable linked objects can be selected and previewed but cannot be imported. Results/preview have no public corresponding frame (N/A).
| `/workspace/objectExplorer` | Object Explorer | a home page with object type cards in groups, favorites and a group nav, a search results page with objects grouped by type and matched text highlighted, and a per-type exploration with facet histograms, a results table, charts, and sending the checked rows to the graph or the map |
| `/workspace/targetWorkbench` | Workbench | a board with Intake, Triage, In progress, Review and Done columns grouped by priority, cards for investigation objects, configurable per-board detail panels, checklist requirements and ontology property selections; File → Configure board profile edits the persisted profile. Legacy boards retain their four tabs/steps. See [board profiles](workbench-profile.md). Boards save to `/gotham/api/v1/boards`. |
| `/workspace/dossier` | Dossier | a list of dossier files, a rich text editor for each one, and an object profile at `?object=type/pk` that lists the dossiers linking that object. See "Dossier" below |

The launcher in the top bar switches apps and links back to Foundry, and the search box opens Object Explorer. `Ctrl+Space` focuses the search box from anywhere and `Escape` clears it. The inbox tag shows the unread Inbox count and links to Inbox. Share shows how many principals have access to the open file and lists them. Recent activity lists favorites, then the newest saved files of every kind, and opens each by rid. The launcher, quick actions and recent rows are links, so they open in a new tab with middle click, and turned off apps are left out of every shell menu. The inbox tag is hidden while Inbox is off and the search box while Object Explorer is off. See [ref-gotham-shell-flows.md](../reference/footage/ref-gotham-shell-flows.md). "Add to graph" and "Add to map" pass object references through `localStorage` under `gotham.workspace`, and the graph app reads and clears them when it opens.

Gaia's **Draw annotation** mode keeps point, line and polygon overlays in the saved map without writing ontology data. **Create object** discovers only writable object types that implement the Creatable Geopoint or Creatable Geoshape interface and have compatible create Actions. Picking a type filters incompatible drawing tools; picking a tool first filters the form to compatible types. Completing geometry opens the Action form, generates the hidden primary key once, validates required parameters and submission criteria, then applies through `/api/v2/ontologies/fossantir/actions/{action}/apply`. The returned edit is read back before the map layer changes; if apply commits but readback fails, the form explicitly prevents a duplicate retry. Edit selection or a geometry double-click uses a modify Action and supports vertex or whole-shape dragging. The server persists spatial values as WGS84 GeoJSON and enforces write permission at apply time. The seeded `map_points` and `map_shapes` types exercise this contract; ordinary spatial types are not implicitly creatable.

Current limits: object authoring supports scalar string, boolean, numeric, date and timestamp fields, Point, LineString and Polygon, including polygon holes already stored on an object. It does not render attachment/media/object-reference/array controls, bulk creation, tactical/MIL-STD symbols, bearing or classification inheritance. New object shapes crossing the antimeridian are rejected per the public Gaia limitation. Edits require a compatible modify Action, and only create/modify Actions with a direct geometry property mapping are discovered. The client does not implement the deprecated Gaia admin registration fallback; it uses interface discovery. The public guide screenshots establish the workflow, while exact same-state interaction pixel parity remains evidence-limited.

For an ontology point, expand **Selection → Appearance** to style the whole layer. Pick the native marker or a circle, square or cube, optionally set its size in pixels, and select scalar properties to display on the map. The changes preview immediately and are saved with the map as `layers[].appearance` (`symbol`, optional `size`, and `labels` containing property API names). Unset size uses the renderer default. Maps without appearance settings keep their existing markers and labels. Live sources, annotations and non-point geometry are not styled by this editor. The [Appearance reference note](../reference/footage/ref-gotham-gaia-look-detail.md#appearance-follow-up-persisted-civilian-layer-styling) distinguishes the older public screenshot from this implementation.

Gaia and LogX draw their maps with MapLibre GL in `web/gotham/map-view.tsx`. Gaia uses the globe projection, so it shows a globe when zoomed out and flattens to web mercator past zoom 12. Markers, areas, arcs and annotations are an SVG layer on top that projects through the MapLibre camera and hides points on the far side of the globe. The basemap menu also switches to the globe workspace, which `?mode=globe` opens directly. It shades the night side from the clock bar at the bottom and adds a side rail that switches the left panel between map layers, a filter panel with property histograms, and a board panel that lists Workbench cards and centers the map on the one you pick.

Gaia defaults to Google satellite tiles from `https://mt{0-3}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}`, which need no key and send CORS headers. Google hybrid uses `lyrs=y`, and Esri World Imagery and Esri Dark Gray are the other two choices. Google stamps a faint copyright watermark into its tiles at some zoom levels. Above zoom 15 Gaia fades in the Google Earth photo mesh, which `web/gotham/earth3d/` fetches from `https://kh.google.com/rt/earth/` in a worker and decodes with Google's rocktree decoder. The server builds that worker on request at `/gotham/assets/earth-worker.js` and serves the MapLibre worker at `/gotham/assets/maplibre-worker.js`. The 3D button tilts the camera, the building button turns the photo mesh on or off, and the choice is kept in `localStorage` under `gotham.earth3d`. The map bundle is an iife, so the build defines `import.meta.url` as `document.baseURI` for MapLibre.

## Satellites

`/workspace/satellites` is a satellite catalog laid out like the pltcorp "Sensor Capabilities" globe screen the repo owner supplied. The client is `web/gotham/satellites.tsx`, the WebGL globe is `web/gotham/sat-globe.ts` and SGP4 runs in `web/gotham/satellites.worker.ts`, which the server builds on request at `/gotham/assets/satellites-worker.js`.

- The left panel has the total count, then Object Type, Sensor Type, Resolution and Country rows with a count and a blue bar, a search button per section, "Show more…", a Launched year range slider and an Orbit section. Clicking a row filters by it, and every section counts against the other sections' filters. "Open Simulation Parameters" opens the time, speed, point size and ISS track settings and saves them.
- Object types are Starlink, OneWeb, Space stations, Earth imaging, Weather, Navigation, Science and Other. Space stations only holds the ISS and Tiangong modules. Sensor type and resolution come from a table of about 45 civilian imaging missions in `server/lib/gotham-orbits.ts`, such as Landsat, Sentinel, PlanetScope, SkySat, WorldView, ICEYE and Capella. Everything else has sensor "None".
- Orbit is derived from the elements: eccentricity above 0.25 is HEO, a period within 30 minutes of a sidereal day is GEO, an apogee under 2000 km is LEO, or SSO when the inclination is between 95° and 105°, and a perigee above 2000 km is MEO.
- The globe is a ray-traced sphere with Esri World Imagery tiles at zoom 3 as the texture, a day and night terminator from the sun position, and black space. Satellites are one `gl.POINTS` draw. The worker propagates every satellite with satellite.js and posts ECI positions and velocities, and the vertex shader extrapolates them to the current simulation time and rotates them by GMST, so points move smoothly between worker frames. Points behind the Earth are hidden in the shader. With 16,528 satellites the headless check ran at 60 fps on the GPU and 44 fps with SwiftShader.
- Clicking a satellite opens a card with the name, NORAD id, type, operator, country, launch year, orbit class, current altitude and sub-point, perigee, apogee, period and sensor, and draws its orbit and ground track. The ISS always has a yellow orbit and ground track and a larger marker, which the Layers panel can turn off.
- The timeline at the bottom shows the UTC date and time, play and pause, a speed button that cycles 1x, 10x, 60x, 300x and 600x, "Go Live" and ticks for a 1, 6 or 24 hour window. Clicking the ruler jumps to that time.
- The pass planner takes a point picked on the globe or typed in, a radius, a window and a minimum elevation, then steps every imaging satellite that matches the filters at 30 seconds, or 60 seconds for windows over 12 hours. A pass is a run of steps where the sub-satellite point is within the radius and the elevation from the point is above the minimum. Each row shows the time span and the peak elevation, and clicking it selects the satellite and moves the clock to the peak.
- The planner also takes "Sensor types required" (MSI, SAR, HSI, EO, none meaning any). The results header reads "Next collection windows: N", and each window is also a clickable bar on the timeline ruler. Right-clicking the globe opens a menu with "Plan passes over this point", "Set as planner point", play or pause, and "Go live". Keys outside inputs: Space plays or pauses, L goes live, the Left and Right arrows step 1 minute (1 hour with Shift), the Up and Down arrows change speed, Home and End jump to the window edges, and Escape cancels picking. See `docs/reference/footage/ref-gotham-satellites-flows.md`.
- A simulation file (`simulations`) stores `filters`, `time`, `speed`, `layers`, `iss`, `pointSize`, `camera` and `planner` (with `sensors`).

| route | what it does |
| --- | --- |
| `GET /gotham/api/satellites` | the catalog. Each entry has `id`, `name`, `type`, `country`, `launched`, `orbit`, `perigee`, `apogee`, `period`, `sensor`, `resolution`, `operator` and `e`, the elements as `[epoch, meanMotion, eccentricity, inclination, raan, argOfPericenter, meanAnomaly, bstar, ndot, nddot]` |

The server pulls GP data as OMM JSON from `https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=json` for stations, starlink, oneweb, weather, gnss, resource, science and active, and SATCAT from `/satcat/records.php?GROUP=active&FORMAT=json` for the owner and launch date. Migration 232 adds `gotham_satellites`, keyed by NORAD id with the groups an object was seen in, and `gotham_satellite_fetches`, one row per group with the time and error of the last fetch. The first request waits for a fetch when the table is empty. After that a request older than 4 hours starts a refresh in the background, and a 4 hour timer does the same. A failed group keeps its old rows, and rows only get deleted after a refresh where every group succeeded. `FOSSANTIR_CELESTRAK_URL` points the fetch somewhere else, which the tests use.

## Live sources

Gaia and Satellites share one registry of live layers. Both list it in an "Add layer" menu, Gaia at the bottom of the Map layers tab and Satellites in its Layers panel and the button at the top right of the globe. The client side is `web/gotham/live.tsx` and the server side is `server/lib/gotham-live.ts`, with the normalizers in `server/lib/gotham-live-normalize.ts`.

Built-in sources:

| id | what it is | refresh |
| --- | --- | --- |
| `adsb-lol` | planes from `https://api.adsb.lol/v2/lat/{lat}/lon/{lon}/dist/{nm}`, around the map center, up to 250 nm | 10 s |
| `opensky` | planes from OpenSky's anonymous `/api/states/all` with a bounding box around the map center | 60 s |
| `iss` | the ISS elements from the satellite table | 1 h |
| `celestrak-<group>` | the elements of one CelesTrak group from the satellite table | 1 h |

Anyone can save a custom source. It is a Compass file of kind `sources` with `title`, `kind`, `url`, `refreshSeconds` between 10 and 86400, `color`, `icon` and `allowPrivate`. The kinds are `adsb` for a readsb or tar1090 `aircraft.json` or the adsb.lol v2 shape, `tle` for TLE text or OMM JSON, `geojson` for points, lines and polygons, and `csv` for a file with `lat` or `latitude` and `lon`, `lng` or `longitude` columns. Opening a source from Compass opens Gaia with that layer on.

| route | what it does |
| --- | --- |
| `GET /gotham/api/live/sources` | built-in sources and the saved sources you can read. Only admins see `allowPrivate`, and built-ins never show their upstream url |
| `GET /gotham/api/live/sources/{id}/data?lat=&lon=&km=` | `{ id, kind, fetchedAt, features?, orbits?, error?, stale? }`. `lat`, `lon` and `km` only matter for the two plane sources |

Every source is normalized on the server into one feature shape, `{ id, name, geometry, alt, track, speed, source, props }`, where `geometry` is GeoJSON, `alt` is in meters and `speed` is in knots. Aircraft fill `id` with the hex code and `name` with the callsign. Orbit kinds return `orbits`, a list of OMM records, instead. Lists stop at 20,000 features.

- Only the server fetches. Custom urls go through the same guard as chat unfurls: http or https only, no credentials in the url, ports 80, 443, 8080 and 8443, no private, loopback or link-local addresses, the request pinned to the address that passed the check, up to 3 redirects that are each checked again, an 8 second timeout and an 8 MB cap.
- A receiver usually sits on the LAN, so an admin can tick "Allow a LAN or loopback address" on a source. That skips the address and port checks but still pins the address. The flag is only taken from admin writes. A non-admin edit keeps it only when the url stays the same.
- Results are cached in `gotham_live_cache`, keyed by source id, plus the area rounded to whole degrees and 100 km for the plane sources, for the source's refresh interval. A cache miss takes one token from the `external` rate limit bucket under `live:<source id>`, so each source has its own budget, and concurrent misses for the same key share one fetch. Each user's requests go through the `read` bucket.
- A failed or rate limited fetch returns the last cached value with `stale: true` and `error`, or an empty list and `error` when there is nothing cached, never a 5xx.
- Gaia draws live points, aircraft headings, lines and polygons in its SVG layer and propagates orbit sources to the clock bar time with satellite.js on the main thread, capped at 2000 objects per source. Satellites draws plane and GeoJSON points on the WebGL globe at their altitude, draws lines and polygon outlines, and adds the objects from custom TLE sources to its catalog under the source's name.

`server/test/gotham-live.test.ts` covers orbit classification, group mapping, TLE parsing, every normalizer against the fixtures in `server/test/fixtures/gotham-live/`, the `allowPrivate` rules, and the catalog, built-in and custom source endpoints against a local fixture server with no network.

## Not built

- `research/gotham/sources.md` and the per-app specs in `docs/guides/gotham-apps/` were not written for the same reason.
- The globe has no terrain, no tilt control beyond the automatic pitch, and no tile detail past zoom 4. Gaia object authoring does not yet support bulk creation, MIL-STD symbols, classification inheritance or complex Action parameters. In globe mode, **Live tracks** on the panel rail lists points from active custom CSV and GeoJSON layers. Follow a track to keep it in view as positions update; drag the map to stop. Add to my objects saves membership for your user. Assign task creates a task on the [tasking board](tasking.md). See the [interaction review](../reference/footage/ref-gotham-tracks-flows.md) for source requirements and limitations.
- The graph does not save edge styles, and it has no timeline or cards view.
- Dossier has no comments or embedded graph/map renders. An idle editor picks up another editor's saved changes every 3 seconds and on focus, but edits made at the same moment still resolve last write wins. Report templates, text placeholders, linked map/graph/deck attachments and Word/PDF export are supported; export flattens object mentions to labels and does not render embedded visuals.
- Satellites has no sensor footprints or swath drawing, the pass planner only takes a point and radius, not a drawn polygon, and the globe has no imagery past zoom 3. Planes are a snapshot around the camera center, so turning the globe away from Europe or North America shows few of them.

## Routes

The workspace app registry in the corpus is the client's table of application ids, with names, icons, categories and an `isListed` flag. Its Gotham entries carry `gotham-*` icon names. The client turns an id into a link through `applicationRoutes` in the page environment, so an entry only appears once that map has a route for it. The path for each app is the registry id, and the table lives in `web/gotham/paths.ts`, which the server and the client both import.

| app | path | registry entry |
| --- | --- | --- |
| Gaia | `/workspace/gaiaHomeApp` | `gaiaHomeApp`, "Gaia Home". `mapApp` is the unlisted map artifact entry |
| Graph | `/workspace/graph` | `graph` |
| Object Explorer | `/workspace/objectExplorer` | `objectExplorer`, "Gotham Object Explorer" |
| Workbench | `/workspace/targetWorkbench` | `targetWorkbench`. The registry also has a separate `workbench`, "analytics workbench", which ours is not |
| Dossier | `/workspace/dossier` | `dossier` |
| Browser | `/workspace/browser` | `browser` |
| Sheets | `/workspace/sheets` | `sheets`, which points at `gaiaHomeApp` with `#?tab=sheets` |
| Slides | `/workspace/slidesHomeApp` | `slidesHomeApp` |
| Chat | `/workspace/gothamChatApp` | `gothamChatApp` |
| Inbox | `/workspace/inboxApp` | `inboxApp` |
| War Room | `/workspace/operation` | `operation`, named "War Room" |
| LogX | `/workspace/logx` | none, see below |
| Maverick | `/workspace/maverick` | `maverick` |
| Video | `/workspace/fmv-player` | `fmv-player`, "FMV Player", which points at `gaiaHomeApp` with `#?tab=videos` |
| Satellites | `/workspace/satellites` | none. `satellites` is our own id, the registry has no satellite app |
| Settings | `/workspace/gotham-settings` | none, see below. `/workspace/settings` is Foundry's account settings shell, so ours is prefixed |

The registry is a static table in the client bundle (`a9b1b560…js`) and has no id for LogX or a Gotham settings app, so `applicationRoutes` can't add them to the portal's category lists. Both still show in the Applications Portal at `/workspace/apps/` under "Other" through the promoted apps from `gothamPromoted`, and in `/workspace/api/ams/metadataV2` as `gotham-logx` and `gotham-settings`, the same as the other 13 apps.

None of these collide with a shell in `server/shells/` or a route in `server/index.ts`. Because the registry sends Sheets and FMV Player to `/workspace/gaiaHomeApp/#?tab=sheets` and `#?tab=videos`, the client opens Sheets and Video for those hashes.

The pages are only served when the product is Gotham or Maven and the app is turned on in Gotham settings. Otherwise the path falls through to normal workspace handling, so Foundry and AIP are unchanged. With Gotham or Maven on, the page shell adds every enabled app to `applicationRoutes`, which puts the registry entries into the application portal and the sidebar app list with the registry's own names and icons. The apps are also in `/workspace/api/ams/metadataV2` as `gotham-<id>` and under "Promoted apps".

Links inside the apps still say `/gotham/<app>` in many places. `navigate` and `history.replaceState` in `web/gotham/ui.tsx` rewrite those to the workspace path, and Inbox's plain links use the workspace paths directly.

## All apps and how to configure them

The suite has 15 apps: Gaia, Graph, Object Explorer, Workbench, Dossier, Browser, Sheets, Slides, Chat, Inbox, War Room, LogX, Maverick, Video and Settings. The list comes from the 17 Gotham app ids in the corpus registry, minus the ones that are tabs of other apps. Each one opens at the workspace path in [Routes](#routes).

1. Pick Gotham or Maven during first-run setup, or later in Control Panel under Product.
2. Open the workspace. Its home page now redirects to the first enabled app, which is Gaia unless it's turned off. The enabled apps show in the application portal and the sidebar app list.
3. Open `/workspace/gotham-settings`, or "Gotham settings" in the launcher, to turn apps on or off and set the Gaia basemap, Gaia start mode and Workbench stage names. Only admins can save.

Gotham turns every app on by default. Maven turns on Gaia, Workbench, Maverick and LogX, which matches the public description of the Maven data platform. `GET /gotham/api/settings` returns the settings and `PUT` saves them. They live in the kv table under `gotham/settings`. A turned-off app is left out of the launcher and the portal, and its workspace path falls through to the normal workspace handling, which shows Compass.
