# CBAC configuration

`CbacConfigService.getCbacUserInterfaceConfig` is registered at `GET /multipass/api/cbac/config/ui`. The client reads `response.config.selector.notices`; this implementation derives notices from descriptions of public, active categories in the existing PostgreSQL-backed multipass marking catalog.

`server/test/cbac-config.test.ts` asserts creation, description edits, private-category filtering and deletion. The operation is live and verified (`state: ["pg"]` in the operation trace). The operations inventory currently misses this registered handler; regeneration should resolve it to `multipassApi`.
