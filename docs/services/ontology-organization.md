# ontology organization settings

`POST /organization/getSettings/{organizationRid}` reads organization settings from the existing PostgreSQL kv store. `PUT /organization/setSettings/{organizationRid}` validates and persists the supplied settings, including `usage.usageEnabled`. Both `/ai-fde/api` and `/ontology-metadata/api` prefixes are supported. The `/getSettings/user` alias resolves the caller's organization membership.

The client sends the settings object directly and expects `usage.usageEnabled`; no captured response exists. New organizations default to usage tracking disabled. Additional settings fields round-trip unchanged. Organization membership isolates settings, and only organization administrators can write them.

Verified by `server/test/ontology-organization-operations.test.ts`, including write/read, organization isolation, and membership-based lookup. Trace output reports PostgreSQL work for both listed operations.
