# Staged actions

Automation logic effects with `review: true` and an `onSuccess` action no longer run that action directly. `server/lib/monitor-effects.ts` stages it in kv namespace `monitor-staged-actions` keyed by monitor rid, with the shape the object monitoring review screen reads: `id`, `rid` (action type), `monitorEventId`, `fromEffect`, `generatedAt`, `executionId`, `triggeredBy`, `parameters` and `reviewData` (`openReview`, `acceptedReview` or `rejectedReview` with `reviewMetadata`).

- `PUT /staged-actions/v0/staged-actions?pageToken&pageSize` with `{monitorRid, reviewStatus: OPEN|ACCEPTED|REJECTED}` returns `{stagedActions, nextPageToken}`.
- `PUT /staged-actions/v0/monitors-acceptStagedAction` with `{monitorRid, actionInReviewIds, reason?}` applies each staged action through `/actions/api/actionsV2` and marks it accepted. Unknown ids give 404 and already reviewed ids give 409.
- `PUT /staged-actions/v0/monitors-rejectStagedAction` marks the actions rejected without applying them.

The routes are served under `/ai-fde/api` and `/object-sentinel/api`, the client's `objectSentinelApi` base.
