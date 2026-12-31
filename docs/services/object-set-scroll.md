# Object set scroll

`POST /ai-fde/api/scroll/initial` evaluates `objectSet`, `sort`, `propertySet` and `pageSize` with the existing object-set engine. `POST /ai-fde/api/scroll/next` resumes the original query using `scrollToken` (also accepted as `nextPageToken` or `pageToken`). Responses contain `objects`, `totalCount`, `scrollToken` and `nextPageToken`.

`POST /ai-fde/api/scroll/locators/initial` and `/scroll/locators/next` use the same cursor engine but return `locators` (`{type:"objectRid", objectRid}`) instead of full objects. Locator cursors cannot be consumed by object scrolls, and the test asserts the next page contains different seeded order RIDs.

The client fetches `ObjectSetScrollService` from `objectSetServiceApi`, so `/object-set-service/api/scroll/{initial,next}` and `/scroll/locators/{initial,next}` use this same cursor engine. The next request carries only the token. `/object-set-service/api/scroll/v2` still takes the object set on every page. No bundle in the corpus consumes the response, so the token field names are local. See `server/test/object-set-scroll-token.test.ts`.

Cursors are opaque, user-scoped, expire after five minutes and have a bounded in-process cache. Paging re-evaluates the live data; it is not a snapshot. The client bridge confirms both paths; the response aliases match the neighbouring object-set service. Tests exercise real seeded orders, distinct subsequent pages, unknown cursors and cross-user rejection. Both successful paths trace PostgreSQL work.
