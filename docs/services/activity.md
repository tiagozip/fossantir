# activity

`activityApi` maps to `/activity/api` in `docs/reference/endpoints.json`.

## covered requests

- `GET /activity/api` and its trailing-slash variant return `{ "values": [], "nextPageToken": null }`.
- a GET below this prefix with an unknown `ri.` path segment returns HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "ActivityService:ResourceNotFound"`. the handler checks resource identifiers against `server/lib/store.ts`.
- other requests fall through. the service does not claim success for writes without a known contract.

## contract evidence and limits

searching all JavaScript bundles found no `activityApi` reference and no `/activity/api` request path. the captures contain no activity response. searches for activity, tracking, recent, event and usage Conjure service names did not establish an activity backend contract.

`PersonalActivityService` has four POST methods under `/personal/`, but the client explicitly constructs it with `peopleApi`. it is not evidence for this service. one explicit binding appears in `bundles/frontend/e5433e903b31cf6e552959b1b319885ea35abaf3eef06c0c243949a9cf5bd375.js`.

the root page and missing-resource response are local compatibility defaults, not verified Foundry response shapes. no client screen or write endpoint was identified for this service. there is no invented activity history and no write state to persist.

## scope

status: out of scope. no bundle references `activityApi` or `/activity/api`. the empty page is a local default.
