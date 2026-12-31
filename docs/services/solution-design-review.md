# solution design diagram review

`SolutionDesignDiagramReviewService` stores the AIP chat messages shown beside a diagram. the client reaches it through `solutionDesignApi`, so the routes are `/solution-design/api/diagram-review/...`, handled by `server/services/solution-design-review.ts`.

- `POST /diagram-review/{diagramId}/message`: needs `role` and `content`. the server assigns `messageId` and `timestamp` and answers `{message}`.
- `GET /diagram-review/{diagramId}?pageSize&pageToken`: `{messages, nextPageToken}` in insertion order, the token being a nonnegative integer offset. Invalid offsets and page sizes outside 1–1000 return 400 rather than skipping messages.
- `GET` and `DELETE /diagram-review/{diagramId}/{messageId}`: one message, or a 404 `MessageNotFound`.
- `DELETE /diagram-review/{diagramId}`: clears the thread.

State lives in per-diagram kv namespaces `solution-design-review:<diagramId>`. Tests verify the second pagination page, diagram isolation, and deletion from PostgreSQL as well as the five operation round trips. All five operations run through the shared dispatcher and produce PostgreSQL activity in the traced tests. The extractor pins this service to `solutionDesignApi`. Paging preserves the stored message fields, including the parent ID on a reply.
