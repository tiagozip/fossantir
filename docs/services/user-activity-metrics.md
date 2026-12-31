# userActivityMetricsApi

`docs/reference/endpoints.json` maps this key to `/user-activity-metrics-service2/api`.

## local fallback behavior

`GET /user-activity-metrics-service2/api` and its trailing-slash variant return `{"values":[],"nextPageToken":null}`. other requests under this prefix return HTTP 404 with `{"errorCode":"NOT_FOUND","errorName":"UserActivityMetricsService:EndpointNotFound"}`. requests outside the prefix return `undefined`.

these are local fallback shapes, not recovered Foundry contracts. the service name in the error is inferred from the endpoint key. an unknown rid receives the same endpoint error because no resource route has been identified.

## contract search

searches across `bundles/frontend` JavaScript files found no occurrences of `userActivityMetricsApi` or `/user-activity-metrics-service2/api` and no matching Conjure service table. `server/captured` has no matching response directory. the string `user-activity-metrics` occurs only in redux action names of the app bundle `f918ffb87ca9…`.

`PersonalActivityService` is bound to `peopleApi` in bundle `e5433e903b31cf6e552959b1b319885ea35abaf3eef06c0c243949a9cf5bd375.js`. it is not implemented here. GraphQL type names for activity metrics and worker details do not establish REST paths for these keys.

no writes are accepted, no execution or authentication success is fabricated, and no seed data is duplicated. this module does not need store data or an in-memory write map yet. implementing actual client operations requires a contract that the searches above did not recover, so this service is out of scope for the reimplementation. browser compatibility is unverified.

## verification

checked with Biome and HTTP requests on port 5423 for the root page, trailing slash, an unknown rid and an unsupported POST. verified service registration and the absence of router skip or stub lines for these requests.

## scope

status: out of scope. the user activity metrics app (bundle `f918ffb87ca9…`) reads usage through GraphQL queries (`OrganizationsBucketedUsage`, `ResourceOrganizationBucketedUsage`, `SearchSpacesQuery`) and redux actions named `@foundry/user-activity-metrics/…`. no Conjure service is bound to `userActivityMetricsApi`. there is no REST contract for this prefix. the graphql resolvers are tracked under the graphql gateway in `docs/todo.md`.
