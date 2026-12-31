# AnalysisDatasetService

`POST /contour/api/datasets/batch/refs/update-outdated-datasets-for-ref-rids` is implemented by the existing `server/services/contour.ts` handler. The frontend bridge names it `batchUpdateOutdatedDatasetsForRefRids`; the endpoint was unresolved in the inventory, not absent from the backend. No matching captured response was found.

The operation resolves all supplied reference IDs before changing state, updates source freshness fingerprints, bumps selected reference versions and persists the Contour PostgreSQL KV snapshot. It returns per-reference update results including `updatedRef`. It accepts a reference-ID array and the existing `refRids` wrapper. Invalid bodies return 400; missing references return 404 without partial updates. Empty batches leave references unchanged.

`server/test/contour-analysis-dataset.test.ts` now calls through the router and additionally checks wrapped input, selected versus unselected references, and persisted versions. The limiter-wrapped traced run passed eleven tests and 251 assertions. The assigned operation returned 200 with `state: ["pg"]`, shared Contour memory and compute activity. No parallel store or migration is needed.
