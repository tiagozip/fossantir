# advanced search around

`advancedSearchAroundApi` uses `/advanced-search-around-service/api` in `docs/reference/endpoints.json`. the extracted `AdvancedSearchAroundServiceService` contract declares four endpoints.

| method | path | response |
| --- | --- | --- |
| GET | `/get-external-status` | `{status: "HEALTHY"}` |
| POST | `/generate-query-plan` | `{queryPaths: Query[], warnings: []}` |
| POST | `/generate-query-plan-debug` | `{queryPaths: Query[], warnings: []}` |
| POST | `/execute-query` | `{results: Result[], originObjects: string[], warnings: []}` |

the contract is in `bundles/frontend/6530c2167ab3174504f5a88aae3d3a9e80b68346203c6755deef4126e5fc56e8.js`. the graph client in `7cd46e502bbbb7d061b84df57c9323091cc0a4525452e63124760cb4d21deb03.js` reads `queryPaths` and `warnings` for planning, and combines `results`, `originObjects`, and `warnings` for execution. planning accepts `steps`, `originTypes`, and `loops`. execution accepts `queries`, `originObjectSet`, `parameters`, and `objectSetContext`.

there are no captured responses for this service. the status body is the health check shape from the generated service client with the connected PostgreSQL database name so status reflects the live backend. debug planning is served by the same local planner as `/generate-query-plan`, which matches the generated client shape even though no dedicated browser consumer was found.

planning walks ontology link types from `link_types`, with object-type ids resolved by dataset name, dataset rid, or ontology object-type rid. it supports defined link-type constraints, defined target object-type constraints, target filters, and target intersection object sets. loops are still rejected with `AdvancedSearchAroundServiceService:UnsupportedLoops` because no client path has required them.

execution resolves the origin object set through `object-set-service`, follows each planned link through the object-set `searchAround` compiler, and returns step objects plus link edges. because object-set traversal uses the shared query planner, advanced search-around works for file-backed datasets and virtual datasets registered through `dataset_sources`; it no longer has a CSV-in-JS row reader of its own.

unknown object types return a Conjure-style `AdvancedSearchAroundServiceService:ObjectTypeNotFound` error with HTTP 404. unknown routes return `undefined` for the router's fallback.

## verification

`bun test server/test/advanced-search-around.test.ts` covers:

- non-empty `queryPaths` for the seeded `customers -> orders` link.
- non-empty execution results and edges for customer 1's two orders.
- `GET /get-external-status` and `/generate-query-plan-debug` response shapes.
- virtual dataset traversal through a sqlite-backed pair of datasets registered in `dataset_sources`.

headless Playwright coverage is shared with the Vertex check in `scripts/vertex/verify.ts`: adding customers and airports to a new Vertex exploration and choosing Search Around renders customer-order, order-product, and airport-flight edges from the advanced-search-around and object-set handlers.
