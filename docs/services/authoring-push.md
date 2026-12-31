# Authoring push events

`GET` and `POST /workbooks/{workbookRid}/branches/{branch}/authoringPushEvents` persist submitted events per workbook and branch in PostgreSQL. The Vector route delegates to the same service after verifying that the workbook and branch exist. GET supports `pageToken` and `pageSize`. The event response shape is inferred from the bundle's path and query parameters; no captured response is available. `server/test/authoring-push.test.ts` exercises both methods through router dispatch and verifies persisted payloads, pagination and workbook/branch isolation.
