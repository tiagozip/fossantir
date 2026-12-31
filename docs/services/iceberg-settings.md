# Iceberg settings

`server/services/iceberg-settings.ts` handles all eight IcebergSettingsService operations through `/ai-fde/api`.

- GET/POST `/settings/enrollment/{enrollmentRid}` and `/settings/v2/enrollment/{enrollmentRid}` read and replace version-specific PostgreSQL KV settings. Object bodies are preserved; invalid arrays are rejected.
- GET `/settings/tables/{tableRid}` and `/settings/v2/tables/{tableRid}` combine the local enrollment defaults, ancestor folder overrides and table overrides. Ancestors come from the existing Compass resource store, with cycle protection.
- POST `/settings/folders/settings` accepts a folder RID list or `{folderRids}` and returns effective settings keyed by RID.
- GET `/settings/test-connection/{connectionRid}` loads the existing persisted connection and runs the shared connection engine. Only an admin, or the user who created that connection, may run it: everyone else gets `IcebergSettingsService:ConnectionNotFound`, so the route cannot be used to probe another tenant's database or to read a connection error message. It returns the client's `success`/`failure` union with database version or failure message, rather than claiming a connection works without testing it.

Settings use namespace `iceberg-settings`, keys `enrollment:v1|v2:<rid>`, `folder:v1|v2:<rid>` and `table:v1|v2:<rid>`. There are no client folder/table mutation operations in this task; administrators can provision overrides through the shared KV store.

The route table and diagnostic union come from bundle `74d2edf0…`. No settings callers or captured bodies exist locally, so exact setting field names, inherited defaults and folder response map are inferred. The backend preserves arbitrary setting fields rather than inventing field-specific defaults. Enrollment versions are independent.

`server/test/iceberg-settings-operations.test.ts` covers write/read persistence, version isolation, inherited/overridden settings and a real local PostgreSQL connection test. All eight successful operations trace PostgreSQL activity.
