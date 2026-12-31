# Marketplace install information

`GET /ai-fde/api/marketplace/install-information/{pipelineRid}/upgrade-version` reads the current head snapshot of an Eddie pipeline and returns its persisted `snapshot.marketplaceUpgradeVersion`. A pipeline without install provenance returns `null`; an unknown pipeline returns a Conjure not-found response. The string is used by the client to acknowledge state-breaking marketplace upgrades in its replay strategy. The response shape is inferred from the client accessor because no captured body exists.

`server/test/marketplace-install-information.test.ts` creates two pipelines, pushes two distinct upgrade versions, proves the endpoint follows the requested pipeline and latest persisted head, and verifies the Postgres KV record.
