# spark-configuration-service

`docs/reference/endpoints.json` registers `/spark-configuration-service/api`. the client binds `SparkProfileService` to `sparkConfigurationServiceApi` in nine bundles (for example `982a3f82ad7b…` and `a989b5ddf921…`); the routes are listed under scope below. no captured responses exist. this module returns a Conjure-style 404 for unknown endpoints.

This note describes the original registration pass. The routes are now backed by a PostgreSQL catalog and Compass project imports; see [spark-profile-service.md](../services/spark-profile-service.md). No client screen was verified. `/profiles` routes under `server/services/vector.ts` and `flink-profiles.ts` belong to other prefixes.

## scope

The client calls the routes below under this prefix, bound to `sparkConfigurationServiceApi`. They were read from the Conjure client tables in the bundles by following each `fetchClient(<client>, "sparkConfigurationServiceApi")` call to its service class. See the service note for inferred request and response shapes.

`SparkProfileService`:

- `GET /profiles` (listSparkProfiles)
- `GET /profiles/internal` (listInternalSparkProfiles)
- `GET /profiles/repo/{repo}` (listUsableSparkProfilesForRepo)
- `GET /profiles/repo/{repo}/containers` (listUsableContainerProfilesForRepo)
- `POST /profiles/containers` (listContainerProfiles)
- `POST /profiles/containerProfiles` (batchGetContainerProfiles)
- `POST /profiles/containers/valid-for-resources` (getValidContainerProfilesForResources)
- `GET /profiles/{name}` (getSparkProfile)
- `GET /profiles/families` (getAllSparkProfileFamilies)
- `POST /profiles/operations` (getSparkProfileOperations)
- `POST /profiles/operationsEnrollmentScoped` (getSparkProfileOperationsEnrollmentScoped)
- `POST /profiles/v2/operationsEnrollmentScoped` (getSparkProfileOperationsEnrollmentScopedV2)
- `POST /profiles/v2/containerOperationsEnrollmentScoped` (getContainerProfileOperationsEnrollmentScoped)
- `POST /profiles/import` (importSparkProfile)
- `POST /profiles/importContainer` (importContainerProfile)
- `POST /profiles/containerResourceThresholds` (resolveMaximumPossibleContainerConfigurationForProject)

bundles: `982a3f82ad7b…`
