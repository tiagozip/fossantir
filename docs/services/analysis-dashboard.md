# AnalysisDashboardService

The unresolved client paths belong to `/contour/api` and are already implemented by `server/services/contour.ts`. The bridge literals in the frontend corpus name `checkExportPermissions`, `storeOverrides`, `getOverrides`, `getDashboardAndLatestNodes` and `updateDashboard`; no matching captured response was found.

- `POST /dashboard/{analysisRid}` derives `canExport` from access to the analysis and its source datasets.
- `POST /dashboard/{analysisRid}/overrides` stores the supplied object in PostgreSQL KV and returns a new ID.
- `GET /dashboard/{analysisRid}/overrides/{id}` reads the analysis-scoped object; missing or cross-analysis IDs return 404.
- `GET /dashboard/{analysisRid}/session/{sessionId}` returns the persisted dashboard and current reference head nodes.
- `POST /dashboard/{analysisRid}/session/{sessionId}` updates the persisted dashboard, respecting version conflicts and session locks.

`server/test/contour-analysis-dashboard.test.ts` now dispatches every request through the router. The limiter-wrapped traced run passed three tests and 79 assertions. All five assigned operations produced successful traces with PostgreSQL activity or shared Contour memory. Assertions cover persisted edits, changing source heads, override isolation, version and lock conflicts, and permission changes. No duplicate backend or migration is needed.
