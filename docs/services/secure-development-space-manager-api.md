# secure development space manager

`secureDevelopmentSpaceManagerApi` maps to `/secure-development-space-manager/api` in `docs/reference/endpoints.json`. no alias for this prefix appears in the endpoint map.

the local corpus contains 30,718 JavaScript files. the endpoint key appears once, in the `requiredServices` list of an enrollment visibility rule in bundle `c8c98a8847b2…`, together with the operation `secure-development-space-manager:edit-enrollment-apollo-connection`. that is a gate, not a call. searches for `SecureDevelopmentSpace`, `secure-development-space`, development-space variants, and Conjure service names containing `SpaceManager`, `SpaceManagement`, or `Development` found no contract. there are no captured responses for this prefix either.

the service registers the prefix and returns HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "SecureDevelopmentSpaceManagerService:EndpointNotFound"` for every request. this error name is a local choice, not a recovered Foundry identifier. requests outside the prefix return `undefined`.

no client methods, response shapes, or writes are implemented because the supplied corpus does not identify any. the service does not claim that creating a secure development space succeeds, and it does not read or change the shared store. a contract or captured request is needed before implementing space management.

verification should request the base prefix and an unknown nested path with GET and POST, then confirm HTTP 404 and the Conjure error body. this verifies registration and the fallback only, not a Foundry screen.

port 5419 curl checks verified GET on the base path and POST on `/spaces/ri.unknown`, both with status 404 and the documented error name. the router loaded this module without a skip.

## scope

status: out of scope. the client only lists the key in `requiredServices` of one enrollment screen. no call is bound to it, so there is nothing to implement.
