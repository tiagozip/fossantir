# ConnectorCredentialService

`/ai-fde/api/connector-credentials/v1` stores external system connector secrets in the shared encrypted credentials table. The configuration endpoint computes whether any external-system-connector credentials exist, and writes require an admin current user. `storeCredentials` accepts `{sourceSystemId, namespaceRid, changes: {updatedSecrets, removedSecrets}}`; aliases are scoped by namespace and source system before being passed to `server/lib/credentials`, so updates rotate the encrypted row and removals delete it.

The bundle only observes a boolean from `GET /configuration` and ignores the write response body, so successful writes return 204. `server/test/connector-credentials.test.ts` verifies permission denial, encrypted persistence, rotation, deletion and validation.
