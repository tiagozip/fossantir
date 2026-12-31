# workspace-settings service

file `server/services/workspace-settings.ts`, prefix `/workspace/api/settings`. state and validation live in `server/lib/workspace-settings-store.ts`, and the whole state is one jsonb row in the `kv` table (`workspace-settings/state`), so settings survive restarts.

## endpoints

all of them are `WorkspaceSettingsService` calls from the control panel.

- POST `/organizations/{rid}/settings-v2` and `/enrollments/{rid}/settings` take `{ settingNames }` (empty means all) and return `{ settings: Setting[] }`
- PUT `/organizations/{rid}/setting-v2` takes the setting itself, PUT `/enrollments/{rid}/setting` takes `{ setting }`. both return null
- DELETE `/organizations/{rid}` and `/enrollments/{rid}` take `{ settingNames }` and return null
- POST `/organizations/batch-v2` reads requested scopes and setting names from PostgreSQL; group reads filter stored group settings
- GET `/organizations/{rid}/application-settings` reads `APPLICATION_SETTINGS.applicationSettings`; POST `/approval-policy` filters `APPROVAL_POLICY.policyBySettingName`
- PUT `/organizations/{rid}/create-pending-{application-settings|approval-policy|organization-setting-v2}` stores the supplied pending request with creator, organization and timestamp, returning its generated rid. POST `/get-pending-*` filters by requested rid array and creator (admins can see all). These are durable proposals, not auto-applied changes; approval task integration is not implemented.
- POST `/contentSecurityPolicyBlocklist` and `/defaultContentSecurityPolicy` accept an organization rid and read the corresponding scoped settings, with a self-only default CSP

the organization `settings-v2` contract test writes two different settings and requests just one, checking the filtered union value.

a `Setting` is `{ type: "platformLogo", platformLogo: "<value>" }`. the setting name the client asks for is the type in upper snake case, for example `PLATFORM_LOGO_SMALL`.

## platform logo

route `/workspace/control-panel/organization/<org rid>/platform-experience/platform-logo/organization`, with `/enrollment` for the enrollment scope.

types `platformFavicon`, `platformLogoSmall`, `platformLogo` and `platformLogoLarge` hold a base64 data url of an svg, png, jpeg or gif, at most 512 KiB. `platformTitle` holds a string of 1 to 100 characters. an invalid value gets a 400. writes and deletes need an admin and get a 403 otherwise.

the organization value wins over the enrollment one. the workspace shells fill `platformBranding` in the page environment data from `platformBranding()`, which is how the client shows `favicon`, `smallLogo`, `mediumLogo`, `largeLogo` and `platformTitle`. the client falls back to the default mark for any that is null.

## login page logo

`/login/logo.svg` and its alias `/login/logo` serve the medium logo, then small, then large, with the stored content type. an svg is sent with `sandbox` and `nosniff` so scripts inside it never run. with nothing set, the route serves `assets/logo.svg`.

tests: `server/test/platform-branding.test.ts` and `server/test/workspace-settings-operations.test.ts` (all thirteen assigned settings reads and pending writes are traced with PostgreSQL work).
