# Static subscription management

The five `/ai-fde/api/static-subscription[s]` operations persist feed configuration by namespace in the existing PostgreSQL key-value store. Creation assigns a feed ID, editing preserves unspecified fields, reads enforce namespace isolation, batch loads omit missing IDs, and listing uses an offset paging token with 100 entries per page. Bundle method, path and query names are confirmed; configuration bodies and response wrappers are inferred because no captured response exists. This service manages configuration only, not feed execution.
