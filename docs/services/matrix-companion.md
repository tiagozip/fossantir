# matrix companion

`MatrixCompanionService` (`/gotham-matrix-service/*`) is reached by the client through the `aiFdeApi` base, so the live path is `/ai-fde/api/gotham-matrix-service/*`. `server/services/matrix-companion.ts` serves both that path and the bare `/gotham-matrix-service` prefix. there is no real Matrix homeserver, so rooms are local ids (`!<uuid>:local`) and users map to `@<username>:local`.

## state

migration `103_matrix_companion.sql`:

- `matrix_channels (channel_gid, room_id, data jsonb)`: one row per channel, DM or discussion. `data` holds members, bot flag, archived flag, audio thread flag, AIP flag, enabled chat integrations and dataset syncs. mutations lock the row with `for update` inside a transaction.
- `matrix_chat_integrations (namespace_rid, integration_name, data jsonb)`: chat integrations scoped by namespace.
- deployment values (`feature-flags`, `realm-mapping`, `server-configuration`) are read from the `matrix-companion` kv namespace with defaults.

## operations

- create: `create-channel`, `create-discussion`, `create-dm` (409 on a duplicate gid, creator is always a member).
- lookups: `lookup-channel-gid`, `lookup-channel-gids`, `lookup-channel-gids-and-access` (access is membership and not archived), `lookup-room-id`, `lookup-room-ids`. unknown ids come back as `null` in the batch forms and 404 in the single forms.
- membership: `invite-many`, `kick-many`, `join-channel`, `archive-channel`, `audio-thread-active`, `bot-members`, `enable-bot`, `disable-bot`.
- discovery: `suggested-channels`, `suggested-channels-v2` (namespace and excludeJoined filters, archived hidden), `bridge-status` (counts live channels).
- chat integrations: `chat-integration` POST (register) and PUT (rename, change object type), `chat-integrations?namespaceRid=`, `chat-integration/{name}?namespaceRid=` DELETE, `enable-chat-integration` and `disable-chat-integration` (the integration must exist).
- dataset sync: `setup-foundry-sync` (the dataset must exist in Compass), `add-channel-to-dataset-sync` (needs an existing sync for that dataset), `foundry-sync` PUT (reads a channel's syncs) and DELETE.
- AIP: `setup-aip-for-channel`, `aip-integration-status/{channelGid}`.
- identity: `remote-ids`, `lookup-multipass-ids`, `is-service-user` read local accounts (`service-` usernames or the `service-user` role count as service users).

## inferred shapes

no captured bodies exist. request field names come from the client's call sites (`integrationName`, `newIntegrationName`, `newObjectTypeRid`, `namespaceRid`, `datasetRid`, `objectTypeRid`); response wrappers (`channels`, `integrations`, `syncs`, `members`) are ours.

tests: `server/test/matrix-companion.test.ts`.
