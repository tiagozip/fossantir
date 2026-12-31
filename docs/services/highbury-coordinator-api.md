# highbury coordinator

`highburyCoordinatorApi` maps to `/hb-coordinator/api` in `docs/reference/endpoints.json`.

## contract search

the only references to `highburyCoordinatorApi` in `bundles/frontend` are three service-availability checks: `null!=getService("highburyCoordinatorApi")` in the objects data funnel feature gate (two bundles), and `requiredServices` in the control panel "connected hubs" extension. the client never builds a request to `/hb-coordinator/api`, so no paths, methods or types exist in the corpus to implement. the corpus also contains Highbury feature flags and object-set references, but these do not establish coordinator request paths or response types. no coordinator response exists under `server/captured`.

## current behavior

the service is registered, so the availability checks pass. this module reserves the configured prefix and returns HTTP 404 with `errorCode: "NOT_FOUND"`, `errorName: "HighburyCoordinatorService:EndpointNotFound"`, and empty `parameters` for requests under it. the service name in this error is local and inferred. requests outside the prefix return `undefined`.

no collection, resource, or write contract was found, so this module does not invent endpoints or alter the shared store. it has no in-memory writes. this is an explicit unsupported-service response, not a functioning coordinator implementation. add handlers when a client call or captured contract identifies them.

## verification

request `/hb-coordinator/api` and `/hb-coordinator/api/ri.highbury.main.index.missing` on the assigned local server. both should return the error above with HTTP 404. a POST under the prefix should also return HTTP 404 without creating state. confirm that the router loads `highbury-coordinator-api.ts` without a skip entry.

tests: `server/test/highbury-coordinator.test.ts` covers the 404 body for GET and POST under the prefix and that other paths are not handled.
