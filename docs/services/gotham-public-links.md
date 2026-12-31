# Gotham public links

Public links let someone with edit access share a Gotham artifact with people who can't sign in. The link opens the same Gotham view a signed-in user sees, read only, filled from a frozen snapshot. Nothing on the public page reads live data, and the token works on no endpoint other than the public ones below.

The server code is in `server/lib/public-links.ts`, the admin setting is in `server/lib/public-link-settings.ts`, the share menu toggle is `web/gotham/public-link.tsx`, and the client side of public mode is `web/gotham/public-mode.ts`.

## Admin setting

Public links are off by default. The switch is on the Product admin page (`/workspace/fossantir-product`) under the product choice.

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| GET | `/fossantir/api/admin/public-links` | | `{ enabled }`, admins only |
| PUT | `/fossantir/api/admin/public-links` | `{ enabled: boolean }` | stored in the kv table under `public-link-settings/state` |

When the setting is off, nobody can create, republish, regenerate or change the expiry of a link, and every existing link returns 404 until it is turned back on. Rows are kept, so turning it on again revives links that haven't expired. Revoking still works while it is off.

## Managing a link

Every call needs a signed-in user who can read the artifact. Everything except GET also needs `compass:write-resource` on it. `<rid>` is the artifact rid, such as `ri.gotham-artifact.0-0.dossier.<uuid>`. Every Gotham file kind can be shared except live sources, whose saved config can hold connection details.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/gotham/api/public-links/<rid>` | | `{ allowed, canManage, link }` |
| POST | `/gotham/api/public-links/<rid>` | `{ expiresInDays? }` | creates the link and its snapshot. Returns the existing link unchanged if there is one |
| PATCH | `/gotham/api/public-links/<rid>` | `{ expiresInDays }` | sets the expiry to that many days from now |
| POST | `/gotham/api/public-links/<rid>/republish` | | rebuilds the snapshot, same token and expiry |
| POST | `/gotham/api/public-links/<rid>/regenerate` | | new token, same snapshot. The old URL dies at once |
| DELETE | `/gotham/api/public-links/<rid>` | | revokes the link. Compass grants are untouched |

`link` is `{ path, token, createdAt, createdBy, publishedAt, publishedBy, expiresAt, views }`. `expiresInDays` is a whole number from 1 to 365 and defaults to 30. Errors use the Gotham envelope: `Gotham:PublicLinksDisabled` (403), `Gotham:PermissionDenied` (403), `Gotham:InvalidExpiry` (400), `Gotham:NotShareable` (400) and `Gotham:PublicLinkNotFound` (404).

## Public endpoints

These skip sign-in. They are handled in `server/index.ts` before authentication, and the `share` rate limit bucket caps them at 120 requests a minute per IP (`FOSSANTIR_RATE_LIMIT_SHARE_RPM`, `FOSSANTIR_RATE_LIMIT_SHARE_WINDOW_MS`). Only GET and HEAD are accepted, anything else gets 405.

| Path | Returns |
| --- | --- |
| `/s/<token>` | the viewer page. The head carries the title, Open Graph and Twitter card tags and an oEmbed discovery link, and the body loads the Gotham bundle |
| `/s/<token>/data` | the frozen snapshot as JSON, the only data the page reads |
| `/s/assets/<file>` | the Gotham bundle, stylesheet, map and satellite workers, emoji list, logo and the three Source Sans Pro fonts. No token, 404 while the admin setting is off, and not rate limited |
| `/s/<token>/image` | the preview image, a 1200 by 630 PNG screenshot of the snapshot, or an SVG title card while the PNG is missing |
| `/oembed?url=<link>&format=json` | an oEmbed 1.0 `link` response with title, description, provider and thumbnail. `format` other than json is 501, and a URL on another origin is 404 |

A missing, expired, revoked or regenerated token, a disabled admin setting or a trashed artifact all give a plain-text `not found` with status 404 and no metadata, on the page, the data and the image alike. Only GETs of `/s/<token>` are logged as views.

The page sends `x-robots-tag: noindex` and a content security policy that allows same-origin scripts, styles, fonts and workers. Images and fetches may also go to any https host, because Gaia basemap tiles come from Google and Esri, as they do for signed-in users. Crawlers that don't run scripts get the old server-rendered text of the snapshot inside a `<noscript>`.

## Public mode in the client

`#root` carries `data-public-token`. When it is set, `main.tsx` fetches `/s/<token>/data` before mounting, then `public-mode.ts` replaces `window.fetch` with a router that answers from the snapshot: paths listed in the snapshot's `responses` map return the stored body, `/gotham/api/v1/<kind>` and `/<kind>/shared` return the snapshot item, the ontology `objectTypes`, `objects/<type>`, `objects/<type>/<pk>` and `objects/<type>/search` read the snapshot objects, link lookups return empty lists, and everything else same-origin gets a local 404 without touching the network. Writes get a local 403. `WebSocket` and `EventSource` throw. The URL becomes `/s/<token>?<param>=shared` so each app finds its item the way it does when signed in.

The shell swaps the app bar for a public one with the logo, the resource icon, the artifact title as the page `h1`, a muted "Shared" label and a Sign in button that returns to the link. There is no launcher, inbox, notifications, menus, search, favorites, recent activity or share menu. The snapshot's `people` list is loaded into the people cache before mounting, so names show without a users call. `navigate`, `sendTo` and the workspace object hand-off do nothing in public mode.

The views read the exported `readOnly` flag from `public-mode.ts`:

| View | Hidden or disabled |
| --- | --- |
| Dossier | the formatting toolbar and Insert, editing in the page, linking and unlinking objects, dragging objects out |
| Slides | the deck menu, title editing, Save, Share, the slide form, new, move and delete slide, Export and thumbnail drag. Sections, thumbnails and Present stay |
| Graph | the styling toolbar, object search, history and saved graphs panels, context menus, node and note dragging, note editing, deleting and double-click to open |
| Sheets | status menus, column menus, the row context menu, Set status and the send buttons. Sorting, filtering and selecting rows still work locally |
| Workbench | add and archive, the card context menu and more menu, drag between columns, priority, assignee, move to, the checklist and the move-now button. Every board write is dropped |
| Gaia | the Data sources and Tools tabs, the layer search box, the selection, object list and comments rail, the board and live tracks rails in globe mode, Add layer, object search, annotation delete and geofence subscribe, the annotation and create-object bar, drawing tools, edit selection, photo 3D, map health and the map context menu. Basemap, layers, zoom to all and the 2D and 3D tilt stay |
| War room | the room switcher, status menu, member editor, room actions, the facet and task context menus, task drag, complete, rename, assign and delete, Add a task, Log an update, the log menu, object search, All in Gaia and Graph, and the object menus. The charts, tasks, log and objects tabs and the owner filter stay |
| LogX | the shipment search, card drag, the stage buttons, Open dossier and Add to graph. Store, category and view filters stay |
| Detection review | Send to Gaia, Actions, relabel, Confirm, Dismiss, reset and Open dossier. Image navigation, the confidence slider and the layer checkboxes stay |
| Video clip | Actions, the source picker, Close clip, Mark in, editing a note, QC status, Link to object, delete observation and Tag observation. Playback stays |
| Satellite simulation | the pass planner rail, Simulation parameters and Save. Filters, the layer picker and the timeline stay, they only change the local view |
| Exploration | the property search, back, New exploration, Add to graph and map, Explorations, subscribe and Save. Facets, charts and the filter path still work locally |
| Document | All results, New document, the filter panel, bulk and reader Actions, subscribe, Tag, Tag object, delete annotation and the result context menu |

Every view also checks `readOnly` in its own write path (`patch`, `move`, `change`, `saveNotes`, `save`, `persist`), so keyboard shortcuts can't write either.

Absolute URLs in the tags come from `FOSSANTIR_PUBLIC_URL`, or from the request host and `x-forwarded-*` headers when that isn't set.

## Snapshot model

A snapshot is built when the link is created and on every republish. The server resolves every object through the normal ontology endpoints as the sharer, so markings and row policies apply as they did for that person at that moment. Objects the sharer can't read are dropped. The result is stored as JSON and never refreshed on its own. Snapshots have `version: 2`. Maps, LogX boards and explorations keep up to 5000 objects, every other kind 500. A version 1 snapshot from before the real views has no item, and its page asks the viewer to have the link republished.

Each snapshot has an `item`, a copy of the saved artifact shaped like the `/gotham/api/v1` response with `id` set to `shared`, so the artifact rid never reaches the page. `ontology` holds the object types and the objects the item needs, each object with its own properties and `__apiName`, `__primaryKey` and `__title`. At most 500 objects are kept.

| Kind | What the item keeps |
| --- | --- |
| dossiers | the cleaned blocks and the linked objects that resolved. An inline object chip whose object didn't resolve becomes plain text |
| decks | each slide's id, kind, title, body and template. An object slide gets the resolved object's title and up to 40 properties. One whose object didn't resolve shows "Object unavailable" with none of the stored properties |
| graphs | the nodes that resolved with position, color, size and label, the edges between them and the notes |
| sheets | the object type, statuses, hidden columns and column order, plus the first 500 rows of that type |
| boards | the cards whose object resolved, with the assignee cleared, and the card order |
| maps | view, basemap, layer visibility, annotations, filters and query, plus every object of every visible layer the map shows: types with a geopoint, geoshape or geohash property first, then any other type whose objects have `lat`/`latitude` and `lon`/`longitude` or a `geometry`. Objects are paged until the 5000 cap. Live sources are dropped. A visible `droppedLayer` keeps only its validated name and deduplicated `{type, pk}` members already present in that frozen ontology; it never fetches additional rows or hidden types. Hidden, empty or invalid dropped layers and the private `$dropped` tree header are omitted |
| rooms | status, tasks and log, the linked objects that resolved, and members. Task owners, log authors and members become `person-<n>` keys with their display name in `people` |
| shipments | the stages, plus every store, product and order |
| detections | the images, plus the first 24 tracked assets and every airport and store, the same lists the view loads |
| clips | the source and annotations, plus every airport and the first 40 tracked assets |
| simulations | the saved settings, plus the satellite catalog in `responses` under `/gotham/api/satellites` |
| explorations | the type and path, up to 1000 objects of the start type and of each linked type, and the link type lists in `responses`. Link steps without a foreign key get their linked-object pages stored too, at most 300 calls |
| documents | the title, body and annotations, plus the source object when there is one |
| all of the above except dossiers, decks and graphs | the saved data with id, parent, timestamp and secret-looking keys removed at the top level, and token, secret, password, credential and key fields removed at every level |

`createdBy`, `updatedBy`, `owner`, `parentRid` and activity `by` fields are removed everywhere. The snapshot also keeps the older `dossier`, `deck`, `graph` and `fields` summaries for the `<noscript>` text and the description tag.

Before this change a map snapshot split 500 objects evenly across the geo-typed layers, so a map with six geo layers kept 83 tracked assets out of 200, and layers like Stores that only have numeric `latitude` and `longitude` were left out. Neither was an access rule. Objects the sharer can't read are still dropped.

The preview PNG is rendered after each publish by a queued headless Chromium from `playwright-core`. It loads the real page from a fake origin and answers the page, data and `/s/assets` requests itself, so it never makes a view log row, and it aborts every other request, which leaves map basemaps blank. Set `FOSSANTIR_SHARE_IMAGES=0` to skip it. If Chromium isn't installed the warning goes to the log and the SVG card is served instead. Most crawlers that ignore SVG then show the link without an image.

## Tables

`235_gotham_public_links.sql` adds two tables.

- `gotham_public_links` has one row per artifact: `rid` (primary key), `kind`, `token` (unique, 32 random bytes in base64url, 256 bits), `snapshot` jsonb, `image` bytea, `created_by`, `created_at`, `published_by`, `published_at` and `expires_at`.
- `gotham_public_link_views` logs every GET of `/s/<token>`: `token`, `rid`, `ip`, `user_agent` and `viewed_at`. The share menu shows the count for the current token.

## Tests

- `server/test/gotham-public-links.test.ts` covers the admin switch, logged-out viewing, the data endpoint and what it leaves out, the frozen snapshot and republish, the view log, token rejection on app, edit and ontology endpoints, editor-only management, regenerate, revoke, expiry, oEmbed and meta output, graph and deck resolution and the rate limit.
- `server/test/gotham-public-links-browser.test.ts` toggles the link in the share menu with Playwright and opens it signed out. It checks every shareable kind renders its real view with the Shared label, that no edit control is present or enabled, that there is no inbox, notifications, search, menu or share control, and that every request goes to the link, its data endpoint or `/s/assets`. The only other hosts allowed are the Google and Esri imagery tile servers that maps, detection reviews, video clips and satellite simulations draw from. The map case also checks the snapshot kept the tracked assets and Stores layers. Then it turns the link off and checks the 404. Set `PUBLIC_LINK_SHOTS=<dir>` to save `<type>-public.png` and `<type>-app.png` for each view after the network settles.
