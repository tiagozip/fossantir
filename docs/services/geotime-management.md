# Geotime management

Seven operations under `/ai-fde/api/management` register, list, inspect, resolve, build and delete datasource registrations. Registrations persist in `geotime_datasources`; dataset contents, branches, schemas, permissions and query execution reuse the existing stores and engine. Build reads the selected branch, normalizes valid observations, and persists a materialized observation index with a build timestamp and computed track/observation counts.

The bundle specifies the verbs, paths, metadata query parameter and `{integrationRids}` to `{datasourceRids}` resolution shape. No Geotime response was captured. Other management shapes are local inferences: registration takes `{datasetRid, branch?, datasourceRid?, integrationRid?}` and optional `trackIdColumn`, `latitudeColumn`, `longitudeColumn`, `timestampColumn`; resolve/datasource takes `{datasourceRids}` and returns `{mapping}`. Missing registrations and branches fail rather than returning a canned success.

Tests: `server/test/geotime-management.test.ts`. Indexes support at most 100,000 rows and are explicitly rebuilt; registration changes invalidate them. This is a local index builder, not a remote Flink submission.
