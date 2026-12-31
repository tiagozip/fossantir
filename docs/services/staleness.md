# Staleness

The dataset checker test sends JSON through the router at `build2Api` and its compatibility alias. It verifies that committed heads advance independently of open transactions and that missing datasets are reported as stale. The `build2Api` operation scores live from shared catalog state and computation.

The workbook staleness test calls `vectorApi` through the router. It verifies that an output turns stale after an upstream commit and becomes fresh after rebuild. It also checks node filtering and branch-local materialization. The traced calls record Postgres-backed workbook state.

The r16 ops-065 pass re-verified `StalenessCheckerService.checkStaleness` (`build2Api`) and `StalenessService.getStalenessInfo` (`vectorApi`) through extract, probe and build: both score handled, live and verified. The checker test now also asserts that an unknown dataset reports `latestTransactionRid: null, isStale: true` next to a known one in the same request.

The ops-067 dataset checker verification also checks a missing expected transaction against a populated branch. Extraction now explicitly maps `StalenessCheckerService` to `build2Api`; traced successful checks read shared dataset/transaction state rather than returning a canned flag. The workbook regression clones a feature branch and confirms that its materialization transaction changes only that branch's freshness, while the default branch remains fresh.

The r14 ops-069 verification covers `StalenessCheckerService.checkStaleness` and `StalenessService.getStalenessInfo`. Both routes are tested against dynamic transaction commits, confirming that open transactions do not advance branch heads and that downstream workbook data nodes flip between stale and fresh as upstream and output datasets commit. Operation extraction maps workbook staleness to `vectorApi`, independently of dataset lineage staleness on `monocleApi`.

All three staleness operations compare committed transaction heads from `server/lib/store.ts`, through `server/lib/dataset-staleness.ts`.

- `POST /monocle/api/staleness {rids, branch?}` (StalenessService.getStaleness) walks `lineageEdges()`. `parentOutOfDateCause` and `ancestorOutOfDateCause` are `{isDataOutOfDate: true, ...}` when a direct parent or any ancestor has a committed transaction newer than the dataset's own head, and `null` otherwise.
- `POST /vector/api/workbooks/{rid}/branches/{branch}/get-staleness {nodeIdsFilter?}` (StalenessService.getStalenessInfo) returns `{[dataNodeId]: {isDataStale}}`. A node is stale when it has never been materialized, or when an input node's dataset is newer than its own.
- `POST /build2/api/staleness/check {datasets: [{datasetRid, branchId?, transactionRid?}]}` (StalenessCheckerService.checkStaleness) reports each dataset's latest transaction and whether the given transaction is behind it. The bundle constructs this client with `build2Api`; the existing `/ai-fde/api/staleness/check` remains as a compatibility alias. No client caller exposes the real body, so this shape is ours.
