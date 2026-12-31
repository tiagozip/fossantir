# Video configuration

The edge `ConfigService` uses `videoApi` at `/video-api/api` in the control-panel client bridge. The endpoint extractor binds these seven paths to `videoApi`; `/opus-server/api/config` remains a backwards-compatible delegate because other `ConfigService` operations use Opus. Its seven read operations use the same versioned `video-app-config` documents as the control panel.

- `GET /config/version` returns a SHA-256 version of all scoped content, sorting namespace keys so storage insertion order does not affect the version.
- `GET /config` returns `{version, namespaces}`.
- `GET /config/observations` flattens observations and `GET /config/observations-by-namespace` groups them by namespace.
- `GET /config/v2/stream/{edgeNodeId}` and `GET /config/v3/streams/{edgeNodeId}` flatten matching streams.
- `GET /config/v3/streams-namespaced/{edgeNodeId}` groups matching streams by namespace.

Streams match `edgeNodeId` or membership in `edgeNodeIds`. The generated service class gives no field types and the corpus contains no call site or captured response, so these response envelopes are inferred. Tests compare the direct video route with its opus delegate, verify version consistency between the full config and version endpoints, revise a scoped document and check the changed version and both single-node and multi-node stream filtering. Deleting a scoped document removes its namespace from the full configuration and namespaced observations. All seven `videoApi` paths trace PostgreSQL reads through the shared application configuration store.
