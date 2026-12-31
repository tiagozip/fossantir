# Spark Session

`SparkSessionService` handles workbook branch session cache routes under `/ai-fde/api/workbooks/{workbookRid}/branches/{branch}` (and `/vector/api/workbooks/{workbookRid}/branches/{branch}`):

- `GET .../cachedDataNodes` returns `{ cachedDataNodes: string[] }` for data nodes on the branch that have `shouldCache: true` and a materialized preview table in the branch's bounded in-memory session cache.
- `POST .../invalidateSparkModule` clears the materialized preview cache for that branch only and returns `204`.

The local implementation caches manual-entry preview tables, at most 32 nodes and 1,000 rows per node per branch. Cache contents are intentionally transient; workbook definitions and cache preferences use the existing PostgreSQL workbook store. It does not start or terminate remote Spark executors, and imported dataset previews remain uncached to preserve current authorization checks.

Updating or deleting a logic node, or disabling `shouldCache` on its data node, also evicts that node's cached preview. Missing workbooks and branches return `WorkbookService:WorkbookNotFound` and `WorkbookBranchService:BranchNotFound` (404).
