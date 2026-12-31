# webhook registry

`server/services/webhook-registry.ts` owns `/webhooks/api/registry/v0`, the versioned WebhookRegistry. It has its own store and is separate from the flat `/webhooks/api/webhooks` routes in `webhooks.ts`, which still run webhook executions.

## endpoints

- `POST /registry/v0` creates a webhook with version 1, `POST /registry/v0/{rid}` adds a version, `DELETE` removes it.
- `GET /{rid}/latest` and `GET /{rid}/version/{version}` read a version, `POST /{rid}/version/{version}/duplicate` copies it into a new webhook.
- `POST` and `PUT /{rid}/metadata`, `POST /{rid}/api-name` and `POST /{rid}/allow-webhook-usage-in-outbound-apps` update fields and answer 204.
- `POST /bulk` with a list of rids, `GET /bulk/{rid}`, `GET /bulk/internal` and `PUT /webhooks-getLatestVersion` read several.
- `PUT /webhooks/{rid}/functions`, `/functions/publish`, `PUT /webhooks/bulk/functionsRids` and `PUT /webhooks/{rid}/versions/{version}/outboundApplicationConfig` store function and outbound settings.
- `GET /bulk/internal` lists the stored webhooks the caller can read. `GET /plugins/magritte` lists `magrittePlugin` from each latest definition. `POST /locators` resolves rids or api names, `POST /resolveRequiredScopes` merges deduplicated `requiredScopes` from the requested webhooks, and `PUT /webhooks-getRidsForSources` groups webhooks by `definition.sourceRid`.

## inferred shapes

The version view has `webhookRid`, `rid`, `version`, `definition` and `metadata`, and the client reads `metadata.rid` and `metadata.name`. `/bulk` answers `{webhooks: {rid: [version, ...]}}`, covers every webhook the caller can read when no rids are sent, and keeps one version each with `onlyLatestVersion`. `/webhooks-getLatestVersion` answers `{webhooksLatestVersions: [version]}`. Only the creator and administrators can read a webhook, and lists leave out the others. Registry webhooks are not wired to the execution runtime.

## operation verification

`server/test/webhook-registry-operations.test.ts` exercises all 21 non-create operations as well as creation. It checks version history, metadata through both update methods, API-name resolution, outbound configuration, function association and publication, selected-version duplication, bulk filtering, source grouping, plugin selection, scope deduplication, and deletion. It also reads the existing `webhook-registry/webhooks` PostgreSQL KV record through `server/db` to verify persistence and removal. Read handlers use the shared persistent map; writes save that map to PostgreSQL.

Bundle bridge literals confirm the methods and paths, including the bodyless outbound-usage enable operation and duplication. No registry response capture was found. The client's `getAllWebhookVersions` fallback is `{webhooks: []}`; `/bulk/{webhookRid}` now returns that wrapper with every stored version instead of a single latest-version view. Function publication currently records a publication flag, not a function-registry executable.
