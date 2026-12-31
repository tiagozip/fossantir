# checkpoints-app

`/workspace/checkpoints-app` is served from `server/shells/checkpoints-app.html`.

## routes and local setup

`server/shells/checkpoints-app.html` declares `<base href="/workspace/checkpoints-app/">`, which React Router v6 reads via `document.getElementsByTagName("base")[0]` to set `basename="/workspace/checkpoints-app/"`. visiting `/workspace/checkpoints-app` without a trailing slash previously failed to match that `basename` and left the main area empty. `server/index.ts` now redirects `/workspace/checkpoints-app` to `/workspace/checkpoints-app/` (which in turn navigates to `/workspace/checkpoints-app/view`), and `/workspace/checkpoints-app/config` renders the Configuration tab.

## endpoints covered

- `PUT /compass/api/hierarchy/v2/batch/namespaces` and `/hierarchy/v2/batch/namespaces/include-trash` in `server/services/compass.ts` return decorated namespace entries with `owningOrganizations: [org.rid]` (fixing the `ReferenceError: org is not defined` 500 on load).
- `PUT /multipass/api/organizations/v2/metadata` and `PUT /multipass/api/organizations/v2/all` in `server/services/multipass.ts` return organization metadata keyed by `org.rid` (`{ [rid]: { organizationRid, displayName, name, description, host, markingId, administrators } }`) so `checkpoints-app` resolves the signed-in user's primary organization without logging `Error fetching the user reviewable orgs`.
- `GET /checkpoints/api/checkpoints/typeSpecs/getAllTypeSpecs` and `GET /checkpoints/api/checkpoints/typeSpecs/getAllTypeSpecsV2` in `server/services/checkpoints.ts` return `{ checkpointTypeSpecs }` for all 103 `CheckpointType` values expected by the client.
- `server/data/persisted-queries.json`, `server/data/persisted-fragments.json`, and `server/data/persisted-query-hashes.json` include the checkpoints GraphQL queries (`NamespaceFilterQuery`, `SearchCheckpointRecords`, `ConfigsQuery`, `ConfigQuery`, `GetOntologyDisplayMetadata`, etc.) and their fragments (`Checkpoints_CheckpointsQueryFragment`, `Checkpoints_CheckpointConfigFragment`, etc.).

verified in headless Chromium on port 6201: `/workspace/checkpoints-app` redirects to `/workspace/checkpoints-app/view` and renders the Review and Configuration tabs with zero failed HTTP requests and zero console errors. see [../services/checkpoints.md](../services/checkpoints.md) for the service details.

