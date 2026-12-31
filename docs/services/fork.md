# Fork service

The client `ForkService` paths are mounted under `/opus-server/api/fork` by the `forks` export in `server/services/vertex.ts`.

- `POST /fork` accepts a fork object or `{fork}`, persists it in PostgreSQL KV namespace `vertex-forks`, and returns `{forkRid}`.
- `GET /fork/{forkRid}` returns the saved fields and RID.
- `POST /fork/{forkRid}` accepts both direct and `{fork}` patches and atomically merges supplied fields, preserving omitted fields even during a concurrent status update, and returns 204.
- `GET /fork/{forkRid}/status` reads the saved status, defaulting to `OPEN`.
- `POST /fork/{forkRid}/status` stores a string or tagged status object and returns 204. A null status is rejected without modifying the fork.

The existing Vertex SQLite store remains a fallback for legacy and scenario-generated forks. Updating a scenario fork copies its existing fields into PostgreSQL while applying the patch, so subsequent reads preserve the scenario overrides. New writes use the existing PostgreSQL helpers. No captured response was available; the bundle supplies methods and paths, while the local merge semantics are inferred. `server/test/fork-service.test.ts` uses router dispatch, checks database readback and fork isolation, and traces all five listed operations with 2xx responses and PostgreSQL activity.
