# Auth chooser configuration

`/ai-fde/api/application/configs/custom/appconfig-authrules-config` uses the shared app-config revision store. Writes and resets append versions; reads, history, pagination and full listings use those revisions. The inferred enrollment-scoped schema validates that `rules`, when present, is an array of objects. Legacy GET requests use the default enrollment scope; PUT requests can supply a scope. Schema and reset shapes are inferred rather than captured.

`server/test/auth-chooser-config.test.ts` covers all 13 operations using complete client paths so the coverage inventory can discover them. It verifies historical reads after reset, history pagination, enrollment isolation, persisted schema, optimistic version conflicts, and input-dependent validation. The operation tracer records PostgreSQL work for each path. The existing implementation needed no new handler or table.
