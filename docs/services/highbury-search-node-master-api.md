# highbury search node master

`highburySearchNodeMasterApi` maps to `/hb-search-node-master/api` in `docs/reference/endpoints.json`.

the local JavaScript corpus has no references to the endpoint key, `hb-search`, `search-node-master`, `SearchNodeMaster`, or `searchNodeMaster`. searches for Highbury Conjure service names also found no contract. the generic `SearchService` contract in bundle `294e7f00cdc155ff303169cbe42e9245afc05e8f61c6fb0aa501c64454d23476.js` has resource metadata search methods, but nothing associates it with this endpoint key. `server/captured/` has no responses for this service.

the module registers the known prefix and returns HTTP 404 with `errorCode: "NOT_FOUND"` and `errorName: "HighburySearchNodeMaster:EndpointNotFound"` for requests under that prefix. this error name is a local choice, not an extracted Conjure declaration. requests outside the prefix return `undefined`.

no successful endpoint shapes or writes are implemented because no client contract was found. the module does not read or mutate the shared store. empty pages and in-memory writes need a verified endpoint before they can be added.

verify the registered fallback with `curl -i http://localhost:5409/hb-search-node-master/api` and `curl -i http://localhost:5409/hb-search-node-master/api/nodes/ri.highbury.main.node.missing`. both should return the documented 404 without a router skip or unhandled stub log for this service.

## scope

status: out of scope. no bundle references the key or its prefix. the module stays a 404 boundary.
