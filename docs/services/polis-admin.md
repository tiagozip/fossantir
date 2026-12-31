# Polis admin

`PUT /ai-fde/api/admin/appconfig/export` returns the current organization-scoped Polis AppConfig document as `{payload, warnings}`. `PUT /ai-fde/api/admin/appconfig/secrets/export` checks `expectedDocumentVersion` against that document and returns `{secrets: [{name, value}]}` from the existing encrypted credential store (`polis-config:<organization>`). Both require an administrator. Normal config export does not read the credential store. The separate client secret-management routes are not implemented here.

The bundle export/import UI supplies the contract; there is no captured response. `server/test/polis-admin.test.ts` verifies both exports, scope isolation, the version conflict and the admin requirement.
