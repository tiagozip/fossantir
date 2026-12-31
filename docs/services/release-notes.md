# ReleaseNotesService

`POST /documentation/api/v2/release-notes/paginationV2` filters persisted release notes by product and supported application IDs before applying offset/pageSize. `POST /v2/release-notes/date` also accepts date or inclusive startDate/endDate bounds. Responses retain the captured `{releaseNotes,nextOffset}` shape, with null at exhaustion.

The existing captured notes seed the PostgreSQL kv store on first read. `server/lib/release-notes.ts` exposes local ingestion helpers for notes and media. `POST /v2/release-notes/media` reads registered filename/mediaFilename bytes and returns application/octet-stream, or 404 for missing media. No remote images are fetched. Media and date request fields are inferred; only the pagination response and paginationV2 caller fields are present in captures/call sites.

`server/test/release-notes.test.ts` verifies application filtering, disjoint pages, date selection and exact persisted media bytes. All three operations record PostgreSQL activity under the operation tracer.
