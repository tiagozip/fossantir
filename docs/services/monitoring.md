# legacy monitoring service

`MonitoringService` binds to `/data-health/api` in the client. Its seven assigned operations reuse `server/services/data-health.ts` and the existing postgres KV `data-health/state`; there is no parallel view or check-group store.

- `POST /monitoring/views` stores name, description and direct check RIDs, registers the Compass resource and returns `monitoringViewRid`.
- `PUT /monitoring/views/bulk` reads requested views with their direct check RIDs and associated check-group RIDs.
- `POST /monitoring/views/{monitoringViewRid}/check-groups/associate/{checkGroupRid}` moves the group association to that view. Dissociation only removes an association owned by the specified view, leaving other views unchanged.
- `POST /monitoring/views/{monitoringViewRid}/aggregate` and `POST /monitoring/check-groups/{checkGroupRid}/aggregate` evaluate actual check reports, filter by status or check name and count results by status. Direct and group membership are deduplicated.
- `GET /monitoring/check-groups/{checkGroupRid}/overview` returns the group identity and computed report counts.

The view creation caller supplies `{name, description, parentFolderRid, checks, enableExternalNotificationsForLegacyHealthChecks}`. Report aggregation envelopes remain inferred; there are no relevant captures. `server/test/monitoring-service.test.ts` calls all seven operations through dispatch and asserts postgres readback, filtering, reassignment and deduplicated direct/group aggregation. Traced verification shows postgres or shared service memory for every operation.

`enableExternalNotificationsForLegacyHealthChecks` is stored on the view when `POST /monitoring/views` or `POST /monitoring/v2/views/{rid}` receives it, and the single-view read, bulk read and GraphQL monitoring view report the stored value.
