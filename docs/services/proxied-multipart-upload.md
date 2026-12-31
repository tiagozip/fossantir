# proxied multipart upload

`ProxiedMultipartUploadService` is served at `/mio/api/uploads/proxied`; its generated client contract was inferred from the MIO bundles.

- `PUT /parts/{partId}` requires `UploadToken`, stores the binary part in Postgres and returns its SHA-256 `{etag}`. Re-uploading a part replaces it.
- `POST /complete` checks the body `{parts: {partId: etag}}`, orders and joins those parts atomically into `proxied_uploads`, and rejects missing/mismatched parts. Uploads are locked while a part or completion is processed, so a concurrent part cannot race with completion.

Completion is retryable after a missing part: it returns `MediaSetService:PartNotFound`, retains the other parts and leaves the upload pending. The router test checks the retained bytes before retrying with a valid manifest.

Upload tokens are created by the existing `MediaSetService` operation `POST /media-set/{mediaSetRid}/initiate-proxied-multipart-upload`. Its confirm operation decrypts AES-CTR client uploads, creates the media item in the existing MIO store, and removes the completed staging row. Tests cover initiation, the exact SHA-256 etag and staged bytes for each out-of-order part, two-part completion, duplicate completion, encrypted confirmation, media-store contents, and Postgres cleanup.
