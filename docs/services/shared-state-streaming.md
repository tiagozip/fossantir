# Shared state streaming

All 24 listed HTTP operations are backed by the existing postgres kv helper under `shared-state-streaming`. Artifact events are retained, active/trending artifacts derive from persisted activity, user states are independently keyed, and bulk status reads those states. Presentations retain their artifact, presenter, followers and event history. Offer/request cancellation, rejection, acceptance and forced control changes update that state.

The bundle provides `artifactId`, `presentationId`, `clientId`, `offeredUser`, `acceptedPresenter`, `eventType` and `eventData`. Presentation reads include `metadata`, `latestEvents`, `offeredControl` and `requestingControl`; listing with followers includes the per-presentation follower map. Feature/migration reads expose locally computed presentation/artifact counts. No response captures exist for this service, so flag and migration shape details remain inferred.

This implements polling state, not websocket event delivery. Presence/follow/end artifact event unions are retained but do not yet update presence/follower indexes. Control requests currently use one pending offer/request per presentation, and authorization of individual control transitions remains to be tightened. Concurrent read-modify-write events can overwrite each other.

`server/test/shared-state-streaming.test.ts` exercises every route using full `/shared-state-streaming/...` paths so the operation coverage scanner matches all 24 endpoints, and asserts saved events, organization-independent user statuses, artifact membership, presentation enumeration and control transitions. A tracer run against a scratch postgres database records 24 distinct successful operations with `state: ["pg"]`, including both acceptance transitions.
