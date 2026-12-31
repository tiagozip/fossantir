# Outbound apps registry

`OutboundAppsRegistry` is served at `/ai-fde/api/v1/outbound-apps/registry`. The six operations create, update, delete, bulk-get and list OAuth2 outbound apps by organization, and remove app authorization data. Apps reuse the persisted OAuth2 client registry at `oauth2-clients/api`; creating a registry app also makes it available as an OAuth2 client, without duplicating credentials or authorization sessions. The organization RID is stored alongside the client. Deleting only `/data` revokes grants and clears sessions while leaving the app registered.

Create and update accept OAuth2 client fields and a `metadata` object with `name` and `description`; responses include `oauth2OutboundApp`. Bulk lookup accepts `rids` (or `outboundAppRids`) and returns `oauth2OutboundApps` keyed by RID. The organization list returns `oauth2OutboundApps` and `nextPageToken`. These response envelopes are inferred; no captured registry responses exist locally.
