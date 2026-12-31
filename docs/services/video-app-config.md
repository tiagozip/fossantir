# Video application configuration

`VideoAppConfigAppConfigService` is available at `/ai-fde/api/application/configs/custom/video-app-config`. Scoped documents and versions reuse the application configuration store shared with `/video-api/api`. Writes require an administrator and support `ifLatestVersion`; loads, listings and history are scoped and paginated. The GET document endpoints infer the scope only when a document has one unique stored scope.

Validation accepts an object and checks that optional `cameras` entries are strings or objects. Schema and scope are stored in PostgreSQL. Marketplace import accepts `{scope, intent, marketplacePayload: {content}}`; reset appends a revision containing `{}` or the requested historical version. These schema, validation and import shapes are inferred, not captured from a tenant.
