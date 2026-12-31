# BlockInstallationService v2

The marketplace install store backs v2 installation listing, single installation loading, block batch loading, install locations, capability checks and project/installation immutability. Listing filters by marketplace, block set and version and paginates. Block IDs are derived from the install engine's persisted block state. Immutability writes are persisted in PostgreSQL KV and capability reads deny edits and uninstall when the installation or project is immutable.

These routes reuse `server/services/marketplace-install.ts`; they do not create a parallel installation model. `server/test/block-installation.test.ts` verifies filtered listing, per-installation block IDs, batch selection and persisted immutability. Unresolved endpoint-key classification in the initial operation inventory reflects a probe gap: direct router requests to `/marketplace/api/block-installation/...` succeed.
