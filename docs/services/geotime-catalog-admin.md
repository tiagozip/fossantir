# Geotime catalog administration

`POST /ai-fde/api/admin/integrations/dispatch-migrated` filters registered integrations with a `dispatchMigrated` flag by namespace. `PUT /admin/integrations/dispatch-migrated/move` transfers selected rids to a destination namespace and clears the migration flag. `PUT /admin/integrations/roles/update` applies ADD/REMOVE to Everyone or group service-project roles stored alongside the integration. `PUT /admin/v1/geotime/live/schema/metadata/override` merges metadata into an existing registered schema. These routes require admin access, use the existing Geotime catalog PostgreSQL table and check namespace write access.

Request fields and response wrappers for these rarely used operations are inferred from the client literals and existing catalog state; there are no captured bodies. `server/test/geotime-catalog-admin.test.ts` asserts registration, move, role add/remove and persisted schema metadata.
