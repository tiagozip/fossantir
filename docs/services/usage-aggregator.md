# usage-aggregator

Verification (r15): all thirteen `ProjectsResourcesAggregationService` operations are exercised through the router in `server/test/project-usage-flags.test.ts`. Storage tests compare totals before and after adding a 17-byte file, including indexed storage, and check usage-account and date exclusions. Workspace tests assert exact daily seconds and CPU-weighted reservations. Feature flags are read back after a Postgres configuration update. Traced successful requests show Postgres state for every operation. The operation inventory's unresolved/unhandled labels predate these implementations.

Service file: `server/services/usage-aggregator.ts`. Prefix: `/usage-aggregator/api` (`usageAggregatorApi` in `docs/reference/endpoints.json`).

The resource management app (`/workspace/resource-management`, main bundle `27e771f7...js`, usage table client in `5787a625...js`) reads usage through `UsageTableService` and `BillingMetadataService` on this prefix, and reads the billing entity, usage accounts and queues through graphql.

## Where the numbers come from

Raw project usage (`/usage/granular/project/{projectRid}`) reports completed build durations in wall seconds and catalog file sizes in bytes. Uncaptured transactions supply fallback durations only when no completed run claimed the transaction. `/projects/{projectRid}/usage` and `/metrics` report raw build seconds and storage bytes; unfinished runs are not billed as completed. The separate usage-table estimates convert measurements into billing units:

- Foundry compute, in compute-seconds. Every build2 runtime run on a dataset inside a project is one build on the day it finished, worth `max(wall seconds, 30) * 4 + bytes / 256`. Seeded committed transactions that do not belong to a runtime run are counted once with the same formula so initial demo data has visible usage.
- Foundry storage, in GB-months. Every dataset contributes `bytes / 1e9 / 30` for each day from its creation through the end of the range.
- Ontology volume is estimated from the size of datasets that back an object type.

Each usage row is attributed to the dataset's project, to the usage category `TRANSFORMS` for compute or `CATALOG_STORAGE` for storage, and to the one usage account `ri.resource-policy-manager..usage-account.fossantir-default`.

## REST endpoints

| Method | Path | Response |
| --- | --- | --- |
| GET | `/usage/table/model/{billingEntityRid}` and `/usage/table/model/project/{projectRid}` | `{ invoicedDimensions, availableCategoriesV2, usageCategoriesV2, categories, syntheticCategories, usageAccounts }` |
| POST | `/usage/table/model/{rid}/usage/summary`, `/currency/summary`, `/usage/granular` and the deprecated variants | `{ rows }`, see below |
| POST | `/usage/table/model/{rid}/top-resources` | `{ granularAttributions: { [rank]: { type: "compassResource", compassResource: rid } } }` |
| GET | `/usage/table/metadata/{rid}` | `{ invoicedDimensions, lastUpdated }` |
| GET | `/billing-metadata/...` | null, or `[]` for `/all/` |
| GET or POST | `/metrics`, `/projects/{projectRid}/usage` | the older fossantir-only totals, kept for compatibility |

The summary request is `{ aggregation, filter, timeBucketRange: { bucketPeriod, range: { startInclusive, endInclusive } } }`. `aggregation` is a list of `KEEP_TIMESERIES`, `KEEP_INVOICED_DIMENSION`, `KEEP_USAGE_ACCOUNT`, `KEEP_SUMMARY_ATTRIBUTION` and `KEEP_CATEGORY`, and each one adds a key to the row:

```json
{
  "invoicedDimension": "FOUNDRY_COMPUTE",
  "usageAccount": "ri.resource-policy-manager..usage-account.fossantir-default",
  "summaryAttribution": { "type": "project", "project": "ri.compass.main.folder.proj-demo" },
  "categoryV2": { "id": "TRANSFORMS", "defaultDisplayName": "Transforms" },
  "usage": { "total": 737, "timeseries": { "2026-11-01T00:00:00.000Z": 241 } }
}
```

`categoryV2` is an object, not a string. The client builds the usage category attribution from the row as is, then reads `id` to key the row and to look up the display name. A string makes every category row drop out, which left the "Top sources" card empty. The `id` values are the client's own usage category keys, so `TRANSFORMS` and `CATALOG_STORAGE` resolve to names without a warning.

The row's `summaryAttribution` holds the rid directly. The request filter wraps it one level deeper, `{ type: "project", project: { project: rid } }`, and the handler accepts that form. Timeseries keys are ISO timestamps at the start of each bucket, daily by default, Monday for `WEEKLY` and the first of the month for `MONTHLY`.

## Graphql fields

`usageResolvers` in the same file answers `billingEntities` and `billingEntity(rid)` through `server/services/graphql-gateway.ts` (see `docs/apps/control-panel.md`). There is one billing entity, `ri.resource-policy-manager..resource-management-enrollment.fossantir`. The client parses that rid and only shows the enrollment view when the type segment is `resource-management-enrollment`. It has `wasBillingMetadataEverSet: true`, which hides the "not quite ready" banner, a `usageDataAvailableUntil` of today at midnight UTC, no resource queues, and the default usage account owning the root namespace.

The analysis page reads its category lists (`availableCategoriesV2`, `usageCategoriesV2`) from the REST model above, not from graphql. Leaving them out throws `Cannot read properties of undefined (reading 'map')` on every aggregation. Each entry is `{ id, categoryId, defaultDisplayName, syntheticCategories }`.

`billingEntity.erasConfiguration.invoicedDimensionEras` holds one era from 2020-01-01 through the end of next year, with `COMPUTE_SECONDS` for compute and `GB_MONTHS` for the other dimensions. An empty list makes the client reject every date range as unsupported.

`UsageAccount` carries `isInternal` and `permissions { canEdit canEditAssignments }`, which the usage account selector needs to enable itself.

The persisted queries behind the analysis page (`UsageChartQuery`, `AnalysisUsageTableQuery`, `UsageAccountSelectQuery`, `LabelSelectQuery` and the project usage queries) are extracted from the bundles into `server/data/resource-management-queries.json` by `scripts/resource-management/extract-queries.ts`.

## Not done

- The "Export to dataset" dialog. The dialog's chunks are not in the bundle store.
- Resource management deep links still need the client to include the enrollment rid segment in the URL. Hitting `/workspace/resource-management/overview`, `/analysis`, `/reports`, `/usage-accounts`, `/labels`, `/aip-capacity`, `/aip-spend`, `/resource-queues` or `/data-deletion` directly lands on the bundle's own "Invalid URL" screen before any service call, so the remaining failures there are not server-side.
- On the canonical enrollment routes, the reports, usage accounts, labels, AIP capacity, AIP spend and resource queues pages still fail before any app-specific handler work because the bundle store is missing lazy-loaded assets. Playwright verification on port 6337 reproduced 404s for `384ed3db5ecc79e7e7d04b69ad1c10133c5987f2a4b7275e0eef355e42bc6d7f.js`, `b9ce8fd04b6f20e298d9a856a4d87afac9cfe956be0498c9bfcfe6d21e445d0d.js`, `14b48ebd719189f5dac574da700d6c0b414bf67371b255bcb369310cb84128ba.js`, `83d76d862f2751e4733f49860afdce180af6a40e492fd92d4d449e6bdd2cfc83.js`, `da858b4d663c6077e929ac08a7b53e023002096222127deb5678dfd983d942a1.js`, `4a6410bcc71b41e36257d7904163c8d606ebca404dae45064bcb7d565bc2e2a6.js`, `7f25ae6e1536989cc76b634652c6602b007ec237493b91cc369dd873c3e3ea88.js` and shared chunk `e87b7b1d1fb42598a9b6b29ab571ce7ee04cc14d2c53c07cc0682a8cc9c1db55.js`.

## granular resource usage

`5787a625...js` loads ranked attributions from `top-resources`, passes them as `granularResources` to `/usage/granular`, and reads `row.granularAttribution`. `0467621...js` and `4b85cf22...js` identify dataset resources with the Conjure union `{ type: "compassResource", compassResource: rid }`.

the handler now filters usage to the requested resources and groups each resource into its own row with that attribution. an empty resource selection returns no rows. the ranking respects dimension, category, project, day-based rank window and inclusive rank bounds. browser verification on port 5321 showed named datasets in "Top resources" with compute totals, including orders at 125 compute-seconds. the resource management page emitted no console errors in the final verification.

## rounding

event amounts are rounded to 2^-32 before they are summed, so the sum of the `granular` rows for the top resources never exceeds the `summary` total for the same filter and period. without it float drift made the client log "Total granular usage for the top 10 resources is greater than the total usage".

Assigned BillingMetadataService and UsageTableService reads now resolve per-enrollment or per-project metadata persisted in the PostgreSQL kv store. Currency, invoiced dimensions, era bounds and last-updated timestamps are no longer generated on every request. Focused operation tests seed different enrollment and project policies and assert scoped responses.
## table operation semantics and verification

All fourteen assigned currency, usage and project table operations are covered by `server/test/usage-table-ops180.test.ts`. The tests populate the existing resource, file and build-run stores with two projects and three tiny datasets, then assert computed totals, project isolation, resource selection and inclusive ranking pages. Traced calls return 200 with compute evidence; currency calls additionally read PostgreSQL billing metadata.

- Deprecated `/{usage|currency}/{invoicedDimension}` and `/granular/{invoicedDimension}` variants restrict events to the path dimension, intersected with the request filter.
- `/usage/top-rows`, `/currency/top-rows` and deprecated `/{dimension}/top` sort aggregated rows by descending total and accept one-based inclusive `fromRowInclusive` and `toRowInclusive` bounds (`limit` is an alternative upper bound). These fields have no surviving client call site, so this is a local compatibility policy.
- Granular variants always group by dataset, even when `granularResources` is omitted. A provided empty selection returns no rows. Project scope intersects rather than overrides attribution filters.
- Currency amounts use `invoiceConfiguration.unitPrices` persisted in `usage-aggregator:billing-metadata` for the enrollment or `project:<rid>`. Values are currency units per usage unit, not upstream invoice rates. Local defaults are 0.001 per compute-second, 0.025 per GB-month of catalog storage and 0.05 per GB-month of ontology storage. These are estimates, not actual metering or foreign exchange conversion.
- `KEEP_USAGE_ACCOUNT` and the usage-account filter use existing resource-policy-manager project assignments.
- Project `top-resources` supports the client's `startDate` as well as day, week and month rank windows, deterministic ties and inclusive one-based rank bounds.
- Invalid date ranges, inverted rank bounds and ranges exceeding ten years return 400 instead of performing an unbounded event scan.

No captured usage-table bodies exist locally. Bundle contracts and consumers read the existing `{ rows: [{ usage: { total, timeseries }, ...attribution }] }` and `{ granularAttributions }` shapes.

## project buckets

`POST /usage/projects/{all-projects|all-visible-projects|usage-account-projects}/{disk|indexed-storage}` returns `{usageByProject: {rid: {data: {bucket: bytes}, total}}`. Bytes are allocated to the committing transaction's day, week or month (`period`); indexed storage counts files in datasets backing ontology types. Both projects and datasets are checked for read access. `usageAccountRid` uses the resource policy manager assignment; `projectRids`, `startInclusive`, and `endInclusive` narrow the report.

- `GET /usage/projects/feature-flags` (`ProjectsResourcesAggregationService.getFeatureFlags`) reads and persists `IS_INTERNAL_TABLES_ENABLED` under `kv` (`usage/project-feature-flags`), defaulting to `false`.

### Project resource aggregation

All-project, visible-project, and usage-account views share the same project authorization checks; account views also filter by the current assignment. Disk and indexed-storage buckets measure bytes of committed files. Interactive-compute buckets measure workspace deployment seconds, clipped to the requested interval and split at UTC bucket boundaries. Reserved usage weights those seconds by the current project profile CPU count (one by default). These are local estimates over retained deployments, not a historical billing ledger: deleted deployments and old paused deployments without a pause timestamp are not counted. Feature flags use the persisted usage settings.

## project usage buckets

A focused operation rescore resolved all 13 `ProjectsResourcesAggregationService` operations to `usageAggregatorApi` and verified them through successful router calls with PostgreSQL trace evidence. The earlier unresolved inventory did not reflect the existing handlers.

The twelve `ProjectsResourcesAggregationService` bucket operations compute from live state. Disk and indexed-storage buckets sum committed dataset files under readable Compass projects, with indexed storage restricted to object-backed datasets. Reserved-resource and interactive-compute buckets split code workspace sessions by day, weighting reserved resources by the stored project CPU profile. All scopes honor `projectRids`, time bounds and `usageAccountRid` where applicable. Invalid dates, inverted time intervals, unsupported periods, and malformed project RID selections return `Default:InvalidArgument` instead of an empty or misleading report. `server/test/project-usage-flags.test.ts` covers every operation and the persisted feature flag record. For all six workspace views it checks both a window spanning midnight and a shorter window that clips both ends of the same session.
