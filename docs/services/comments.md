# comments service

base path `/comments/api` (`commentsApi` in `endpoints.json`). the module is `server/services/comments.ts`.

the client calls the Conjure `CommentService` table. the bundle string `"CommentService"` sits next to `bridge.call` in the bundle that defines `getCommentsPageV2`, `addComment` and the rest. paths below are relative to the base.

## storage

comments live in a module-level `Map` keyed by resource rid and persist to the `kv` table under `("comments", "by-resource")`. the author defaults to `currentUser().id` and honors the `On-Behalf-Of` header when present.

## endpoints

| method | path | handler |
| --- | --- | --- |
| GET | `/{resourceId}/comments?locator=` | `getCommentsDeprecated` |
| POST | `/comments/batch` | `batchGetCommentsDeprecated` |
| POST | `/comments/page` | `getCommentsPageDeprecated` |
| POST | `/comments/batch/page` | `batchGetCommentsPageDeprecated` |
| POST | `/comments/page-v2` | `getCommentsPageV2`, oldest first unless `sortOrder` is `NEWEST_TO_OLDEST` |
| POST | `/comments/batch/page-v2` | `batchGetCommentsPageV2` |
| POST | `/comments/counts` | `bulkGetCommentCounts` |
| POST | `/{resourceId}/comments` | `addComment` |
| PUT | `/{resourceId}/comments` | `bulkUpdateComments` |
| PUT | `/{resourceId}/comments/by-id` | `getCommentsById` |
| PUT | `/{resourceId}/comments/{commentId}` | `updateComment` |
| DELETE | `/{resourceId}/comments/{commentId}` | `deleteComment` (204) |
| POST | `/{resourceId}/comments/{commentId}/reactions` | `addReaction` |
| DELETE | `/{resourceId}/comments/{commentId}/reactions/{reaction}` | `deleteReaction` |

the deprecated routes return the same comment lists as the v2 routes: `getCommentsDeprecated` returns `{ comments, resolvedReferences }`, `batchGetCommentsDeprecated` returns `{ responses: [{ request, response: { comments, resolvedReferences } }] }` with up to 100 comments per request, and the two page routes share the v2 handlers. no client bundle calls them, so these shapes follow the v2 ones.

## shapes

page request: `{ resourceId, locator?, nextPageToken?, pageSize? }`. `nextPageToken` is a numeric offset. the client sends `null` for the first page. `pageSize` is clamped to 1..100 and defaults to 15. when `locator` is absent, every comment on the resource is returned, and the client filters out comments with a locator itself. when `locator` is set, only that locator matches.

page response: `{ comments, nextPageToken, totalCommentCount, resolvedReferences }`. `nextPageToken` is `null` on the last page. `0` is reserved by the client as the "not fetched yet" sentinel, so the server never returns 0 as a next token.

batch page request: `{ requests: [pageRequest] }`. response: `{ responses: [{ request, response: pageResponse }] }`. the client matches responses back to requests by `resourceId`, `locator`, `nextPageToken` and `pageSize`, so echoing the request unchanged is required.

comment: `{ id, locator, content: { text }, createdBy: { userId, time }, reactions }`. `locator` is `null` for resource-level comments. `reactions` maps a reaction key to a list of user ids, which is how the client's `getResolvedReactions` reads it.

`resolvedReferences` is a list of `{ type: "user", user: { id, username, displayName, realm } }`. the server adds one for each user whose `@username` appears in a comment text. the client uses it to render mentions.

add request: `{ channels, content: { text }, locator, notificationType }`. the client reads `comment` and `resolvedReferences` from the response, and the `On-Behalf-Of` header sets the comment author when provided (otherwise `currentUser().id` is used). empty text returns 400 `INVALID_ARGUMENT`.

update request: `{ content: { text } }`. response: `{ comment, resolvedReferences }`.

reaction add request: `{ reaction }`, where `reaction` is the emoji key. the client reads `comment` and `resolvedReferences` from the response. the current user id is appended to `reactions[reaction]`.

reaction delete returns `{ comment, resolvedReferences }` with the current user removed from the list. when the list empties, the key is removed.

missing comment ids return 404 `NOT_FOUND`, using the same error envelope as the people service.

## count, by-id and bulk update shapes

the client callers of these routes pin the shapes:

- `bulkGetCommentCounts`: request `{ resources: [{ rid, locator? }] }`, response `{ responses: { [rid]: { totalCount, locatorCounts: { [locator]: n } } } }`. approvals and issues read `responses[rid].totalCount` and `responses[rid].locatorCounts[locator]`. a locator with no comments counts 0.
- `getCommentsById`: request `{ commentIds }`, response `{ comments: { [id]: comment } }`. unknown ids are omitted. the workshop comment loader reads `comments[id].context` and `comments[id].content.references`.
- `bulkUpdateComments` (`PUT /{resourceId}/comments`): request `{ requests: { [commentId]: { content?, context? } } }`, response `{ comments: { [id]: comment }, resolvedReferences }`. the pipeline builder proposal view resolves and unresolves whole threads with `{ context: { resolved } }`. an unknown id returns 404 and an entry with neither `content` nor `context` returns 400, with nothing applied.
- `updateComment` takes the same patch as one bulk entry, so `{ context: { resolved: true } }` alone is valid. `context` is merged key by key into the stored context. `addComment` stores `context` and `threadId` when sent, and both come back on the comment.

## void and json responses

the client's `callEndpoint` returns `undefined` for a 204 and otherwise parses the body by content type. `deleteComment` is only awaited, so 204 is right and is kept, including for ids that no longer exist. `addReaction` and `deleteReaction` destructure `{ comment, resolvedReferences }` from the response, so reaction delete returns json, not 204.

## websocket events

`GET /comments/ws/subscriptions?resourceId={rid}` registers each socket against its resource id. add, update, delete, reaction add and reaction delete publish one json frame to every socket subscribed to that resource, including the sender's own tabs. frames use the client's visitor shapes: `{ type: "created", created: { comment, resolvedReferences } }`, `updated`, `reactionAdded` and `reactionDeleted` with the same payload, and `{ type: "deleted", deleted: { commentId } }`. the client ignores a created event whose comment id it already holds, so the sender does not see duplicates. bulk updates publish one `updated` frame per comment.

## smoke test contract

`786b00352eac4d7d36a1f22e4484326d5ad933333a069ad4f81ee92c81ff6ad5.js` supplies `resourceId`, `locator`, `nextPageToken` and `pageSize` to `getCommentsPageV2`. an empty request is invalid. the smoke test now expects HTTP 400 and the error envelope rather than a successful page.

## websocket handshake

`GET /comments/ws/subscriptions?resourceId={rid}` upgrades through `upgradeCommentsSubscription` in `server/services/comments.ts`. `server/index.ts` routes the request before HTTP service dispatch, and the per-socket handlers travel in the upgrade `data`. ordinary HTTP requests receive 426.

verified with `scripts/comments-ws/browser.cjs` (headless Playwright `chromium.launch()`, set `BASE` and `FOSSANTIR_ADMIN_PASSWORD` to log in): order 20's comments panel posts through HTTP, renders the comment immediately and after reload, the handshakes return 101 and the socket receives a `created` frame. a second tab on the same object showed the comment without a reload. the same run reports no console errors. earlier runs had the existing unload-policy, `useEventCallback`, Comments permissions and SmartProfilePicture errors on other timings, recorded in `docs/todo.md`. `server/test/comments.test.ts` covers the handlers and the frame sequence over a real socket.

Both batch page variants are traced in `server/test/comments-batch-page.test.ts`. They read live comments, preserve request order, isolate resources and locators, and return per-request continuation tokens. No batch page response is captured.

## attachments

`server/services/comment-attachment.ts` serves `POST /comments/api/v2/{resourceId}/attachments` and `GET /comments/api/v2/{resourceId}/attachments/{attachmentLocator}`. the client uploads `{content, mediaType, fileName}` with `content` as base64, and reads `{locator}` back. bytes are stored through the blobster blob store (postgres `kv`, namespace `blobster`) under a key scoped to the resource, and the download locator is `ri.comments.main.bucket.attachments/{resourceId}/{locator}` as the client builds it. uploads need write access on the resource, downloads need read access, and a locator from another resource returns 404. invalid base64, a bad media type or more than 10 MB return 400. covered by `server/test/comment-attachment.test.ts`.
