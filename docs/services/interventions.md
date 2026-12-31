# interventions

`interventionsApi` maps to `/interventions/api` in `docs/reference/endpoints.json` and backs `/workspace/upgrade-assistant` (`upgrade-assistant-app`, bundle `145f1dcc65a0f2f79cd5d2ff72ea94a57f6c3ca516e94afe50e98e426c5467dc.js`).

## conjure endpoints

The frontend bundle defines five Conjure services under `/interventions/api`:

- `OperatorsService`:
  - `GET /interventions/api/operators/organizations`: returns maintenance organizations `[{ rid, displayName }]`.
  - `POST /interventions/api/operators/interventions/:interventionRid/organizations-summary/v3`: returns `{ aggregateStats, organizations: { [orgRid]: InterventionStats } }`.
  - `POST /interventions/api/operators/interventions/:interventionRid/organizations-summary/v3/:organizationRid`: returns `{ [resourceType]: InterventionStats }`.
  - `POST /interventions/api/operators/interventions/:interventionRid/organizations-summary/v3/:organizationRid/:resourceType`: returns `{ [projectRid]: InterventionStats }`.
  - `POST /interventions/api/operators/interventions/:interventionRid/export`: exports impacted resources as CSV.
- `ResourcesService` and `TypedCompassResourcesService`:
  - `POST /ai-fde/api/interventions/:interventionRid/compass/namespaces`, `/namespaces/:namespaceRid/projects`, `/projects/:projectRid/files`, `/paged/resourceIdentifiers`, `/paged/resources`, `/paged/v2/resources`, and `/paged/v3/resources`: list namespaces, projects, and paged Compass intervention entries filtered by query and visibility.
  - `GET|DELETE /ai-fde/api/interventions/:interventionRid/compass/resources/:compassRid`, `POST /resources`, `PUT /resources`, and `PUT /resources/batch`: read, delete, and upsert persisted Compass intervention entries.
  - `POST /interventions/api/interventions/:interventionRid/stats/search`, `/stats/calculate`, `/stats-v2/calculate`, and `/compass/stats/search` (plus `/ai-fde/api/interventions/:interventionRid/compass/stats-v2/calculate`, `/stats/search`, and `/stats/v2/calculate`): returns `{ stats: { numPendingResources: { nonIgnored, ignored }, numCompleteResources: { nonIgnored, ignored } } }`.
  - `PUT /interventions/api/interventions/:interventionRid/(compass/)?resources/ignore`: ignores or unignores resource IDs.
  - `PUT /interventions/api/interventions/:interventionRid/resources/status`: marks resources `PENDING` or `COMPLETE`.
  - `PUT /interventions/api/interventions/:interventionRid/(compass/)?resources/reassign(/:resourceId)?` and `/bulkReassign` (plus `/ai-fde/api/interventions/:interventionRid/compass/resources/reassign/:compassRid` and `/bulkReassign`): updates resource assignees.
  - `POST /interventions/api/interventions/:interventionRid/resourceIdentifiers`: filters resources and returns `{ resourceIdentifiers, values }`.
  - `POST /interventions/api/interventions/:interventionRid/resources`, `/v2/resources`, and `/resources/search`: filters and paginates stored resources as `{ resources, values, nextPageToken }`.
  - `GET /interventions/api/interventions/:interventionRid/resources/:resourceRid` and `POST /interventions/api/interventions/:interventionRid/resources/batch`: fetch single or keyed resource entries.
  - `PUT /interventions/api/interventions/:interventionRid/resources`, `PUT /interventions/api/interventions/:interventionRid/resources/batch`, and `DELETE /interventions/api/interventions/:interventionRid/resources/:resourceIdentifier`: upsert and remove persisted intervention resources. Partial updates retain previous fields; a batch lookup with no identifiers returns no entries.
  - `POST /interventions/api/interventions/:interventionRid/stats/search`, `/stats/calculate`, `/stats-v2/calculate`, and `/compass/stats/search`: returns `{ stats: { numPendingResources: { nonIgnored, ignored }, numCompleteResources: { nonIgnored, ignored } } }`.
  - `PUT /interventions/api/interventions/:interventionRid/(compass/)?resources/ignored`: ignores or unignores resource IDs and returns `{ updated, stats }`.
  - `PUT /interventions/api/interventions/:interventionRid/resources/status`: marks resources `PENDING` or `COMPLETE`.
  - `PUT /interventions/api/interventions/:interventionRid/(compass/)?resources/reassign(/:resourceId)?` and `/bulkReassign`: updates resource assignees and returns `{ updated, assignees }`.
- `UpgradeService`:
  - `POST /interventions/api/upgrade/:interventionRid/getAllUpgradeStatus`: returns `{ upgradeStatuses: {} }`.
  - `POST /interventions/api/upgrade/:interventionRid/upgrade`: returns a synthetic pull request status.
- `UserVisitRecordingService`:
  - `GET /interventions/api/record/visit`: records a visit to Upgrade Assistant.

`GET /interventions/api` continues to return `{ values: [...], nextPageToken: null }` for smoke-test compatibility.

`InterventionsService` management operations under `/interventions` read and mutate the same Postgres-backed intervention state. They support rid/key/resource lookup, paging, viewers, media, due date and status changes, reuse, and deletion. Resource maps key results by the requested resource rid; media uses the `path` query parameter and stored content type. Explicit empty identifier and resource filters match nothing, including resource filters on `/interventions/v2` and `/interventions/info`; `/by-identifier` accepts either `keys` or `identifiers`. `server/test/interventions-management.test.ts` exercises all 19 management operations against Postgres, including binary media, persisted deletion, invalid due-date rejection without mutation, and reuse resetting resource status. Management writes reload the shared state before applying a change; concurrent read-modify-write calls are not yet atomic. Management route matching is exact so nested stats and other resource routes reach their own handlers. Response bodies are inferred because no captures are available.

The r17 management recheck traces all 19 listed operations as successful Postgres work. The regression test also verifies replacement of viewers, status-filtered lookup, and identifier lookup after deletion. `server/test/interventions-management-routing.test.ts` verifies management and nested stats routes through the actual router. The endpoint inventory predates these implementations and needs regeneration.

## resource verification

The r14 and r16 resource verification covers all nine legacy `ResourcesService` CRUD/list operations (`getResourceIdentifiers`, `getResources`, `putResourceEntry`, `deleteResourceEntry`, `getResourceEntry`, `batchGetResourceEntries`, `putResourceEntries`, `searchResources`, and `getResourcesV2`) with successful traced calls under `/interventions/api`. Each reads or writes the existing PostgreSQL intervention state. The resource test also checks filtered pagination across distinct entries, selective batch lookup, and reads PostgreSQL directly after reassignment and deletion. The r17 regression dispatches all nine through the shared router, checks that status filters exclude nonmatching entries, and verifies a deleted resource returns `InterventionsService:ResourceNotFound`. The operation inventory predates these handlers; regenerate it rather than using it to infer missing implementations.

## graphql resolvers

`server/services/interventions.ts` exports `interventionResolvers` and `resolveInterventionChild` for `server/services/graphql-gateway.ts`, handling:

- Queries: `interventions`, `intervention`, `interventionKeyUsers`, `interventionResource` (including `resourcesV2` paging and `timeline` history entries).
- Mutations: `ignoreOrUnignoreInterventionResources`, `setStatusForInterventionResources`, `reassignInterventionResources`.
