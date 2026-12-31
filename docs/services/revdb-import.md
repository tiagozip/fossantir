# RevDB import

`RevDbImportService` is implemented under `/ai-fde/api/revdb-import`. Imports are persisted in the database-backed key/value store. Enabling an import records its namespace and supplied configuration; reads and namespace listing return that state. Configuration, pause, parse/import cancellation and debug reruns, parse builds, replacement mode, and reimport object selection all update the same record. Deleting an import removes it and later reads return a Conjure not-found response.

- `PUT /revdb-import/enable`, `GET /revdb-import/{importRid}`, `GET /revdb-import/{namespaceRid}/all`, `DELETE /revdb-import/{importRid}`
- `PUT /revdb-import/{importRid}/config`, `PUT /revdb-import/{importRid}/pause`, `GET /revdb-import/{importRid}/status`
- `POST /revdb-import/{importRid}/pxml-parse/build`, `PUT /revdb-import/{importRid}/cancel-running-parse-job`, `PUT /revdb-import/{importRid}/rerun-parse-job-with-debug`
- `PUT /revdb-import/{importRid}/cancel-running-import-job`, `PUT /revdb-import/{importRid}/rerun-import-job-with-debug`
- `PUT /revdb-import/{importRid}/pxml-import/replacement/start`, `PUT /revdb-import/{importRid}/pxml-import/replacement/stop`
- `PUT /revdb-import/reimport/{importRid}`, `PUT /revdb-import/reimport/{importRid}/disable`, `GET /revdb-import/reimport/{importRid}/objects`

The inferred job states are `NOT_STARTED`, `RUNNING`, `SUCCEEDED`, and `CANCELED`; an import can additionally be `ENABLED` or `PAUSED`. The client contract identifies paths and request-bearing operations, but no captured success body exists, so response field names beyond the import identifiers are compatibility-oriented local semantics.
