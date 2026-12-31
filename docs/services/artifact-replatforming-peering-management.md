# Artifact replatforming peering management

`POST /ai-fde/api/artifact-replatforming-peering-management/get-is-arp-config` reads flags keyed by `localRelationshipRid` and `gothamNamespaceRid`. `PUT .../update-is-arp-config` persists the boolean `isArp` as the local flag. The remote flag defaults to false: no remote peering transport is implemented, so changing the local setting cannot imply a remote change. Missing keys and non-boolean updates are rejected.

The request and `localIsArp`/`remoteIsArp` response fields are inferred from the control panel client. Configurations use the shared PostgreSQL key-value store. The contract test toggles the local setting with a non-default remote flag and verifies namespace isolation.
