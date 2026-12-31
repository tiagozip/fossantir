# Module group multiplexing

`ModuleGroupMultiplexingService` is implemented by `server/services/deployed-apps.ts` under `/contour-backend-multiplexer/api/module-group-multiplexer`. The unresolved operation inventory is stale: all twelve listed job operations already have real handlers.

Both submit routes resolve a configured app and enqueue work in the existing interactive-module worker queue. Status reads expose queued, in-progress, succeeded and canceled union variants. GET result and PUT result v2/v3 return the worker's original response body and content type. DELETE by ID, DELETE with a body (including v3), and soft-cancel remove pending/issued work or its result; late worker replies are rejected. V2/V3 bodies accept `jobId` or `id`.

The method/path bindings and `{id}` submission response come from the shipped client; no captured response is available. Worker queues/results remain process-local, not durable across restarts. No alternate queue or fabricated execution engine was introduced.

`server/test/module-group-multiplexing.test.ts` exercises all twelve operations, two different input-dependent worker computations, every cancellation form on issued work, and rejection of late results. A traced run records shared `services/interactive-module` memory for all twelve successful operations, plus compute evidence for the versioned result routes. The test now dispatches every operation through the loaded router (including authenticated worker polling and completion), so verification also covers service registration and routing rather than only direct handler calls. Rechecked on r15 with the isolated PostgreSQL database: all twelve listed operations return successful traced responses.

r16: `scripts/operations/extract.ts` now binds `ModuleGroupMultiplexingService` to `deployedAppsApi`, because the client builds it through a `fetchClient` call the extractor could not follow. With that binding the probe resolves every listed operation to the right base, and a traced run of the test marks each one live and verified.
