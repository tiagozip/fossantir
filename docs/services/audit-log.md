# audit log

fossantir's own audit trail of user actions. it is not a Foundry contract: `audit-export` has no client contract in the corpus, so this lives under `/fossantir/api/audit-log` and the `audit_log` postgres table (`server/db/migrations/075_audit_log.sql`, `server/lib/audit.ts`).

## what is recorded

- every non-read request that reaches `route()` in `server/index.ts`, after the response is known: actor id and username, auth kind (`session` or `token`), session and token ids, ip, user agent, method, path, response status, service (first path segment), rid (first `ri.…` in the path) and an outcome of `success`, `failure` (status 4xx/5xx) or `denied` (401/403).
- plain reads are skipped: GET/HEAD/OPTIONS and POST endpoints whose path looks like a read (`bulk`, `batch`, `search`, `query`, `pagination`, `preview`, `graphql`, `get*`, `list`, …). set `FOSSANTIR_AUDIT_READS=1` to record these too. static assets, patches and the audit log's own endpoints are never recorded.
- admin-only paths refused to non-admins (`denied`), and rejected bearer tokens (`auth.token-rejected`, with the reason in `detail`).
- authentication events from `server/lib/login.ts`: `auth.setup`, `auth.login.password` (success, failure, rate-limited), `auth.login.passkey`, `auth.login.oidc`, `auth.passkey.register` and `auth.logout`. failed password logins keep the attempted username in `detail.username`, never the password.
- `detail` keys that look like secrets (`pass`, `secret`, `token`, `key`, `authorization`) are redacted.
- writes are best effort: a failed insert is logged and never fails the request.

## endpoints

- `GET /fossantir/api/audit-log` (admin) returns `{values, nextPageToken}` newest first. filters: `actor` (id or username), `action`, `outcome`, `method`, `service`, `rid`, `path` (prefix), `since`, `until` (dates, 400 otherwise), `limit` (default 100, max 1000), `pageToken` (the previous `nextPageToken`). `format=csv` returns csv.
- `GET /fossantir/api/audit-log/export` (admin) returns csv of up to 1000 rows with `x-next-page-token`.
- `GET /fossantir/api/audit-log/<rid>` (admin) returns the entries for one resource.
- `GET /fossantir/api/audit-log/me` returns the caller's own entries, any user.
- `POST /fossantir/api/audit-log` `{action, rid, detail?}` appends a `client.<action>` entry for the caller and returns it with 201.
- `POST /fossantir/api/audit-log/prune` (admin) `{olderThanDays}` deletes older rows and records `audit.prune`.
- `FOSSANTIR_AUDIT_RETENTION_DAYS` prunes automatically at start and hourly.

## verification

`server/test/audit-log.test.ts` boots a real server and covers logins, failed logins, mutations with rid, skipped reads, denied calls, rejected tokens, paging, csv, self scope, client appends, logout and prune. a headless chromium session against the compass shell recorded the browser's own mutating calls under the signed-in admin with no page errors and no stub lines.

## gaps

- there is no audit UI: the client has no screen for it, so the log is reachable only through the api.
- reads are not audited by default and request bodies are not stored.
- `audit-export` still returns an empty page, see [audit-export.md](audit-export.md).
