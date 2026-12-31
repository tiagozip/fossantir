# Build state bulk overviews

`BuildStateService.getBuildsOverviewBulkV2` is `POST /job-tracker/api/builds/bulkV2`. The client sends an array of requests with `buildFilter`, optional `sort` and `limit`, receiving a corresponding array of `{buildDetails, buildCount, nextPageToken}`. Filters include the `filter` and `or` union forms observed in the bundles. Results read the existing shared build-run store rather than separate tracking state. Unknown build IDs produce empty results; counts are calculated before limits. Sorts support started and finished times.

`server/test/build-state-bulk-v2.test.ts` creates persisted runs and checks independent filters, ordering, counts, limits and OR selection. No captured response exists; the bundle consumers establish the array and count fields. Cursor pagination and the full filter vocabulary remain incomplete.
