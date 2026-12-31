# narrative homepage

`/workspace/narrative` is the Foundry homepage. it is not the report editor. its client uses `/graphql-gateway/api/bulk` for recent resources, favorite applications and newsletter preferences.

## application favorites

`FavoritePlatformApplication` calls `favoriteV2(rid)` and `UnFavoritePlatformApplication` calls `unfavorite(rid)`. both return a `WorkspaceApplication` with a stable `_id` and a nullable `favorited` timestamp. `LongTermHomePageBody_Query` requests `favorites(filter: {types: [WORKSPACE_APPLICATION]})`; the sidebar reads the same store.

the resolver now recognizes `ri.workspace..application.<appId>` for application IDs in `docs/reference/endpoints.json`. it returns `{ __typename, _id, id, rid, favorited, aipAssistWalkthroughs }`. `workspaceApplication(rid)` returns the same identity and favorite state. resource and object favorites keep their existing filters.

before this fix, starring Control Panel returned an empty synthesized application and a reload restored the empty favorite list. after the fix, the homepage and sidebar show Control Panel after navigation and reload.

## newsletter preferences

`CommunicationChannelCategories` returns an array of categories with `name`, `description`, `_id` and `channels`. each channel has `id`, `name`, `description`, `subscribed` and `_id`. the homepage explicitly looks for `ANNOUNCEMENTS_GENERAL`.

`SetCommunicationChannels` calls `setSubscribedCommunicationChannels(ids)` to replace the selected channels and returns the subscribed channel objects. `UpdateCommunicationChannels` supports the settings client's additive `subscribeTo` and `unsubscribeFrom` lists.

signup and undo now change the preference. a reload reads it back and hides the signup card when subscribed. the preference is stored locally and nothing contacts pltcorp. when `FOSSANTIR_SMTP_URL` is set, a new subscription also sends a plain-text welcome mail to the current user's email through `server/lib/mailer.ts`, a small built-in SMTP client (`smtp://` or `smtps://`, optional `user:pass@`, `FOSSANTIR_SMTP_FROM` for the sender). without it, or when the user has no email, nothing is sent. failures are logged as `[mail] send failed` and never fail the mutation. there is no newsletter content to send: the server only sends the welcome mail.

## recent projects

Compass sends `POST /people/api/eventsink/create-events` with `{ createEventRequests: [{ type: "viewEvent", viewEvent: { resourceRid, userId, resourceParameters, metadataAdditions } }] }` when a user opens a resource. the handler now records existing resources for the current user and returns 204. the GraphQL `recents` resolver returns `RecentWithTimestamp` entries with `viewedAt` and `recent`, matching the client fragment type. it shares that history, so visits recorded outside GraphQL also appear on the homepage.

## verification

headless Playwright on port 5224 checked the files and projects tabs, the application portal and Control Panel detail, adding and removing an application favorite, the resulting homepage and sidebar, newsletter signup, undo, and signup followed by reload. no page TypeErrors appeared during these checks. the file-browser link loads the seeded datasets. opening Demo Project exposes a separate Compass server-error page, recorded in `todo.md`.

`bun test server/test/narrative.test.ts` covers favorite addition, querying, resource-filter exclusion, removal and newsletter preference replacement and undo, and recent-project view events. `bunx @biomejs/biome check server/services/graphql-gateway.ts server/test/narrative.test.ts` checks the changed TypeScript.

favorites and newsletter subscriptions are saved in the `kv` table. favorites use namespace `graphql-gateway`, key `favorites`, which holds the favorite map for applications, resources and objects. subscriptions use the same namespace, key `subscribed-channels`, which holds the subscribed channel ids. boot loads both. external training and community links were not opened.

the final browser check shows Demo Project in the homepage's projects tab after a Compass view event. the client discarded entries labeled `Recent`; changing the response discriminator to `RecentWithTimestamp` made the row render. application removal was also verified through the portal's "Remove from favorites" button.

the homepage's focused project view also renders demo-transforms, flights, airports, Samples, customers, products, orders and events through `FocusedRecentProjectTable_Query`. switching back to the files tab works without page errors.

## port to current main

ported `swarm/narrative` onto current main without replacing the newer persisted-query loader, GraphQL resolvers or People profile handling. main had none of the branch's application favorite, newsletter subscription or shared view-event changes. the existing local history declaration was replaced with the People import.

on port 5464, headless Playwright reproduced the old favorite mutation returning null fields and an empty favorite list after reload. after the port, Control Panel appears on the homepage and sidebar after reload, recent files render, and newsletter signup survives reload. there were no console or page errors. `bun test server/test` passed all 306 tests, and `npx biome lint` passed for the changed code. `scripts/narrative/browser.cjs` runs the browser check with `VERIFY_PORT=1`.

there was no narrative port item in the current `docs/todo.md` to remove. the restart persistence gap was closed later and no longer appears there. the old Compass failure above describes the source branch's verification, not a new finding from this port. no Foundry requests were made.

## responsive layout

the client stylesheet gives `narrative-app__foundry-zero-state-wizard` a `min-width` of 1300px, so the landing page overflowed any narrower window. the narrative shell loads `patches/narrative-responsive.css`, which sets it back to 0. the zero state then fits a 1000px window with nothing overflowing.
