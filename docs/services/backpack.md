# backpack-rest

`server/services/backpack.ts` serves `/backpack-rest/api`, the user preferences service (PACK) behind the Preferences panel in `/workspace/settings` and the control panel color scheme.

Overrides are stored per user in the `kv` table under namespace `backpack-overrides`, keyed by user id, as `{ crossApp: { [preferenceId]: value }, app: { [appId]: { [preferenceId]: value } } }`. Values keep Foundry's union shape, for example `{ "type": "string", "string": "dark" }`.

Endpoints covered:

- `GET /user-preferences/configurations/cross-app/categories` and `POST .../cross-app/preferences`: the date/time and appearance categories, backed by `kv` (`backpack-configurations`) and filtered by `preferenceIds` when requested. `ca-dark-mode-id` is an enumeration of `light`, `dark`, `system`.
- `POST /user-preferences/configurations/apps/categories` and `.../apps/preferences`: configured apps include `control-panel-app`, `gotham-application-gaia`, `gotham-application-kairos`, `gotham-application-stencil`, and `pack-demo-app`, read from `kv` (`backpack-configurations`) and filtered by `appIds` and per-app `preferenceIds`. They each have their own dark mode id (e.g. `control-panel-dark-mode-id`) overriding `ca-dark-mode-id`.
- `POST /user-preferences/overrides/cross-app` and `/overrides/apps`: read stored overrides.
- `PUT /user-preferences/overrides` and `PUT /user-preferences/overrides/apps/{appId}`: write cross-app or single-app overrides, a `null` value deletes. Invalid dark mode values return a 400 `InvalidArgument` error.
- `PUT /user-preferences/overrides/on-behalf-of`: writes overrides for `userId` when called by that user or an `organization-administrator`.
- `POST /user-preferences/evaluate`: app override first, then the cross-app value for `<app>-dark-mode-id`.
- `POST /user-preferences/test-evaluate`: evaluates ordered `APP` then `CROSS_APP` `groupRules` and `defaultValue` entries against a `userId`, `groupId` or `groupIds` subject using stored group memberships.

Hubble's `UserPreferencesService` routes on `/hubble-server/api` (`GET`/`POST`/`DELETE /user-preferences`, `GET`/`POST /user-preferences/global`, `GET`/`PUT /user-preferences/v2`, and `GET`/`PUT /user-preferences/v2/global`) persist caller-scoped and admin-gated global table preferences in `kv` (`hubble/preferences`).

The client only finds this service when the shell advertises it, so `server/index.ts` adds `backpack-rest` to the endpoints map and the Preferences feature flag `8b863935-9b01-4401-84e8-dab125819ae2` to `enabledFeatureFlags`.

Apps other than the control panel read the theme from `localStorage` key `foundry:color-theme`. `server/index.ts` writes the saved value into that key before the app boots, and `patches/theme-sync.js` saves any change to that key back through `PUT /user-preferences/overrides`.

Only job-tracker, vulcan and the control panel pages that report dark support have dark styles in the bundles. For every other app the saved scheme is applied by `patches/theme-sync.js`, which mirrors a successful Preferences panel save into `foundry:color-theme` so the change applies without a reload. Job-tracker and vulcan apply their own dark class and are left alone.

Adding only Blueprint's dark class (`bp6-dark`, `bp5-dark` or `bp4-dark`, matching the `bpN-` prefix found on the page) to `body` is not enough, because every app hard-codes light surfaces in its own hashed classes, so the page ends up half dark with unreadable text. To fix this across all apps, `patches/theme-sync.js` contains a dynamic dark mode CSS generator that watches `document.styleSheets`.

When dark mode is active, the script processes all loaded CSS rules that have non-Blueprint classes and hard-coded light colors, remapping them to Blueprint's dark palette: backgrounds to `#1c2127`, `#252a31`, `#2f343c` and `#383e47`, dark text to `#f6f7f9` or `#abb3bf`, colored text lightened until it reaches 6.2 contrast on `#252a31`, translucent black borders and overlays to translucent white, borders to `#383e47` or `#404854`. Hover and selected rules map to the lighter `#2f343c`. White text on colored fills is kept. The translated rules are injected into a single `<style id="fossantir-dynamic-dark">` element.

Because the CSS is generated on the fly in the browser, dark mode works instantly on all apps, and perfectly tracks any bundle updates without needing static regeneration. 

To cover light-background images, the dynamic stylesheet includes a hard-coded inversion filter for specific elements (the notepad widget preview card, the control panel welcome banner, ontology object icon tiles, and map tiles). It also injects a few manual overrides for specific components (like the file selector resource panel text and notepad illustrations).

The control panel puts its theme class on its own root element instead of `body`, so `SCOPED_ROOTS` in `theme-sync.js` also toggles the dark class on `[class*="control-panel-shell__color-scheme__"]` and a throttled subtree observer re-adds it after React renders. Its own `control-panel-dark-mode-id` preference is consulted first, falling back to the cross-app scheme if unset. This is managed by mirroring its preference to `foundry:color-theme:control-panel-app`.

the basemap picker injected by `patches/map-basemap.js` carries `bp6-button bp6-outlined` and is restyled to the 30px height of the neighbouring Save as and gear buttons, with a 16px map icon and an inset outline in light and dark.
