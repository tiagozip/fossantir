# Spark profile service

`SparkProfileService` is mounted at `/spark-configuration-service/api`. Its spark and container profile catalogs live in the shared PostgreSQL `kv` table. A small default catalog is inserted only when a catalog is empty; tests and administrators can add profiles through the exported `saveSparkProfile` store helper.

The client contract exposes reads rather than profile administration. `GET /profiles`, `/profiles/internal`, `/profiles/{name}`, `/profiles/families`, and both repository routes read the catalog. Families group records by `family`; repository results use `repositoryRids` and also include profiles imported into the repository's Compass project.

Container requests accept `profileNames` or `containerProfileNames`. `/containers/valid-for-resources` compares requested `resources.cpu` and `resources.memoryMb` to profile resources. `/containerResourceThresholds` computes per-project maxima from eligible profiles. A profile may restrict eligibility with `projectRids` or `enrollmentRids`.

Imports accept the client-observed `{projectRid, profileName}` and `{projectRid, containerProfileName}` requests. They require a real writable Compass project and persist profile RIDs in the existing Compass project-import store. Repeating an import is idempotent. Operation responses are `{profileOperations: Record<string, Array<"VIEW" | "USE" | "IMPORT">>}`: missing or enrollment-ineligible names get no operations, imported profiles can be used, and writable projects can import eligible profiles.

No captured responses exist. Resource fields and operation values were inferred from client call sites; the `VIEW`, `USE`, and `IMPORT` enum is present in the bundle.

The unfiltered listing returns Spark profile names and RIDs in name order. Container profiles are kept out of that listing.
