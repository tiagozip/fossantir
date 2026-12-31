# Auth presets configuration

`/ai-fde/api/application/configs/custom/appconfig-enterprise-auth-presets-config` shares the versioned app-config handler and revision store with auth chooser configuration. Writes and resets append revisions; reads, history, pagination and full listings query persisted state. Validation checks that `presets`, when present, is an array of objects. Schema and reset shapes are inferred rather than captured.

`server/test/auth-presets-config.test.ts` covers the 12 listed operations using full client paths, including historical reads after reset, pagination, scope isolation, persisted schema, optimistic version conflicts, and input-dependent validation. The tracer records PostgreSQL work for each path. These handlers and their revision store already existed; no new table was needed.
