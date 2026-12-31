# MmEnvironmentService

`server/test/mm-environments.test.ts` exercises all 14 operations through router dispatch with full client paths. The traced lifecycle verifies Postgres activity for each operation, enrollment absence, player hydration and both reconnection modes, installation plan generations, uninstall state, and deletion readback. Installations are local Apollo plans, not remote infrastructure provisioning.

`server/services/mm-environments.ts` implements the 14 `MmEnvironmentService` operations under `/ai-fde/api/enrollments`:

- `GET /enrollments/{enrollmentRid}/enabled`: checks enrollment existence in `server/lib/enrollment-store.ts`.
- `GET/POST /enrollments/{enrollmentRid}/mm-environments`, `PUT/DELETE /enrollments/{enrollmentRid}/mm-environments/{mmEnvironmentId}` and `GET /enrollments/{enrollmentRid}/unconnected-mm-environments`: manage enrollment-scoped environments in Postgres KV (`mm-environments` namespace).
- `GET /enrollments/{enrollmentRid}/mm-environments/{mmEnvironmentId}/players`, `POST .../players/hydrate`, `POST .../reconnect/players` and `POST .../reconnect/privileged`: persist players and connection state.
- `GET /enrollments/{enrollmentRid}/spaces/{spaceId}/mm-environments` and `POST /enrollments/{enrollmentRid}/mm-environments/{mmEnvironmentId}/spaces/{spaceId}/{install,retry-install,uninstall}`: record installation status per space and append Apollo entities and plans via `server/lib/apollo-store.ts`.
