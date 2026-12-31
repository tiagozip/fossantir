# peering (/multipass/api/peering)

service file: `server/services/peering.ts`, migration `server/db/migrations/224_multipass_peering.sql`, tests in `server/test/peering.test.ts`. `PeeringService` is called through `multipassApi` (`/multipass/api`).

## endpoints

- `GET /peering/state` returns `{systemId, entityCount, realmMappingCount}`, generating and persisting a `systemId` in Postgres KV under `multipass-peering/state` on first read. Both mapping counts come from a single SQL snapshot, without loading the mapping documents.
- `PUT /peering/entities` upserts `{localId, remoteId, ...}` entries into `multipass_peering_entities` and returns `{entities}`. Duplicate `remoteId` mappings return 409 (`Default:Conflict`).
- `PUT /peering/entities/local` and `PUT /peering/entities/remote` filter persisted entities by `localIds` or `remoteIds` and return `{entities}`.
- `DELETE /peering/entities` deletes entities matching `localIds` and returns `{deleted}`.
- `PUT /peering/realms` upserts `{localRealm, remoteRealm, ...}` entries into `multipass_peering_realms` and returns `{realmMappings}`. Duplicate `remoteRealm` mappings return 409 (`Default:Conflict`).
- `PUT /peering/realms/local` and `PUT /peering/realms/remote` filter persisted realm mappings by `localRealms` or `remoteRealms` and return `{realmMappings}`.
- `DELETE /peering/realms` deletes realm mappings matching `localRealms` and returns `{deleted}`.
- `PUT /peering/export` exports `{entities, realmMappings}`, optionally filtered by `localIds` and `localRealms`. An omitted filter includes all mappings of that kind; an empty filter includes none.
- `PUT /peering/import` imports `{entities, realmMappings}` (or `{payload: {entities, realmMappings}}`) transactionally and returns `{importedEntities, importedRealmMappings}`. A conflict rolls back every mapping in the payload.

`server/test/peering.test.ts` drives all eleven operations through the router and checks filtering, deletion, import/export round trips, persisted rows, uniqueness conflicts, transactional rollback and replacement of an existing remote mapping. A traced scratch-database run verified all eleven operations with `state: ["pg"]`. The operation extractor maps this bundle service to `multipassApi` for coverage regeneration.
