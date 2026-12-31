# audit log export

`/audit-export/api` exports the rows of the `audit_log` table that [audit-log.md](audit-log.md) describes. every export route is admin only. the handler lives in `server/services/audit-export.ts`, the chain in `server/lib/audit.ts`, and the tests in `server/test/audit-log-export.test.ts`.

## endpoints

- `POST /audit-export/api/jobs` starts an export. body: `format` (`ndjson`, the default, or `csv`), `since` and `until` (dates on `ts`), `user` (id or username), `service` (first path segment, such as `compass`) and `operation` (the `action` value, such as `post compass`). returns 202 with the job, status `queued`. a bad format or date returns 400.
- `GET /audit-export/api/jobs/<id>` returns the job: `status` (`queued`, `running`, `succeeded` or `failed`), `rowCount`, `bytes`, `sha256`, `error` and the filters.
- `GET /audit-export/api/jobs/<id>/download` returns the body once the job succeeded, with `x-export-sha256` set to the body hash. 409 until then.
- `GET /audit-export/api/pipeline-status` returns `status` (`ACTIVE` once the log holds events, `INACTIVE` before), `events`, `lastEventAt` and `chainHead`.

the base path `GET /audit-export/api` still returns an empty page, and unknown paths keep the `AuditExportService:ExportNotFound` 404.

## hash chain

every row stores `prev_hash` and `hash`. the hash is a sha256 over the previous row's hash and the row's id, timestamp, action, outcome, actor, auth kind, session, token, ip, user agent, method, path, status, service, rid and detail with sorted keys. inserts run in one transaction under a postgres advisory lock, so ids, timestamps and the chain follow the same order.

`verifyChain()` in `server/lib/audit.ts` walks the table in id order. it returns `{ok: true, checked, unchained, anchorId, headHash}` or the first broken row as `{ok: false, checked, brokenAt, reason}`:

- `hash`: the row was edited.
- `link`: a row before it was removed.
- `unhashed`: a row without a hash follows a hashed one.

## limits

- pruning the oldest rows keeps the rest verifiable, because the oldest remaining row becomes the anchor.
- removing the newest rows is not detectable from the table alone. copy `chainHead` from `pipeline-status` somewhere else to catch that.
- rows written before the chain have no hash. they count as `unchained` and are not verified.
- the columns come from `ensureChain()` in `server/lib/audit.ts` with `alter table ... add column if not exists`, not from a numbered migration.
- every write takes the same advisory lock, so audited writes run one at a time.

## jobs

jobs run in the server process and keep their state in the kv namespace `audit-export`. a job that was queued or running when the server restarted stays in that state. exports are capped at `FOSSANTIR_AUDIT_EXPORT_MAX_ROWS` rows (default 20000). a larger export fails with a message to narrow the filters. a finished export writes an `audit.export` row to the log.

the graphql `auditLogV2PipelineStatus` answer is unchanged. the REST `pipeline-status` route is a fossantir design, not a captured Foundry response.
