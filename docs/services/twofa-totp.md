# twofa-totp

real two factor authentication for `twofamanagerApi` under `/twofamanager/api`. the service owns enrollment with a TOTP app, verification, ten single use recovery codes, a temporary lockout after repeated bad codes, and admin search, reset and unblock. code lives in `server/services/twofamanager.ts` and `server/lib/totp.ts`, tests in `server/test/twofa-totp.test.ts`.

## contract evidence

the admin plugin bundle `9f77610af0bd6d0b2f71fe8235e770a1859fe5a2f7f3b0da3e5b62fcd3d13c88.js` binds a Conjure client to `twofamanagerApi` with three endpoints:

- `GET /admin/search/{username}` returns a list of matches. the client reads `userId` and `blocked` from each item.
- `POST /admin/reset/{userId}` clears the account.
- `POST /admin/unblock/{userId}` clears a block.

the string `TwoFactorManagerService` does not appear in the bundle corpus. the enrollment, verify, status, disable and recovery routes have no client binding in the bundles, so their paths below are fossantir's own choice. the settings page talks to `MfaManagementService` on `controlPanelApi`, which is a separate service.

## endpoints

all routes live under `/twofamanager/api`. every user route acts on the current user.

| method | path | body | result |
| ------ | ---- | ---- | ------ |
| GET | `/status` | none | `enrolled`, `pending`, `recoveryCodesRemaining`, `blocked` |
| POST | `/enrollment/start` | none | `secret` shown once in base32, `otpauthUri`, `issuer`, `digits`, `periodSeconds` |
| POST | `/enrollment/confirm` | `code` | `recoveryCodes`, 10 values shown once |
| POST | `/verify` | `code` | `valid`, `method` of `totp` or `recovery`, `recoveryCodesRemaining` |
| POST | `/disable` | `code` | `enabled: false` |
| POST | `/recovery-codes/regenerate` | `code` | a fresh `recoveryCodes` list |
| GET | `/admin/search/{username}` | none | up to 50 matches with `userId`, `username`, `displayName` and the status fields |
| POST | `/admin/reset/{userId}` | none | `{}` |
| POST | `/admin/unblock/{userId}` | none | `{}` |

admin routes need the `twofamanager:administer-user` operation, which the organization administrator role carries, or the `isAdmin` flag.

## codes and errors

a TOTP code is RFC 6238 with HMAC-SHA1, a 30 second step and 6 digits. codes from one step before and one step after the current time are accepted. the service stores the last accepted step, so a code cannot be used twice.

a recovery code has the form `XXXX-XXXX` and is compared against a SHA-256 hash of its normalized form. each code works once.

errors use the conjure shape:

- `TwoFactorManager:InvalidCode`, 400, for a wrong, replayed or missing code
- `TwoFactorManager:Blocked`, 403, after five consecutive bad codes, for 15 minutes or until an admin unblocks
- `TwoFactorManager:NotEnrolled`, 404, for verify, disable or regenerate without a confirmed enrollment
- `TwoFactorManager:AlreadyEnrolled`, 409, for starting or confirming twice
- `TwoFactorManager:NotAuthorized`, 403, for admin routes called by a user without the operation

## storage

one row per user in the `kv` table, namespace `twofamanager`, key is the user id. the TOTP secret is sealed with AES-256-GCM. the key is a SHA-256 of the instance signing key, so resetting the `auth/jwt-secret` row makes enrolled secrets unreadable, and every user then needs an admin reset.

## verification

`bun test server/test/twofa-totp.test.ts` covers the RFC 6238 SHA-1 vectors at all six published times, base32 against RFC 4648, the one step window, replay rejection, the otpauth uri, a full enroll, confirm, verify and replay cycle, recovery code single use, disable, regeneration, lockout with admin unblock, admin search, admin reset and access checks.

## scope

not done: the secret is not rotated, there is no rate limit on the verify route beyond the lockout, and recovery codes do not expire. the older `docs/services/twofamanager.md` describes the stub that this note replaces.
