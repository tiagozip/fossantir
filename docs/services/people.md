# people (/people/api)

service file: `server/services/people.ts`. the bundle calls this base through the `peopleApi` client, which maps to `https://<host>/people/api`.

## endpoints

- `POST /profile/get-profiles` body `{userIds: string[]}` (a bare array also works) returns `{profiles: {[id]: Profile}}`. this is the shape the client reads in `getUserProfile` and the avatar and name resolvers (`t.profiles[e]`). unknown ids are omitted.
- `POST /users/get-batch` and `POST /users/batch` take the same body and return the bare map `{[id]: Profile}`.
- `GET /profile/current` returns the current user's profile. `GET /profile/{id}` returns one profile, 404 with a conjure error body when the id is unknown.
- `GET /profile/{id}/picture` serves the user's avatar, or 404 when there is none. profiles set `imageUrl` to the avatar url, or `null` so the client draws initials. see [avatars.md](avatars.md).
- `POST /profile/search-profiles` body `{query, pageSize, pageStart}` returns `{values: Profile[], nextPageStart: string | null}`. the query matches username, display name and email, case-insensitively. page size defaults to 50 and caps at 200. `pageStart` is a numeric offset encoded as a string.
- `POST /profile/get-edit-profile-permission` body `{userId}` returns `{editProfilePermission: {type: "allowed", allowed: {}}}` for the current user and `{type: "denied", denied: {}}` for anyone else. the client visits the union by `type`.
- `POST /profile/get-profile-field-settings` returns `{profileFieldSettings: {givenName, familyName, primaryEmail, bio, jobTitle, department, location, imageUrl}}`. each field has `{isEnabled: true, isEditable: true}`. ProfileEditor reads `imageUrl.isEnabled` directly, so an empty map crashes its props resolver.
- `POST /eventsink/create-events` accepts `{createEventRequests: [{type: "viewEvent", viewEvent: {userId, resourceRid}}]}` and records known resources for the current user. it returns 204.
- `POST /personal/get-recently-viewed-resources` returns `{recentlyViewedResources: [{resourceRid, lastViewedAt}]}` sorted newest first and capped by `numResources`. it honors `resourceKinds`, `excludedResourceKinds` and `resourceKindFormula`.
- `POST /personal/get-last-viewed-timestamps`, `/personal/get-resource-view-counts` and `/personal/get-resource-kind-view-counts` return maps named `lastViewedTimestamps`, `resourceViewCounts` and `resourceKindViewCounts` from the caller's rows in `people_resource_views`. The two counts count visits, not distinct resources.
- `POST /personal/get-favorites` and `/personal/get-favorites-by-formula` return `{orderedFavorites: [{resourceRid}]}` for known local resources. `/personal/get-favorites-by-resources` returns `{favorites: {[resourceRid]: boolean}}`. insert/delete single and batch favorite calls update a per-user list persisted in Postgres KV and return 204. Batch insertion deduplicates resource IDs and honors `desiredIndex`; batch changes await persistence. `server/test/people.test.ts` verifies batch insertion, reordering, deletion, formula filtering, and persisted values. the todo referenced `har/explore/model-studio/net.jsonl`, but that capture is absent from this checkout and `/srv/fossantir/har`, so these handlers are checked against bundle-derived request shapes instead of tenant bodies.

## profile shape (inferred)

`{id, userId, username, realm, givenName, familyName, displayName, email, primaryEmail, type, organization, imageUrl, bio, jobTitle, department, location}`

- `realm` is `fossantir`. the client drops profiles whose realm is `client-users-realm` or `palantir`.
- `givenName` is the first word of the principal's display name and `familyName` is the rest. the store has no separate name fields.
- editable fields override the seeded values after a profile patch.

- `POST /profile/get-popular-resources` and `POST /profile/get-recent-resources` query `people_resource_views` in PostgreSQL, grouped by resource and ordered by view count or latest timestamp, filtered by requested resource kinds and bounded by `numResources`. The router-dispatched tests in `server/test/people.test.ts` assert profile patch → lookup/search, view event → distinct popular and recent ordering, kind exclusion and a zero limit. The profile search and batch lookups refresh persisted edits from the `people/profiles` kv record; profile patches await the write before acknowledging it.

(vector `ProfileService` routes like `GET /profiles-for-project/{projectRid}` and `/profile/{profileRid}/versions` are not user account profiles. they expect profile environment and Spark config objects and are implemented in `server/services/vector.ts` backing `vectorProfileService`, including `GET /access/{enrollmentRid}/enrollment-profile-manager`, which evaluates enrollment identity and administrator privileges against PostgreSQL-resolved principals and is covered through the router in `server/test/profile-operations.test.ts`.)

## profile saving

`POST /profile/patch-profile` accepts `{profilePatch: {userId, overwrite, setGivenName, setFamilyName, setPrimaryEmail, setBio, setJobTitle, setDepartment, setLocation, setImageUrl}}` and returns `{patchedProfile}`. the editor in bundle `838a935466b6b4b0204d561d03fc913dc9b37c5a6e918b9758759b3be9664d29.js` sends this shape and caches the returned profile by `userId`. reads now include `userId` and `primaryEmail`, which the previous seed shape omitted.

only the current user can edit their profile. string values replace fields. null or omitted fields clear when `overwrite` is true and remain unchanged otherwise. the service writes to `server/data/people-profiles.json` through a temporary file and rename before returning success. all profile reads include the saved fields, including after a server restart. both files are gitignored.

verified in headless Playwright on port 5403. changing the job title through Update profile survives reload and a server restart. fresh contexts with delayed multipass responses report no console errors.

## /workspace/profile route

`/profile` is in `disabledApplicationRoutes`, so no profile app ships and the shell has no `profile` entry in `applicationRoutes`. the only code that builds a `/workspace/profile/<userId>` url is the comment mention link in the AIP Analyst bundles (`d4ebd3b6...js`, `dd50d78e...js`, `1c0f006d...js`, `2c478f7b...js`, function `eRD` and siblings), which opens `/workspace/profile/<encoded user id>` in a new tab. the people components also read `getAppRoute("people-profile-app")` or `"profile"` to build a "View profile" link and get nothing, so no link is shown.

`server/lib/profile-route.ts` redirects those urls with a 302 before the shell is chosen, so the link lands on a real screen instead of the Compass "404: Page not found":

- `/workspace/profile`, `/workspace/profile/current` and the current user's id go to `/workspace/settings/profile`, the own-profile editor.
- any other id goes to `/workspace/settings/users/<id>`, the user details page.

`server/test/profile-route.test.ts` covers the mapping. verified in headless Playwright: all three urls land on the editor or the details page. unknown ids show the Users list.

fixed client race: opening `/workspace/settings/users/<id>` directly used to throw `Cannot read properties of undefined (reading 'id')` from `handleDirectlySelectRow` in `ce36dd65...js`. the deep-link path runs `fetchSelectedUser`, which awaits `loadUser(id)` (dispatching `setUsers`) and then calls `handleDirectlySelectRow(0)`, reading `this.props.users[0].id` before the store update propagates back through `connect` into `this.props.users`, so the index is `undefined`.

served through a bundle alias in `server/index.ts` keyed on the `ce36dd65...js` sha with `force: true` so the patched source wins over the on-disk file, applying two `replaces`: `handleDirectlySelectRow` now guards `this.props.users[e]` before reading `.id`, and `fetchSelectedUser` navigates with `history.replace(e)` using the id it already holds instead of indexing the stale array. the details panel renders from the separately-set `selectedUserId`, so this keeps the url in sync without the crash. `rewriteAlias` grew a `replaces: [string, string][]` field for multiple edits and a `force` flag so an alias can override a bundle that also exists on disk; both are covered in `server/test/bundle-alias.test.ts`. verified in headless Playwright on port 6335: deep links to the current user and to a pre-registered user both open User details with no page errors.

The single-favorite delete is idempotent and updates the same ordered, per-user store as insertion and lookup. The contract test checks that a different favorite and another user’s entry are preserved.
Profile resource lists use recorded view events, ranked by count or recency, with resource kind filters. Profile field editability is scoped to the current user.
