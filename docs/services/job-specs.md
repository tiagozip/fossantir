# JobSpecService

Mounted at `/build2/api/jobspecs` by `server/services/build2.ts`, with the saved-spec operations in `server/services/job-specs.ts`. Specs use the `build2/job-specs` postgres `kv` key, with `build2/job-spec-history` retaining the last submitted version even after current removal. Seeded specs are still derived from build runs as a fallback.

`put-jobspecs`, `put-jobspecs2`, `put-jobspecs-on-behalf-of` and `put-historical-jobspec` accept `{putJobSpecRequests: [spec]}`. A spec contains `rid`, `branch`, `workerType`, `inputSpecs`, `outputSpecs`, `computationParameters` and arbitrary additional client fields. Missing RIDs are generated. The on-behalf-of variant records the `On-Behalf-Of` header. Both remove endpoints accept `{jobSpecRids}` and remove current specs, preserving history. The put and remove handlers enforce dataset write access.

GET `/jobspecs/{jobSpecRid}`, `get-jobspecs`, `get-historical-jobspecs` and `get-jobspecs-for-datasets-and-branches` read current and historical entries by RID or output locator. `can-edit-jobspecs-with-workers`, `can-put-jobspecs` and `can-remove-jobspecs` answer RID-to-boolean maps based on existence and dataset write rights. Branch connecting/downstream/upstream node operations traverse input and output dataset locators, respecting branch, depth and ignored datasets. Connecting specs return `{jobSpec, branch}`; node queries return `{rid, jobSpecRid, datasetRid, branch}`.

The bridge paths and `putJobSpecRequests`, `jobSpecRids`, `datasetRid` and `branch` fields are in the frontend corpus. There is no captured response for these operations. Test: `server/test/job-specs-operations.test.ts` writes, retrieves, traverses and removes real specs.

The router contract test verifies historical and delegated writes with `On-Behalf-Of`, and checks that deleting one current spec preserves another and leaves the deleted spec's single-RID historical lookup intact. A traced run confirms all four requested write operations read or write postgres through the existing persistent map.
