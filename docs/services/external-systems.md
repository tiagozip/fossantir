# External systems

The r17 routed trace verifies both operations. An additional test creates and revokes a real network egress policy through its service, checks duplicate policy IDs collapse, and confirms a rejected reconfiguration leaves accepted metadata and encrypted credentials unchanged.

The r16 focused probe and traced tests verify both operations with PostgreSQL activity. The source test also checks that the stored access pair has a future expiration.

`ExternalSystemsService` is mounted at `/foundry-container-service/api/internal`. `POST /sources` resolves requested Magritte source RIDs, checks access, and creates five-minute one-time access-key/secret pairs in the encrypted credential store. Its response follows the client use site: each `resolvedSources` entry contains a `datasetLocator.datasetProperties.credential.oneTimeAccessKeyAndSecretPair`. Only the access key, source RID, expiry, user and a digest of the secret persist; the plaintext secret is returned once with `cache-control: no-store`.

`POST /direct-egress-and-credentials` validates approved network policy RIDs, resolves caller-owned named credential references, and stores the resulting credential aliases encrypted. The non-secret result is persisted separately so later requests can observe the configured policies and aliases. The exact direct-egress input is inferred because the shipped bundle declares the method but contains no local call site and there is no captured response.

`server/test/external-systems.test.ts` creates a real source, resolves it, checks encrypted persistence without plaintext leakage, checks unknown-source behavior, and writes and reads direct credentials through PostgreSQL. Repeating a source RID within a request yields one resolved entry; a subsequent request issues a fresh key pair. Reapplying direct credentials replaces the previous alias set for the caller.

The r15 routed trace reconfirms both operations with PostgreSQL activity. Tests verify the exact source-secret digest and read back replacement direct-credential metadata. The extractor now maps the service to `foundryContainerServiceApi`.
