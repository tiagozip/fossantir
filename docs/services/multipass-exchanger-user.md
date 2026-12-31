# Multipass exchanger user

`GET /ai-fde/api/user/is-admin` reads the current user's effective admin status from the existing account store (falling back to the session principal for the initial admin). `GET /ai-fde/api/user/systems` returns `{ systems: { [systemId]: { systemName } } }` using distinct `mpxSystemId` values from persisted artifact imports. The ID is used as the display name until the local backend has a dedicated system catalog. Both are exercised by `server/test/multipass-exchanger-user.test.ts` against changing database state.
