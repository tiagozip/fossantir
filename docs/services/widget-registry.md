# widget-registry

prefix `/widget-registry/api`, service key `widgetRegistryApi`, implementation in `server/services/widget-registry.ts`.

the client bundles only call two conjure services through `widgetRegistryApi`: `WidgetSandboxServiceV4` (`POST /sandboxes/v4`, `GET` and `DELETE /sandboxes/v4/{sandboxRid}`) and `WidgetScopeService` (`POST /scope/{sandboxRid}/token`, plus the saved input metadata routes).

- `POST /widget-registry/api/widgets/register` registers a widget manifest to the in-memory map. This allows programmatic registration.
- `GET /widget-registry/api/widgets` returns `{ widgets: [{ rid, displayName, version, widgetSetRid }], nextPageToken: null }`. the list is derived from the manifests registered in memory.
- `GET /widget-registry/api/widgets/{widgetRid}/manifest` returns the manifest `{ rid, displayName, version, widgetSetRid, createdAt, widgets: [{ id, displayName, type }] }`. an unknown rid returns 404 with `errorName` `Default:NotFound`.
- `POST /widget-registry/api/sandboxes/v4` creates and returns a sandbox `{ sandboxRid, id, url, widgetsOrigin }`.
- `GET /widget-registry/api/sandboxes/v4/{sandboxRid}` retrieves a created sandbox.
- `DELETE /widget-registry/api/sandboxes/v4/{sandboxRid}` deletes a created sandbox.
- `POST /widget-registry/api/scope/{sandboxRid}/token` validates the sandbox owner, requested `additionalResources` object-set RIDs and caller read access, mints a 300-second API token with `clientId` `widget-scope:{sandboxRid}`, stores its scope in PostgreSQL KV (`widget-token-scopes`), and returns `{ type: "success", success: { scopedToken } }`. `server/lib/auth.ts` enforces that `widget-scope:` bearer tokens only authenticate `GET`/`HEAD` requests carrying the matching `Sandbox-Rid` header for the declared object-set paths while the sandbox still exists. Non-object-set resources and non-read requests are rejected. `server/test/widget-sandbox-scope.test.ts` verifies minting, persisted scope readback, allowed reads, out-of-scope rejection, sandbox deletion invalidation, and permission checks.
- `GET /widget-registry/api/scope/{widgetSetRid}/release/{widgetSetVersion}/saved` reads saved metadata for a real widget-set release.
- `PUT /widget-registry/api/scope/{widgetSetRid}/release/{widgetSetVersion}/save` saves supplied metadata or snapshots registered manifests matching the release when called with no body, as the client request table does.
- `PUT /widget-registry/api/scope/saved/bulk` filters stored metadata by requested set/version pairs and returns `{metadata: {"setRid@version": value}}`. This bulk wrapper is inferred.

State lives in PostgreSQL-backed persistent maps for manifests, sandboxes, and saved release scopes. `server/test/widget-sandbox-scope.test.ts` verifies sandbox read/delete and scope write/read/filter; the tracer records shared memory reads and PostgreSQL writes.
