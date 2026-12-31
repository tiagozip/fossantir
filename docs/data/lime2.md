# lime2

`lime2Api` maps to `/lime2/api` in `docs/reference/endpoints.json`.

no lime2 client contract or captured response was found in the local corpus. searches for `lime2Api`, `LimeService`, `/lime2/`, and Conjure service names containing `Lime` returned no matches. the `lime2` literals in javascript are color palette values and CSS class names. there is no matching directory under `server/captured/`.

`server/services/lime2.ts` registers the prefix and returns HTTP 404 with `{"errorCode":"NOT_FOUND","errorName":"Lime2:EndpointNotFound"}` for requests beneath it. this is a local compatibility boundary, not a verified Foundry contract. no collection, resource, or write endpoints were invented, and no store data is read or changed.

verification uses direct handler calls for the base path and an unknown resource path. HTTP checks on port 5412 returned the expected 404 JSON. no client screen has been verified for this service.

biome passed. the server loaded these modules with no router skip messages, and HTTP checks on port 5412 returned the documented errors. the test server was stopped by its port.

recheck: the only other lime2 references in `bundles/frontend/` are the `FoundrySyncLime2` job type label "Foundry Sync (Lime)" in the build UI strings and the `lime2Api` base url in the shells. nothing in the client issues a request to `/lime2/api`, so no screen can be driven against this service. `server/test/lime2.test.ts` covers the 404 body for GET, POST and PUT on the base and nested paths, and that paths outside the prefix are not claimed. an authenticated HTTP check on a local server returned the same 404 body. rechecks in r3/lime2-1, r4/lime2-1 and r5/lime2-1 confirmed no new bundles, shells or captures invoke this endpoint.

## scope

status: out of scope. no bundle references `lime2Api` or `/lime2/`, so there is no contract to recover. the module stays a 404 boundary.
