# reportApi

base path: `/foundry-report/api`. the client calls the `ReportServiceAdapter`, `ConfigurationService`, `ReportAttachmentService`, `ReportLockService`, `ReportReplacementService`, and OT artifact endpoints (`bundles/frontend/efa58a03d32ff6b027864b3311069e4e7bca2214781daa5cce16ab4c82e7b2bc.js` and `f4be822e16618561365b4d67773d45788218bd528a6cc9b6b161c3f6f21cc56a.js`).

## covered endpoints

| method | path | notes |
| --- | --- | --- |
| GET | `/service/v0/type` | returns `{ type: "report" }`. |
| GET | `/service/v0/version` | returns `{ version: "1.0.0" }`. |
| GET | `/service/v0/generate-client-id` | returns `{ clientId }`. |
| POST | `/service/v0/create` | `createReport`. creates a report and registers it in compass. |
| POST | `/service/v0/create-autosaved` | `createAutosavedReport`. |
| GET | `/service/v0/{reportId}/has-creator` | `reportHasCreator`. returns `{ hasCreator, creatorUserId }`. |
| POST | `/service/v0/{reportId}/edit/title` | `editReportTitle`. updates title and syncs compass resource name. |
| POST | `/service/v0/{reportId}/edit/description` | `editReportDescription`. updates description and syncs compass resource. |
| POST | `/service/v0/{reportId}/edit/widget/{widgetId}/title` | `editWidgetTitle`. updates widget metadata title. |
| POST | `/service/v0/{reportId}/edit/widget/{widgetId}/description` | `editWidgetDescription`. updates widget metadata quill delta description. |
| DELETE | `/service/v0/{reportRid}` | `deleteReport`. deletes report and removes it from compass. |
| DELETE | `/service/v0/{reportRid}/widget/{widgetRid}` | `deleteWidget`. removes widget from report state and layout rows. |
| POST | `/service/v1/create` | `createReportV1`. creates report with optional `markings` query parameter. |
| POST | `/service/v1/create-autosaved` | `createAutosavedReportV1`. |
| GET | `/service/v1/list` | returns all seeded and created reports as an array. |
| GET | `/service/v1/{reportRid}` | returns the stored report or 404. |
| POST | `/service/v1/{reportId}/add` | `addWidgetToReportV1`. appends a widget to a row or creates a new row. |
| POST | `/service/v1/{reportRid}/duplicate` | `duplicateReportV1`. clones report state into a new report rid. |
| GET | `/service/v1/{reportRid}/duplicate/widget/{widgetRid}` | `duplicateWidgetV1`. clones a widget with a fresh `ri.report.main.widget.<uuid>`. |
| POST | `/service/v1/{reportRid}/widget/{widgetRid}/get-updated-widget-state` | `getUpdatedWidgetState`. updates and returns widget state. |
| POST | `/service/v1/{reportRid}/widget/{widgetRid}/update-status` | `getWidgetUpdateStatus`. returns `{ updateStatus: "CURRENT" }`. |
| POST | `/service/v2/{reportRid}/widget/{widgetRid}/update-status` | `getWidgetUpdateStatusV2`. returns `{ updateStatus: "CURRENT" }`. |
| POST | `/service/v1/{reportRid}/update` | `updateReport`. updates report title, description, and state. |
| GET | `/service/v1/{reportRid}/access` | `checkUserAccess`. returns permission flags (`canEdit`, `canView`, `canExportReport`, etc.). |
| GET | `/service/v1/{reportRid}/exportUpgrade` | `checkUserExportUpgrade`. returns `{ canUpgrade: true }`. |
| GET | `/service/v1/{reportRid}/params` | `getReportParameters`. returns `report.state.parameters`. |
| POST | `/service/v2/get/state` | `getReportState`. returns `{ reportRid, title, description, updatedAt, ...report.state }`. |
| POST | `/service/v2/replace/state` | `replaceReportState`. replaces `report.state` and records a snapshot. |
| GET | `/service/v2/{reportRid}/snapshots` | `getReportSnapshotTimes`. returns `{ snapshotTimes }`. |
| POST | `/service/v2/{reportRid}/restore` | `restoreReportFromSnapshot`. restores `report.state` from a snapshot timestamp. |
| GET | `/ot/artifact/_load/{reportRid}` | loads `{ artifact: report.state, revisionId }` for the OT engine. |
| POST | `/ot/artifact/_apply/{reportRid}` | applies `REPORT/*/V0` OT operations to `report.state` and increments `revisionId`. |
| GET | `/ot/artifact/_receive/{reportRid}` | returns operations since `lastRevisionId`. |
| GET, POST | `/longpoll/v0/_poll` | returns `[]` for widget lock long-polling. |
| GET | `/configuration/frontend` | returns `{ attachment, enabledWidgetCreators }`. |
| GET | `/configuration/attachment` | returns attachment size and mime-prefix rules. |
| GET | `/configuration/widget-backends` | returns `{}`. |
| GET | `/report-lock/all-locks/{reportRid}` | `getAllLocks`. returns `{ latestOffset, lockAndUsers }`. |
| POST | `/report-lock/lock-elements` | `lock`. acquires widget locks. |
| POST | `/report-lock/unlock-elements` | `unlock`. releases widget locks. |
| GET, POST | `/replacements/{reportRid}` | `getPrimaryReplacement` (GET) and `getReplacements` (POST). |
| POST | `/replacements/{reportRid}/link` | `linkReplacement`. links a replacement resource rid. |
| POST | `/replacements/{reportRid}/promote` | `promoteReplacement`. sets the primary replacement rid. |
| POST | `/replacements/{reportRid}/demote-primary-replacement` | `demotePrimaryReplacement`. clears the primary replacement rid. |
| POST | `/attachments/upload/v2/{reportRid}` | uploads an attachment and returns `{ attachmentRid, filename, mediaType, sizeBytes }`. |
| GET, DELETE | `/attachments/{attachmentRid}` | downloads or deletes an attachment. |
| GET | `/attachments/{attachmentRid}/exists` | `hasAttachment`. returns boolean. |
| GET | `/attachments/{attachmentRid}/metadata` | `getMetadata`. returns attachment metadata. |
| POST | `/attachments/{attachmentRid}/trash` | `setAttachmentTrashed`. updates attachment trash status. |

## shapes

- errors use the conjure shape `{ errorCode, errorName, errorInstanceId, parameters }`.
- `ReportState` (`S9` reducer and `Qf` deserializer in `efa58a03d32ff6b027864b3311069e4e7bca2214781daa5cce16ab4c82e7b2bc.js`) has `{ version, layout: { rowOrder, rows }, widgets, parameters, parameterOrder, mergedParameters, metadata: { creatorUserId }, preferences }`.
- each entry in `widgets` is keyed by `ri.report.main.widget.<uuid>` and has `{ type, metadata: { title, showTitle, description: { valueV2: { ops } }, showDescription }, parameters, state, widgetState }`.
- widget state schemas (`report.widget.v1.*` plugins):
  - `TEXT`: `{ version: "0.2.0", contentV2: { ops: Array<{ insert, attributes? }> } }`
  - `TABLE`: `{ version: "0.1.0", numRows, numColumns, data: string[][] }`
  - `MEDIA`: `{ version: "0.3.0", mimeType, sourceRid }`
  - `RESOURCE`: `{ version: "0.3.0", rid }`
  - `PAGE_BREAK`: `{ version: "0.0.1" }`
- `seedReports()` seeds two reports (`ri.report.main.report.00000000-0000-4000-8000-000000000001` and `ri.report.main.report.00000000-0000-4000-8000-000000000002`) into `reports` and registers them in compass under the home folder.
