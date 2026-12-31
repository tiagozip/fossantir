# foundry stats operations

The seven assigned stats routes use computed jobs, column statistics, and the query engine. The overlap endpoint groups distinct non-null values and returns the intersection count and the fraction of distinct left values present on the right. Its request and response shapes are inferred because no captured body or caller was found. See [foundry-stats](../data/foundry-stats.md) for request fields and job semantics. `server/test/foundry-stats-assigned.test.ts` verifies all seven routes with a committed CSV and traced memory or engine work.
