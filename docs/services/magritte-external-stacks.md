# ExternalStackService

The r17 routed trace reconfirms the seven assigned operations. A rotation regression test verifies that generating a new destination secret rejects the old one and that successful registration clears the persisted digest.

The r16 focused probe and traced tests verify all seven assigned operations. Bulk metadata shows an unregistered stack before registration and the persisted registration and source RID afterward.

The eight external-stack operations under `/magritte-coordinator/api` use a PostgreSQL KV registry. Create returns `{stackRid}`. The RID list returns `{rids}`, bulk metadata returns `{metadata}`, and frontend preload shows registered stacks. Destination registration accepts either an empty request or a one-use secret; generating a secret returns `{stackRid, secret, sourceMagritteCoordinatorServiceConfiguration: {uris}}` and stores only its digest. Source registration consumes the local destination secret when `destinationStackRidOnSourceStack` is supplied, and `create-magritte-source-v2` creates an entry in the existing Magritte source registry. These are local registration operations, not a cross-instance data transfer protocol. Empty destination registration leaves an already-generated one-use secret available for the subsequent source registration (the client registers before exporting the secret). The routed test exercises that order and verifies the secret cannot be replayed.

The client supplies the operation paths but no corresponding captured response was available. `server/test/magritte-external-stacks.test.ts` checks all eight operations, rejection of bad/replayed secrets, and shared source persistence.

`ExternalStackSharingService` under `/magritte-coordinator/api/external-stack-sharing` shares and unshares Compass projects on destination-registered stacks, stores project sharing timestamps on the stack record, lists shared projects per stack, and resolves synchronized datasets from datasets inside shared projects. Both bulk-load calls require an ID list: malformed requests return `INVALID_ARGUMENT`, while valid empty lists select nothing.
The client bundles confirm the external-stack wrapper shapes, while no captured tenant response was available. `server/test/magritte-external-stacks.test.ts` checks all eight operations plus sharing routes, invalid bulk requests, rejection of bad/replayed secrets, and shared source persistence. Tracing shows PostgreSQL or shared registry memory for each route.

The r15 routed trace reconfirms the seven assigned stack operations and explicitly verifies the persisted registration digest before consumption. The extractor maps `ExternalStackService` to `magritteCoordinatorApi`.
