# monocle refresh

`RefreshService.refresh` maps to `GET /monocle/api/refresh`. It computes a current lineage snapshot through `server/lib/dataset-lineage.ts`, increments a monotonic timestamp and version, and persists all three in `kv` namespace `monocle`. `GET /monocle/api/refresh/status` reads the persisted clock without starting a refresh, and `server/test/monocle-refresh.test.ts` exercises both literal paths against persisted lineage updates. Its traced `/monocle/api/refresh` calls read and write Postgres, and the assertions prove that a newly persisted dependency appears in the refreshed snapshot.

Refresh and status calls now serialize through a PostgreSQL transaction advisory lock, so simultaneous refreshes cannot overwrite each other's version increments. The r15 test issues three concurrent refreshes, asserts distinct timestamps and consecutive persisted versions, and records successful `state: ["pg"]` traces. Other Monocle state writers do not share this lock; coordination with graph/settings writes remains separate work.

The generated client has no response type names beyond `refreshStartTimeEpoch`, `refreshing`, and `version`, inferred from the polling code in bundle `8584e23f7020d339b57f6c3ddd7280da77b69f2708433d42aee50878e8a65f0b.js`.
