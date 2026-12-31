# comment attachments

The operation extractor explicitly binds `CommentAttachmentService` to `commentsApi`. The r17 traced test adds an empty-file upload/download round trip and verifies that PostgreSQL preserves the empty byte sequence. Both assigned operations are live and verified.

`CommentAttachmentService` runs under `/comments/api` in `server/services/comment-attachment.ts`.

- `POST /v2/{resourceId}/attachments` accepts `{fileName,mediaType,content}` with canonical base64 content, validates the media type and 10 MiB limit, checks resource write access, and stores bytes through the existing Blobster PostgreSQL KV store. It returns `{locator}`.
- `GET /v2/{resourceId}/attachments/{attachmentLocator}` returns the stored bytes as `application/octet-stream`. The locator returned by upload works directly; the legacy `ri.comments.main.bucket.attachments/<resourceId>/<locator>` form also works when URL-encoded. Lookup is resource-scoped and requires read access.

The client bridge provides a JSON upload body and expects an octet-stream download. No captured attachment response exists; upload fields remain inferred. `server/test/comment-attachment.test.ts` dispatches through the router, verifies text and binary round trips, PostgreSQL persistence, distinct locators, malformed content rejection and cross-resource isolation between two existing writable Compass resources, including independent uploads to each. It also compares a repeated download to the bytes persisted in PostgreSQL and asserts the octet-stream response type. Both operations show PostgreSQL activity in traced router tests; the unresolved inventory labels are stale. The r16 verification also rejects an invalid media type and confirms rejected uploads leave previously stored attachment bytes intact.
