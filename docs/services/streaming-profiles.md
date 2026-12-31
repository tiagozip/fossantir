# Streaming profiles

`StreamingProfilesService` is served under `/flink-cluster-manager/api` by `flink-profiles.ts`, reusing the existing PostgreSQL KV profile registry and profile version history.

- `GET /profiles/all` returns `{ available: Profile[] }`. The bundle flattens the response map's arrays and selects profiles by `name`.
- `PUT /profiles/import` takes `{ projectRid, profileName }`, requires an existing project and named profile, persists a deduplicated `importedProjectRids` association, and returns the updated profile. Project profile listings include these imports.

Profiles are created through the existing `POST /profiles` handler. No running Flink cluster is claimed. `server/test/flink-profiles.test.ts` creates, lists, imports, reads back and deletes a tiny profile; both listed operations trace PostgreSQL work.
