# MfaManagementService

`server/services/mfa-management.ts` serves `MfaManagementService` under `/control-panel/api/mfa`.

- `GET /control-panel/api/mfa/is-available` returns `{isAvailable}`, which the authentication screen unwraps, derived from whether any authentication provider in `auth_providers` is enabled.
- `GET /control-panel/api/mfa/provider/{providerRid}` resolves `providerRid` against `auth_providers` (`404` when absent) and returns the stored MFA method (`"EXTERNAL"`, `"TWO_FA"` or `null` when unset).
- `PUT /control-panel/api/mfa/provider/{providerRid}/method/{mfaMethod}` validates `"EXTERNAL"` and `"TWO_FA"`, requires an admin caller before looking up the provider, and persists the method in the `mfa-methods` KV namespace.

`server/test/mfa-management.test.ts` calls both provider operations through router dispatch, writes both methods, checks that two providers keep independent settings, and checks that a deleted provider returns `404`. It also verifies that a non-admin cannot write an MFA method and leaves no persisted setting. Reverified on 2026-11-29 with the operation tracer: successful provider GET and PUT calls record `pg` state. The test also verifies that raw provider IDs and authentication-provider RIDs address the same persisted method. `scripts/operations/extract.ts` explicitly binds this service to `controlPanelApi`, correcting the historical unhandled classification on inventory regeneration.
