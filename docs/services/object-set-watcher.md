# object set watcher

`objectSetWatcherApi` uses `/object-set-watcher/api`. the local bundle defines `ObjectSetWatchService` with two endpoints:

| method | path below the prefix |
| --- | --- |
| POST | `/object-set-watcher/batchEnableWatcher` |
| POST | `/object-set-watcher/batchEnableWatcherV2` |

some smoke probes include the same method names directly below `/object-set-watcher/api`; the local handler accepts those aliases too. both methods send their argument as the JSON body. the client calls the first with `{requests: string[], ontologyBranchRid?: string}`. callers await completion without reading a response body, so the handlers return 204. the V2 contract has the same request placement, but no V2 invocation was found. its request entries are retained without interpreting their fields.

enabled requests live in the shared Postgres-backed persistent map scoped by the shared store's current user, optional ontology branch, and endpoint version. repeated enables replace the same entry, and restarting the server restores it. these endpoints have no read or resource lookup operation, so there is no paginated response or unknown-rid lookup to implement. the handlers require a requests array and reject a non-string branch with a Conjure-style 400. `server/test/ops-089-object-watcher.test.ts` enables two distinct requests and reads their persisted record back from the kv store.

the object workshop auto-refresh bundle opens a websocket at the supplied endpoint plus `/subscriptions`, sends `{id, requests: [{objectSet, objectSetContext}]}`, and expects a tagged union shaped like `{type: "subscribeResponses", subscribeResponses: {id, responses}}`. the local websocket handler accepts `/object-set-watcher/ws` and `/object-set-watcher/ws/subscriptions`, ignores keepalive `ping` frames, and returns one `{type: "success", success: {id}}` response per request. every subscription is tracked per socket (`server/services/object-set-watcher.ts`) and dropped when the socket closes. `objectSet` is either a rid (temporary or saved object set, or a versioned object set) or an inline object set definition. when an action creates, modifies or deletes an object (`server/lib/object-changes.ts`), the watcher re-evaluates each subscribed object set and, if the object is or was a member, sends `{type: "objectSetChanged", objectSetChanged: {id: <subscription id>, confidenceValue: 100, updates: [{type: "object", state: "ADDED_OR_UPDATED" | "REMOVED", object}]}}`. `object` carries the row values as strings plus `__apiName` and `__primaryKey`. the update shape is read from the websocket client in `f9c77ae9…js` (`objectSetChanged`, updates of type `object`) and was not captured. edits made outside actions (dataset writes) are not pushed.

the contract is in `bundles/frontend/182f08bc46a14c37bb950607be6f6d3213be00e51b2a5f3672df8dfea75480ad.js`, module 154327. `bundles/frontend/f9c77ae986add4b4ab5da4415ca785b136cccd88f9ae33d489984c5d1d9ab999.js` contains the `enableWatcher` and websocket subscription callers. no captured response exists for this service.
