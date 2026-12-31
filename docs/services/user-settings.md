# UserSettingsService

`UserSettingsService` is reused across four backend services:

- **Control Panel** (`/control-panel/api/user-settings` and `PUT /user-settings/{add|remove}-favorite/{extensionId}`): persists a per-user `favorites` list in `kv` (`control-panel-favorites`).
- **Monocle** (`GET`/`PUT /monocle/api/settings/builder` and `GET`/`PUT /monocle/api/settings`): stores per-user builder blobs in `kv` (`monocle-builder`) and caller-scoped settings envelopes (`{ settings }`) in `kv` (`monocle-user-settings`, preserving `monocle/state` for the legacy default user).
- **Opus** (`GET`/`PUT /opus-server/api/config/user`): reads and writes caller-scoped map user settings in `kv` (`opus-user-settings`), preserving `basemapId` alongside `settings`.
- **Notifications** (`POST /notifications/api/batch/settings` and `GET`/`POST /notifications/api/settings`): stores notification preferences per user in `kv` (`notifications`, `settings` for the legacy default user and `settings:<userId>` for other callers), supports admin `onBehalfOf` updates on `POST /settings`, and returns a map keyed by requested user ID on `POST /batch/settings` (exposing other users' stored settings only to admins).

`server/test/user-settings-operations.test.ts` exercises caller isolation, add/remove favorites, builder blobs, Monocle and Opus settings round-trips, per-user notification batch reads, delegated `onBehalfOf` updates, full `router.dispatch` requests across `/control-panel/api`, `/monocle/api` and `/notifications/api`, and single-endpoint operation inventory binding via `scripts/operations/settings-endpoints.ts`.
