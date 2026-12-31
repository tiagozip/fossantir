# ColumnStatsService

The four assigned `/contour/api/column-stats` operations evaluate the requested set or reference node through the Contour query engine. Enumeration groups real values and counts; statistics compute row count and type-specific numeric, string and date summaries. Each operation returns a job whose payload is available from StreamingResultsService. Contracts are from bundle `88c51e30...js`; there is no captured body.

`server/test/contour-column-stats-service.test.ts` verifies all four paths against the seeded orders dataset, including values, row counts, selected columns and numeric statistics. Traces show PostgreSQL reads and query computation.

`server/test/contour-column-stats-assigned.test.ts` also covers `get-column-suggested-values` (distinct values of a dataset column, narrowed by `columnsToFilter`) and the analysis parameter `enumerate` route, which resolves the parameter's `enumerationInfo` dataset and column and returns a job over the real values.
