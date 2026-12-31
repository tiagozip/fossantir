# VectorSparkConfigService

Service file: `server/services/vector-spark-config.ts`. Prefix: `/vector/api` (`vectorApi`).

Resolves Vector workbook and profile Spark configurations against stored Spark profiles (`spark-configuration-service:profiles`) and stored Vector profiles (`kv` `vector:profiles`):

- `POST /resolve-spark-config`: resolves `{ config }` from ordered `sparkProfiles`, execution-mode overrides (`INTERACTIVE` by default), deprecated config blocks, and request overrides.
- `POST /resolve-resource-config`: resolves `{ resources }`, deriving `cpu` and `memoryMb` from resolved `spark.executor.cores` and `spark.executor.memory` alongside profile resource blocks.
- `GET /resolve-spark-config/profile/{profileRid}/execution-mode/{executionMode}`: loads the stored Vector profile and resolves `{ config }` for the requested execution mode.
- `POST /resolve-spark-config-with-overrides/profile/{profileRid}`: inherits the stored Vector profile's `sparkProfiles` and `overrides` when omitted, merges request overrides on top, and returns `{ config }` without mutating the stored profile.
- `GET /resolve-spark-config/workbook/{workbookRid}/branch/{branch}/execution-mode/{executionMode}`: resolves `{ config }` from the branch's assigned profile and Spark settings, honoring optional `?profileOverride=` replacement.

`server/test/vector-spark-config.test.ts` exercises all five operations directly and through `router.dispatch` (confirming `vector-spark-config` runs ahead of any `/vector/api` catch-all), profile inheritance on override preview, branch `profileOverride`, and 404/400 Conjure error envelopes.
