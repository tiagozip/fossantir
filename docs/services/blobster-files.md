# Blobster files

`BlobsterFilesService` adds `GET /blobster/api/salt/{rid}/metadata` for previously uploaded blobs and `GET /blobster/api/ping` for a database health check. Metadata reflects the existing Blobster storage (bytes, MIME type and Compass resource filename/parent), with a 404 on unknown files. Salt documents without binary bytes are also recognized via the existing `blobster-salt` kv namespace. Ping reads the database clock rather than returning a static response. Metadata fields are inferred because there is no captured response for this method.

`POST /salt/autosave`, `PUT /salt/{rid}`, and `POST /salt/duplicate` persist either JSON or raw bytes according to `Content-Type`. Updating a salt resource replaces its prior representation, and duplicate copies the source representation and MIME type rather than storing a fixed placeholder.

Test: `server/test/blobster-files.test.ts`.
