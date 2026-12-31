# foundry-stats

Service file: `server/services/foundry-stats.ts`. Prefix: `/foundry-stats/api` (`foundryStatsApi` in `docs/reference/endpoints.json`).

## Endpoints

| Method | Path | Client call | Notes |
| --- | --- | --- | --- |
| GET | `/stats/datasets/{datasetRid}/branches/{branch}` | `getDatasetStats(datasetRid, branch, endTransactionRid, schemaId)` | Reads `endTransactionRid` and `schemaId` from the query. Returns `ABSENT`, `PENDING`, `RUNNING`, `FAILED` or `SUCCEEDED` StatsV1. |
| POST | `/stats/datasets/{datasetRid}/branches/{branch}` | `computeStats(...)` | Starts an async job keyed by dataset, branch, `endTransactionRid` and `schemaId`, then returns the current StatsV1 wrapper. |
| GET | `/stats/recent/datasets/{datasetRid}/branches/{branch}` | `getRecentDatasetStats(...)` | Mirrors the dataset stats wrapper for the "recent" route the bundles expose. |
| GET | `/stats/datasets/{datasetRid}/branches/{branch}/columns/{columnName}` | `getColumnStats(...)` | Returns a column wrapper with `status` plus `succeededColumnResult` or `failedResult`. |
| POST | `/stats/batch/{datasetRid}/branches/{branch}/columns` | `getColumnStatsBatch(...)` | Returns a map keyed by column name. |
| GET | `/stats/recent/datasets/{datasetRid}/branches/{branch}/columns/{columnName}` | `getRecentColumnStats(...)` | Same column wrapper on the recent route. |
| POST | `/stats/batch/recent/datasets/{datasetRid}/branches/{branch}/columns` | `getRecentColumnStatsBatch(...)` | Returns a map keyed by column name for the recent route. |
| POST | `/stats/batch/stats` | `getDatasetStatsBatch(...)` | Accepts either a top-level array or `{requests}` and returns a keyed map of StatsV1 wrappers. |
| POST | `/stats/overlap` | `getColumnOverlapStats(...)` | Computes exact distinct-value intersection count and left-column overlap ratio with the query engine. |
| POST | `/computed-stats-v2/get-v2` | `getComputedDatasetStats({datasetRid, branch, endTransactionRid})` | Returns the StatsV2 shape with `rowCount` and `sizeInBytes`. Called through the `foundryStatsApi` client. |
| GET | `/stats/usage/datasets/{datasetRid}` | none | fossantir addition, no client caller found in the bundles. |

Unknown datasets and unknown branches return a 404 with a Conjure-style error body (`errorCode`, `errorName`, `errorInstanceId`, `parameters`). Paths not listed here fall through to the router's default handling.

## Shapes

StatsV1 (the `status` and `result` wrapper the client reads as `statsV1`):

```json
{
  "status": "SUCCEEDED",
  "result": {
    "type": "succeededDatasetResult",
    "succeededDatasetResult": {
      "stats": {
        "rowCount": { "type": "exactValue", "exactValue": { "value": 3 } },
        "columns": {}
      }
    }
  }
}
```

StatsV2 (read by the client as `statsV2.computedDatasetStats`):

```json
{ "computedDatasetStats": { "rowCount": 3, "sizeInBytes": 70, "columnStats": {} } }
```

The client's value helper (`eM` in the catalog bundle) accepts `exactValue`, `approximateGenericValue` and `approximateGaussianValue`. The current service still emits only `exactValue`.

Usage (fossantir addition):

```json
{
  "datasetRid": "ri.foundry.main.dataset.flights",
  "statsRequestCount": 0,
  "branchCount": 1,
  "transactionCount": 1,
  "committedTransactionCount": 1,
  "fileCount": 1
}
```

`statsRequestCount` counts stats requests served by this process since startup. It resets on restart.

## How the numbers are computed

- Files come from the store's `files` array. A file counts only when its `transactionRid` belongs to a `COMMITTED` transaction on the requested branch. With `endTransactionRid`, only that transaction counts.
- `sizeInBytes` sums `sizeBytes` of those files. `fileCount` is the number of those files.
- `rowCount` counts non-empty lines. For `.csv` files, the header line is excluded. Other file types count every non-empty line.
- Column wrappers reuse the stored dataset job state, so columns are `ABSENT` until a matching compute job finishes.
- `getColumnOverlapStats` accepts `{requests}` entries with `datasetRid` (or separate `leftDatasetRid` and `rightDatasetRid`), column names and optional branch names. It groups distinct values through the query engine and returns exact intersection count and ratio.

## Not covered

The remaining known gaps are column-stat completeness and approximation policy:

- `computeStats` now runs asynchronously and the client can observe `PENDING` and `RUNNING`, but the server still computes only exact values.
