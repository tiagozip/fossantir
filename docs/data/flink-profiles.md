# flink profiles

`flinkProfilesApi` maps to `/flink-cluster-manager/api` in `docs/reference/endpoints.json`.

## contract evidence

searches of the local JavaScript corpus found no `flinkProfilesApi` reference, no Flink service Conjure call table, and no literal `flink-cluster-manager` path. the corpus contains Marketplace `flinkProfile` input shapes whose display metadata is `flinkProfile.about`. there are no captured Flink responses. the `ProfileService` table in `9449b33d4231481f0e7514e1ca1469b19fac410515049750fe18725d08eb65da.js` has `/profiles` endpoints, but its association with Flink is unverified.

## local behavior

these routes are inferred compatibility fallbacks, not verified Foundry contracts:

- `GET /profiles` returns `{values, nextPageToken: null}` from postgres.
- `POST /profiles` stores the supplied object and returns it with a generated `rid`, `createdBy`, `createdAt` and `updatedAt`.
- `GET /profiles/{rid}` retrieves a profile.
- `PUT /profiles/{rid}` merges supplied fields while preserving the rid, creator and creation time.
- `DELETE /profiles/{rid}` deletes a profile and returns 204.
- `GET /profiles-for-project/{projectRid}` filters stored profiles by `projectRid`.
- `POST /profile/{profileRid}/versions` returns the profile snapshots saved after creation and updates.
- `POST /profiles/{profileRid}/config` merges config fields into the profile.
- `POST /profiles/{profileRid}/permissions` records the supplied permissions object.
- `GET` and `POST /enrollment-profiles/{enrollmentRid}` list and create profiles scoped to an enrollment rid.
- `PUT` and `GET /enrollment-profiles/{enrollmentRid}/default-new-profile` set and read a stored default profile.
- `GET /required-backing-repos` returns an empty page.
- `GET /artifacts-backed-profiles-enabled` returns `false`.
- `GET /access/{enrollmentRid}/enrollment-profile-manager` returns `true`.

unknown profile rids return 404 with `errorCode: "NOT_FOUND"` and `errorName: "FlinkProfiles:ProfileNotFound"`. an optional `projectRid` must identify a project in the shared store. stored records use the shared postgres `kv` table under `flink-cluster-manager:*` namespaces, so created profiles survive server restart and can be shared by two dev servers on the same database.

these handlers do not launch Flink clusters. the local contract now treats this service as profile metadata only. Flink execution stays with the streaming engine work in `docs/data/foundry-stream-worker.md`.

validation on `server/test/flink-profiles.test.ts` covers postgres persistence, project filtering, config updates, version snapshots, deletion, enrollment defaults, invalid bodies, missing projects and the capability routes. biome passes for the service and test.
