# Marking presets

`/multipass/api/authz/marking-presets` (also mounted under `/ai-fde/api/authz/marking-presets`) stores presets in the Postgres KV store. Create accepts `displayName`, `description`, `markingIds`, `organizationRids` and returns `markingPresetId`. Update accepts the same name/description/markings plus `organizationRidsToAdd`/`organizationRidsToRemove`. Batch returns `{markingPresets: [...]}` by requested IDs; organizations returns `{markingPresetIds: { [organizationRid]: string[] }}` in the persisted order. Order validates membership. Usable filters by held markings for non-admin users. Writes require admin permission. No captured response for these operations was available, so the response envelopes are inferred from bundle consumers.

The AI FDE alias is covered by a PostgreSQL-backed preset lifecycle test, including custom organization order and removal.
