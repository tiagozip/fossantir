# docker artifacts recall

`DockerArtifactsRecallService` runs under `/artifacts/api`, implemented by `server/services/artifacts.ts` using the existing `artifacts_objects` table.

- `POST /docker/recalls/recall` takes `{ artifact: { repositoryRid, imageId: { name, version } }, reason }`, persists the recall reason and timestamp, and returns 204.
- `POST /docker/recalls/unrecall` takes the same artifact identity, clears its recall reason and timestamp, and returns 204.
- `POST /docker/recalls/status` reads PostgreSQL and returns `{ recalled, recalledAt, reason }` for the selected image/version.

The client bundle confirms the artifacts base, request identity and recall reason. There is no captured recall body; the status response remains inferred. Missing artifacts return 404; invalid identities or missing recall reasons return 400. Existing access checks apply to reads and writes.

`server/test/docker-artifacts-recall.test.ts` uploads two tiny versions through the existing artifact service, verifies recall/unrecall persistence and version isolation, rejects invalid recalls without mutation, and verifies that status observes external PostgreSQL updates. All three operations returned successful traces with `state: ["pg"]` in the r15 verification. The unresolved operation inventory is stale for these routes.

The r16 traced regression reconfirms all three operations and additionally checks that recalling an already recalled image replaces its persisted reason, while attempting to unrecall a missing image leaves the existing recall intact.

The r17 regression sends the same upload, recall, status and unrecall requests through router dispatch rather than invoking the handler directly. All three recall operations succeed with PostgreSQL work, including version isolation and externally updated recall status.
