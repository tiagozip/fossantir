# map rendering websocket

`map-rendering-service-ws` maps to `/map-rendering-service/ws` in `docs/reference/endpoints.json`.

this module handles the HTTP boundary and the subscription socket. a plain GET returns 426 with an `Upgrade: websocket` header, other methods return 405, and unknown child paths return a Conjure-style 404. `/map-rendering-service/ws/subscriptions` is upgraded directly by `server/index.ts` with this module's socket data.

searching the local JavaScript corpus for the exact endpoint key and websocket path found no client reference or websocket message contract. the `MapRenderingService` Conjure methods describe the separate HTTP API, not websocket frames. there are no captured responses for this prefix.

actual websocket rendering remains unsupported. no bundle reference or captured body names a renderer subscription frame, so the socket stays intentionally inert: text `ping` returns `pong`, JSON `{ "type": "ping" }` returns `{ "type": "pong" }`, GraphQL-style `connection_init` returns `connection_ack`, and `subscribe` frames complete immediately instead of hanging forever. the module does not invent renderer state or read dataset records.

validated by `server/test/websocket-shims.test.ts`: authenticated clients upgrade `/map-rendering-service/ws/subscriptions`, ping frames receive pongs, anonymous requests get 401 before upgrade, and GraphQL subscription probes receive `connection_ack` then `complete`.

## scope

status: inert transport shim. no bundle references the websocket key or path, and no renderer frame contract was recovered. a real renderer stream still needs a captured protocol and a rendering engine.
