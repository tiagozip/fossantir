# Report attachments through AI FDE

`GET /ai-fde/api/attachments/{attachmentRid}/metadata` reads the same attachment as the report service, and `POST .../trash` accepts `{trashStatus: boolean}` to trash or restore it. Upload and delete use the same store; data and metadata persist per attachment in PostgreSQL. Trashed attachments fail download and return false from the exists endpoint. Responses preserve the report service's metadata fields.

`/ai-fde/api/configuration/frontend`, `/ai-fde/api/configuration/attachment` and `/ai-fde/api/configuration/widget-backends` delegate to the report service and read overrides from the `report-configuration` PostgreSQL kv namespace (`frontend` and `widget-backends`), falling back to the built-in attachment limits and widget creators.

Tests: `server/test/ops-034-attachments.test.ts` and `server/test/ops-033-report-configuration.test.ts`.
Test: `server/test/ops-034-attachments.test.ts`.

The delete contract test checks that a restored attachment is removed and is no longer reported as present.
