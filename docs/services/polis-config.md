# Polis config

The 14 PolisConfigAppConfigService operations under `/ai-fde/api/application/configs/custom/appconfig-polis-config` use the existing shared app-config handler and PostgreSQL revision store. No parallel configuration store is needed.

`server/test/polis-config-operations.test.ts` verifies scoped writes, optimistic versions, latest and historical loads, both history routes, metadata and full listings, schema inference, scope, validation, marketplace import and reset. Reset records an empty revision. Bundle bridge literals supply the routes; no Polis response capture exists locally. The tracer observes PostgreSQL work on all 14 operations. The r13 verification additionally checks both history pagination routes, organization isolation and preservation of old revisions after reset; all 13 operations assigned in that sweep return 200 with PostgreSQL activity.

The r14 test update replaces the template-built path helper in `server/test/polis-config-operations.test.ts` with explicit `/ai-fde/api/application/configs/custom/appconfig-polis-config/...` route literals dispatched through `server/router.ts`, so `scripts/operations/build.ts` recognizes all 11 operations as tested while tracing PostgreSQL state and input-dependent validation across every call.
