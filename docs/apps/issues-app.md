# issues-app

shell `server/shells/issues-app.html`, route `/workspace/issues-app`.

## backend
the app relies on `/issues/api` and `graphql-gateway` (e.g. `IssueQuery`, `IssueSearchServiceV2`). the endpoints are implemented in `server/services/issues.ts` and `server/services/issues-gateway.ts` (issue search, tags, settings access, comments). a fresh database seeds two issues: `delay_min has null values` and `airports is missing coordinates`.

## client chunks
the issues runtime asks for the workspace chrome chunks 32903 and 96855 (NotificationListener), 92582 and 88525 (AIP Assist), which are not in the corpus. `scripts/shell-chunks/build-chunks.cjs issues-app` rebuilds them from other apps' bundles against `foundryIssuesAppJsonpFunction` with the hyperauto donor family, and `server/lib/shell-chunks.ts` serves them from `patches/issues-app/`. with those in place the route renders the open issue list with zero chunk 404s, console errors or stub calls.

## browser verification
sweep `/workspace/issues-app` directly; no issue rid or redirect is needed. on a fresh postgres database, chromium displayed both seeded issue titles and `Issues • Open (2)`. an authenticated `POST /issues/api/issues` created a third issue. on reload, `POST /issues/api/search/issues/v2/batch` returned its rid, and the client displayed its title and `Issues • Open (3)`. the sweep after the write still reported no chunk 404s, console or page errors, failed responses, or stub calls. this verifies the landing list, not every issue dialog or deep link.
