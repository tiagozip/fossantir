# twofamanagerApi

`docs/reference/endpoints.json` maps this key to `/twofamanager/api`.

## local fallback behavior

`GET /twofamanager/api` and its trailing-slash variant return `{"values":[],"nextPageToken":null}`. other requests under this prefix return HTTP 404 with `{"errorCode":"NOT_FOUND","errorName":"TwoFactorManagerService:EndpointNotFound"}`. requests outside the prefix return `undefined`.

these are local fallback shapes, not recovered Foundry contracts. the service name in the error is inferred from the endpoint key. an unknown rid receives the same endpoint error because no resource route has been identified.

## contract search

the key `twofamanagerApi` appears once, in bundle `4e05373665595601e3fecc4337c0799d72cfd84a5ce76371052e91baf0e1b816.js`, as an availability gate: `cp()` returns false when `getServiceUrl("twofamanagerApi")` is null and otherwise calls `MfaManagementService.isAvailable`. that Conjure client is bound to `controlPanelApi`, not to this prefix. the strings `twofamanager-admin-plugin` are static asset names. no Conjure call is bound to `/twofamanager/api`, and `server/captured` has no matching response directory.

`PersonalActivityService` is bound to `peopleApi` in bundle `e5433e903b31cf6e552959b1b319885ea35abaf3eef06c0c243949a9cf5bd375.js`, not `twofamanagerApi`. the concrete bridge table in `8ae724fa13638e2dcb2cba03bd0453c44c076003ded211eee946c89acaebd973.js` exposes `POST /personal/get-recently-viewed-resources`, `/personal/get-last-viewed-timestamps`, `/personal/get-resource-view-counts` and `/personal/get-resource-kind-view-counts`; those handlers now live in `server/services/people.ts` and read the same local `viewedResources` map used by GraphQL recents.

no writes are accepted on twofamanager, no execution or authentication success is fabricated, and no seed data is duplicated. this module does not need store data or an in-memory write map yet. browser compatibility is unverified.

## verification

checked with Biome and HTTP requests on port 5423 for the root page, trailing slash, an unknown rid and an unsupported POST. verified service registration and the absence of router skip or stub lines for these requests.

## scope

status: out of scope. the key `twofamanagerApi` is only an availability gate. the one Conjure service the settings page calls, `MfaManagementService` (`GET /mfa/is-available`, `GET /mfa/provider/{providerRid}`, `PUT /mfa/provider/{providerRid}/method/{mfaMethod}`), is bound to `controlPanelApi` and belongs in `docs/services/control-panel.md`. `server/services/control-panel.ts` answers `is-available` with `false`, so the gate stays closed and the other two routes are never called. no route exists under `/twofamanager/api`.

## login integration

`server/lib/login.ts` uses the exports `beginTwoFactor`, `finishTwoFactor`, `checkTwoFactor`, `newTwoFactorRecovery`, `twoFactorStatus` and `resetTwoFactor` for the `/login/2fa` prompt and the `/login/account` page. the rules for when a sign-in asks for a code are in [auth.md](../self-hosting/auth.md#two-factor).
