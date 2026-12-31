# WorkbookService

The `hubbleApi` paths `POST /insight/workbook/{workbookRid}/update` and `GET /insight/workbook/{workbookRid}/versions` are covered by `server/test/insight.test.ts` with explicit operation paths. Updates require consecutive parent/new version numbers and reject stale writes. Version history now stores immutable snapshots, including version zero, on the existing Insight Compass resource, persisted by the shared resource store. History returns `{versions,nextPageToken}` with version, author, timestamp and workbook snapshot per entry; no captured history response exists, so entry metadata is locally inferred.

Tests rename a tab, reject a stale update and read both the original and edited snapshots. Traced successful calls show PostgreSQL state. Publishing still only returns the current version; it does not maintain a separate published snapshot.
