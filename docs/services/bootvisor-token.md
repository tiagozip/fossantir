# bootvisor coordinator token

`OneTimeSecretDownloadBootvisorService` maps to `magritteCoordinatorApi` (`/magritte-coordinator/api`).

`GET /bootvisor/{agentId}/token` verifies that `agentId` exists in Magritte’s agent store, generates a fresh random token, stores it encrypted in `encrypted_credentials`, and returns `{token}`. Unknown agents return a named 404.

The three package-download operations are implemented with one-time secrets and locally configured archives; fossantir does not redistribute the binaries. See [bootvisor-download.md](bootvisor-download.md).

`server/test/bootvisor-token.test.ts` checks missing-agent rejection, rotation uniqueness, and encrypted database persistence.
