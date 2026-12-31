# Product setting

an admin picks which pltcorp product the instance presents itself as: Foundry, AIP, Gotham or Maven. first-run setup asks for it right after the first admin account is created, with Foundry selected. after that it lives in Control Panel under Product. `/workspace/fossantir-product` opened directly redirects there. the choice is stored in the kv table under `product-flavor/state`, and `FOSSANTIR_PRODUCT` sets the value used before anyone saves one.

with Gotham or Maven picked, `/`, `/workspace`, `/workspace/home` and Compass home redirect to the first enabled Gotham app, normally `/workspace/gaiaHomeApp`. add `?foundry=1` to reach Compass, which the Gotham launcher's "Open Foundry" item does.

## api

- `GET /fossantir/api/admin/product` returns `{product, title, platforms, athena, aip, options}`.
- `PUT /fossantir/api/admin/product` with `{"product": "gotham"}` saves it. only admins can call either one.

open tabs pick up the change on reload, because the flags go into the page shell.

## what the client reads

the bundles have no single product switch. the flavor comes from these inputs:

- `isAthenaEnabled` in the `x-workspace-page-environment-data` meta tag. Athena is pltcorp's internal name for Gotham. Control Panel hides every extension whose registry entry has `visibility.requiresAthena: true` while this is false, and logs "Athena is not enabled".
- enrollment platforms from `/control-panel/api/enrollments/by-rids/platforms` and `/enrollments/by-organizations/platforms`. an extension with `platforms: ["gotham"]` only is hidden unless `GOTHAM` is listed. the enum has `FOUNDRY` and `GOTHAM`, and some registry entries also name `apollo`.
- `/control-panel/api/environment/available-platforms`, which Control Panel shows as "Available platforms" in its header.
- `/workspace/api/userHasAccessToAthenaApplications`, read as `{userHasAccessToAthenaApplications}`. the AIP assist sidebar and the agent tool editor use it to offer Gotham sources next to Foundry ones. `/workspace/api/athenaEnabled` returns a bare boolean.
- `platformBranding.platformTitle` in the same meta tag. the client falls back to "Palantir" when it is null. a title set in Control Panel branding still wins over the product title.
- AIP has no platform of its own. it is Foundry with `me.isAipEnabled` true in GraphQL, which `server/lib/aip-settings.ts` answers.
- Maven has no platform, flag or branding string in the corpus. the only `MAVEN` enum is the package repository type next to `NPM` and `PYPI`.

| product | platforms | isAthenaEnabled | AIP forced on | title |
| --- | --- | --- | --- | --- |
| Foundry | FOUNDRY | false | no | Foundry |
| AIP | FOUNDRY | false | yes | AIP |
| Gotham | FOUNDRY, GOTHAM | true | no | Gotham |
| Maven | FOUNDRY, GOTHAM | true | yes | Maven |

the captured shells had `isAthenaEnabled: true`. Foundry mode now sends false, so the Athena extensions below are hidden until an admin picks Gotham or Maven.

## what renders

verified in headless Chromium on 2026-11-28 against a private database, switching through all four products. each one saved, and the meta tag, the Athena endpoint, the platform endpoints and the Product page all reflected the choice.

- Control Panel's header lists "Foundry" alone in Foundry and AIP mode, and "Foundry" and "Gotham" in Gotham and Maven mode.
- the Control Panel title stays "Foundry Control Panel" in every mode. the string is a literal in the bundle, so changing it would need a patch.
- the Athena extensions that become visible in Gotham and Maven mode are `bas-location-ov` (`/browser`), `cerberus`, `chat`, `chat-bridge-admin`, `dossier`, `gaia` and `gaia-org`, `gotham-app-bar-org`, `maverick` and `tagging-org`. they are settings pages inside Control Panel. the Gotham apps they configure have no code in the corpus, so nothing past those settings pages renders.
- the workspace application portal and sidebar app list read the client's built-in app registry and show an entry only when `applicationRoutes` has a route for it. in Gotham and Maven mode the shell adds a route for each enabled Gotham app, so Gaia Home, Graph, Gotham Object Explorer, Target Workbench, Dossier, Browser, Sheets, Slides, Chat, Inbox, War Room, Maverick and FMV Player appear there with the registry's names and icons. Foundry and AIP mode leave them out. see [gotham.md](../apps/gotham.md#routes).
