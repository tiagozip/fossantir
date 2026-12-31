# Serving pltcorp Gotham apps

This note covers what it would take for fossantir to serve Gotham's own frontend, meaning the graph, map, dossier and object explorer screens, the way it already serves Foundry's unmodified client. It is research only. All evidence comes from the bundle corpus in `bundles/frontend/` (141,539 files), `docs/` and `server/`. Nothing was fetched from pltcorp.

## Short answer

The corpus has no standalone Gotham web client. What it has is Foundry's side of the Foundry and Gotham integration: type mapping, artifact import, RevDB migration, the activity feed, app bar config, the Matrix chat bridge and a set of Gotham-flavored apps that Foundry itself hosts behind an "Athena" flag. Getting real Gotham screens to render needs Gotham's own bundles and shells, and we have no legitimate copy of them. The parts Foundry already ships can be finished, and fossantir can show Gotham-style workflows through Foundry's own map, graph and object apps today.

## What Gotham code is already in the corpus

3,073 bundle files contain the string "Gotham". Nearly all of them are Foundry apps that talk about Gotham, not Gotham apps. The groups are below.

### Ontology type mapping

Ontology Manager can map Foundry object and property types onto Gotham types so that a paired Gotham instance can read Foundry objects. The client calls three endpoints on `OntologyMetadataGothamTypeMappingService`.

- `/ontology/typemapping/getGothamObjectTypes/{ontologyRid}`
- `/ontology/typemapping/getGothamPropertyTypes/{ontologyRid}`
- `/ontology/typemapping/loadGothamTypeInstallationStatuses/{ontologyRid}`

The `GothamMapping` type name appears 2,072 times, and the ontology modification validator has nine Gotham error variants such as `objectTypeGothamMappingAlreadyInUse` and `sharedPropertyTypeHasModifiedGothamUris`, each repeated in 719 bundles. The Gotham URI namespaces the client knows are `gotham.object`, `gotham.object-internal`, `gotham.object-external`, `gotham.object-external-record` and `gotham.object-extended`. fossantir handles none of the three typemapping endpoints yet. They fall through to `{}`.

### Services fossantir already implements

- `GothamActivityConsumerService` in `server/services/gotham-activity-consumer.ts`, with notes in [gotham-activity-consumer.md](../services/gotham-activity-consumer.md).
- `GothamArtifactImportService` in `server/services/gotham-artifact-import.ts`, see [gotham-artifact-import.md](../services/gotham-artifact-import.md).
- `GothamAppBarConfigurationAppConfigService` in `server/services/gotham-appbar-config.ts`, see [gotham-appbar-config.md](../services/gotham-appbar-config.md).
- The Matrix bridge paths under `/gotham-matrix-service/` (about 30 routes such as `create-channel`, `lookup-channel-gids` and `foundry-sync`), covered in [matrix-companion.md](../services/matrix-companion.md).

### Services the client knows but fossantir does not implement

- `GothamArtifactService` and `GothamOntologyMigrationService`.
- `GothamRevdbMigrations` and the `/revdb-import/...` routes: enable, config, status, pause, reimport, `pxml-parse/build` and `pxml-import/replacement/start`. RevDB is Gotham's revisioned object store and PXML is its export format, so this is the path that pulls Gotham data into Foundry objects.
- `GaiaMapService`, `GaiaUploadService`, `GaiaAppConfigAppConfigService`, `GaiaEnhancementsAppConfigAppConfigService` and `GaiaSearchTemplateConfigAppConfigService`. Gaia is the collaboration map. Its client exposes `/public/createMap`, `/public/addArtifactsToMap`, `/public/addAsAcmeObjectsToMap`, `/public/addAnnotations`, `/public/linkMaps` and `/public/getMapReadFilter/{mapGid}`, among others.
- `DossierInternalConfigurationService`.
- The developer docs bundle describes one public Gotham API family, `/gotham/v1/maps/...` (for example `loadWithExtension` on `/gotham/v1/maps/load/{mapGid}`). Only the map family appears.

### Gotham apps registered inside Foundry

The workspace app registry lists apps gated by `visibility.requiresAthena`. These are the Gotham-lineage apps that a Foundry tenant can host itself.

| app id | url path |
| --- | --- |
| gaia | `/gaia`, `/gaia-org` |
| dossier | `/dossier` |
| gotham-app-bar | `/gotham-app-bar-org` |
| tagging | `/tagging-org` |
| bas-location-ov | `/browser` |
| cerberus | `/cerberus` |
| maverick | `/maverick` |
| chat-bridge-admin | `/chat-bridge-admin` |

None of these has a captured shell in `server/shells/` (91 shells, none for these ids), and their entry chunks are not in the corpus. The registry entry is all we have, so clicking them in the app switcher leads nowhere.

### Gotham-like screens fossantir already renders

- Map: `server/shells/map.html` with the Gaia globe renderer, documented in [map.md](../apps/map.md). Object layers, flight arcs and polygons render on the satellite globe.
- Graph: Vertex (`server/shells/vertex.html`) uses the `/graph/v2/...` contract (graphs, templates, pointers, versions, publish), handled in `server/services/vertex.ts`. This is Foundry's link-analysis graph and is the closest thing to a Gotham graph.
- Object explorer and dossier-style views: Object Explorer, `object-view.html` and the object set services. Search-around lives in `server/services/search-around.ts` and `advanced-search-around.ts`.
- Geotime and tracks: `server/services/geotime-search.ts`.

## Is a standalone Gotham client present

No. Four things would be needed and none of them is in the corpus.

1. Shell HTML for Gotham's routes. Foundry shells are server-rendered pages at `/workspace/<app>` whose `<meta>` tags carry the entry manifests (see [recon.md](recon.md) and [app-shells.md](app-shells.md)). Gotham is served under its own base path, which the client itself names as the "GFIS friendly path" `<HOST>/gotham/ui`. We have no capture of any page under it.
2. Entry bundles and the webpack runtime for Gotham apps. The shell chunk builder in [shell-chunks.md](shell-chunks.md) rebuilds a missing chunk from donor modules that share webpack module ids with the target app. That only works when the target app's runtime and eager scripts are present and the missing modules exist in other Foundry apps. For Gotham, the runtime is missing and the app modules exist nowhere, so there is nothing to rebuild from.
3. Gotham's own service contracts. Gotham's backend APIs for its graph, search, RevDB and ACLs differ from Foundry's Conjure services. Since we have no Gotham bundles, we cannot read those contracts the way AGENTS.md describes for Foundry.
4. Captured responses. `server/captured/` has none for Gotham hosts.

### Could it be obtained legitimately

Not through fossantir. AGENTS.md forbids fetching from pltcorp hosts, and the on-demand chunk fetch in `server/index.ts` only works against a Foundry tenant someone already owns. A Gotham client would need a contributor who holds a licensed Gotham deployment to capture shells and bundles under the same rules as the Foundry corpus. I found no such capture and no public mirror. Until someone has that, "Gotham's unmodified client" is out of reach, and we should not plan around it.

## Where Gotham code can be found

The hunt covered the corpus, public package registries, pltcorp's public GitHub org and the Internet Archive.

### Inside the corpus

- 197 webpack jsonp globals exist in the corpus. None belongs to a Gotham app. The Gotham-sounding ones are Foundry plugins, such as `hubblePluginsHubbleGraphPluginJsonpFunction` and `foundryVortexAppJsonpFunction`.
- The shared app registry names 17 Gotham apps: `gothamBrowserApp`, `gothamChatApp`, `gothamDossierApp`, `gothamFmvApp`, `gothamGaiaHomeApp`, `gothamGraphApp`, `gothamKairosApp`, `gothamMaverickApp`, `gothamNebulaApp`, `gothamObjectExplorerApp`, `gothamProject7App`, `gothamSandboxApp`, `gothamSheetsApp`, `gothamSlideDeckApp`, `gothamTargetWorkbenchApp`, `gothamWarRoomApp` and `gothamWorkbenchApp`. This list is the inventory of what to look for. Only their icons, names and descriptions are present.
- Real Gotham-lineage code that is present is Zodiac, Gaia's three.js globe renderer, which ships inside Foundry's map app and already renders in fossantir. The Gaia media types (`gaia-app/layers-list`, `gaia-app/unified-route-way...`) and Target Workbench deep links (`/#/?collection=<id>`) are present as well.

### Public sources, all legitimate

- `@osdk/gotham` on npm, version 0.60.0, with `@osdk/gotham.core`, `.gaia`, `.geojson`, `.maprendering` and `.targetworkbench`. It is generated from the Gotham API spec, so it gives exact request and response types for the public Gotham API.
- `palantir/gotham-platform-python` on GitHub, Apache-2.0, lists the v1 endpoints: `/gotham/v1/federatedSources`, `/gotham/v1/maps` (search, load, load layers, add objects, add artifacts, add enterprise map layers, export KMZ, render symbol) and `/gotham/v1/tracks/linkToObject`.
- `palantir/defense-sdk-examples` has `gotham-api-explorer-app`, which reads the full OpenAPI spec from `/api/gotham/openapi`. Implementing that endpoint from the npm types lets the example app run against fossantir unmodified. This is the first Gotham client we can serve today.
- pltcorp's frontend engineering blog describes Gaia, Zodiac, Follow Along and the Shared State and Commands frameworks. These are useful for behaviour, not code.

None of these contain the UI of the Gotham apps.

### Maven

A Marine Corps message from September 2025 (MARADMIN, marines.mil) says the Maven Smart System data platform consists of Foundry, Gaia, Target Workbench, Maverick and LogX. So Maven is a Foundry enrollment with the Athena apps switched on, served from the same `/workspace` shells, and not a separate client. Three of its four non-Foundry apps (`gaia`, `targetWorkbench`, `maverick`) are already in our app registry. LogX appears as `gotham-application-log-x` in the Gotham application list below. Maven runs on SIPRNet, so no capture from it is possible.

### Searches that found nothing

- GitHub code search for `gaiaHomeApp`, `gothamGraphApp`, `targetWorkbenchApp`, `"/gotham/ui/"` and `GaiaMapService` finds no public copy of Gotham client code. The only hit is this repository.
- Other Gotham app strings in the corpus are enum values and links, not code. Examples are `KAIROS_MATRIX="kairos-matrix"`, `GOTHAM_SHARED_GRAPH="gotham-graph"`, the `nebula` clip links and `"fmv-player":{applicationId:"gaiaHomeApp",landingRoute:"/#?tab=videos"}`. That last one shows that FMV and Sheets are tabs of the Gaia home app, not separate bundles.

### Titanium and the Gotham application list

Titanium is pltcorp's desktop client for Gotham. The corpus has its web side, though not the desktop client itself.

- `WireTitaniumWorkspaceConfigService` is the workspace config contract that Titanium loads from, and it appears in 3,084 bundles. Its endpoints are `/v1/config/server-version`, `/unauthed`, `/authed`, `/urls`, `/modules` (PUT), `/reloadable`, `/commands`, `/commands/ids` (PUT), `/resolvable-commands` and `/application-metadata/read`, `/validate` and `/write`. The base path is not in the strings.
- Foundry apps detect whether they run inside Titanium (`isTitanium`, `inTitanium`, 2,318 to 3,834 bundles each), relay `postMessage` actions to it (`handleTitaniumMessage`, `areTitaniumActionsAvailable`) and add a Titanium actions menu (`useTitaniumActionsMenu`, the `foundryWorkshopPluginTitaniumActions` bundle). Shared context syncs through `initializeTitaniumSharedContext`.
- Control Panel registers a `titanium` extension at `/titanium` with `platforms:["foundry","gotham"]`, gated by `requiresAthena` and `requiredServices:["gfisApi"]`. `gfisApi` is the GFIS service URL that Gotham-aware widgets read from the environment, 141 times. The developer tier's page environment has no `gfis*`, `titanium*` or `gaia*` entry.
- The full Gotham application id list is present as `gotham-application-*`. It has 35 entries: aip-assist, all, browser, chat, clips, cosmos, dossier, file-import, fmv, gaia, gaia-assist-off, gaia-assist-on, gaiahome, geo-viewer, geotable, geotable-gmti, graph, image-viewer, inbox, kairos, log-x, matrix, maverick, metrics, nexus, object-explorer, operations, overview, sandbox, sheets, stencil, target-workbench, titanium and workbench.
- The Gotham artifact type list includes board, channel, clip-image, clip-text, clip-video, collection, dossier, engagementarea, exploration, geo-view, graph, hptl, investigation, map, matrix, nexus, otgraph, plan, room, scene, searcharound, sheet, simulation, situation, sundance-pattern, targetsystem, thread, titanium-session and world.

No public Titanium installer exists. The UK G-Cloud 14 Gotham listing says the desktop application needs Windows with a provided JRE and JxBrowser, which points to a Java shell around the same web workspace. That would make Titanium a shell and not a source of Gotham app code: it loads its modules from the GFIS server. fossantir could implement `WireTitaniumWorkspaceConfigService` and the `/titanium` Control Panel extension from the corpus alone, but there is no Titanium client to point at it.

### Gotham Control Panel extensions that render

The app registry has 20 Control Panel extensions gated by `requiresAthena`, and most of them ship their code in the corpus. Their other gates are `requiredServices`, which are endpoint names in the page environment, and for some a space operation such as `dossier:administrator`. The captured shell already had `gfisApi`, `gaia`, `maverick` and `cerberus` endpoints. With the product set to Gotham or Maven, the shell sets `isAthenaEnabled` and adds a `dossier` endpoint. Checked on 2026-11-28, these render from the unmodified bundles with no console errors and no stubbed calls:

| extension | path | what it configures |
| --- | --- | --- |
| Titanium | `/titanium` | desktop client modules, applets, app allow and deny lists, banners, Chromium flags, support |
| Gaia | `/gaia`, `/gaia-org`, `/gaia-space` | map location, controls, homepage, symbols, target iconography, timeline, ontology defaults, object creation actions |
| Target Workbench | `/target-workbench` | boards, intelligence types, support request rejection reasons, MILSYM target card icons |
| Dossier | `/dossier` | export styles, object property columns, footers, snippet footnotes, sourcing formats |
| Cerberus (Gotham sheets) | `/cerberus` | template sheets, cell locking and copy and paste flags |
| Browser | `/browser-org` | document, style and theme settings, frequent classifications |
| BAS location object view | `/browser` | location object view and media config |
| Chat | `/chat` | channel settings, translation blocklists |
| AppBar | `/gotham-app-bar-org` | Gotham app bar entries |
| Tagging | `/tagging-org` | persistence, text alignment, read-only, entity search locator |
| Polis | `/polis` | external gazetteers |
| 3D Landing | `/three-d-landing` | data sources for a globe landing app |
| PACE and PGL | `/pace-and-pgl` | launcher startup image and per-OS configuration |

Paths are under `/workspace/control-panel/`, which redirects to the right scope.

Maverick and Video load their header and then wait on chunks `59f40fe1…` and `c0e2353d…`. Neither is in the corpus. Maverick's entry module 45974 is not defined in any bundle, so the shell chunk builder has nothing to rebuild it from. The opt-in chunk fetch returns 503 for `59f40fe1…`, which is also on `docs/reference/unfetchable-chunks.json`. The tenant withholds chunks for apps it is not entitled to, so the 5,579 unfetchable hashes are the likely location of the missing Gotham code. Chat bridge admin, software management and hardware management still redirect to Control Panel home, so they have gates we do not meet.

None of these is a Gotham app. They configure apps whose code is not in the corpus. The 3D Landing app, for example, appears only as its config id `appconfig-three-d-landing`.

### pltcorp's public releases

Checked on 2026-11-28, none of them ship Gotham UI code.

- npm: the only Gotham packages are the generated API types, `@osdk/gotham` and its five namespace packages. Searches for `gotham`, `gaia`, `zodiac` and `targetworkbench` find nothing else from pltcorp.
- GitHub: none of the 268 public repositories in the `palantir` org holds Gotham, Gaia or Zodiac UI code. The closest ones are `workshop-iframe-custom-widget`, `osdk-ts`, `defense-sdk-examples` and `gotham-platform-python`.
- Docker Hub: the 21 `palantirtechnologies` images are build and infrastructure tools such as bulldozer, policy-bot, spark and cassandra.
- App Store: no pltcorp Gotham or Foundry app. Mobile access goes through the browser, or through apps distributed privately by device management.
- Titanium, pltcorp's Gotham desktop client, has no public download.
- The UK G-Cloud 15 service definition PDF on digitalmarketplace.service.gov.uk describes Gotham's workspace apps with screenshots. It is useful as a visual reference and contains no code.

### Gotham's UI bundles

- The Internet Archive CDX search finds no captures under `/gotham/ui`. CDX cannot wildcard hosts, and searching customer deployments host by host would mean probing defense and government sites, which we will not do.
- The only legitimate route is the one the Foundry corpus took: a tenant owner with Gotham or Athena entitlements captures `/workspace/gaia`, `/workspace/dossier`, `/workspace/targetWorkbench` and the `/gotham/ui` shells through the opt-in chunk fetch described in [self-hosting](../self-hosting/README.md). A tenant without those entitlements returns the registry entries only, which is what we have now. pltcorp's own `gotham-api-explorer-app` README tells developer tier users to call `/api/gotham/openapi` and to grant the `map-*`, `target-*` and `geotime-*` scopes, so the developer tier serves at least the Gotham APIs. A pltcorp community answer says the developer tier includes every generally available app listed under Application Access in Control Panel. The owner ran that check on 2026-11-28 against the developer tier tenant behind the capture setup, with a valid token (`/multipass/api/me` returned 200). `/workspace/gaia/`, `/workspace/targetWorkbench/`, `/workspace/dossier/`, `/workspace/maverick/`, `/workspace/cerberus/` and `/workspace/gaiaHomeApp/` all return the workspace 404 page, and `/gotham/ui` and `/api/gotham/openapi` return 404. The page environment data has `"isAthenaEnabled":true`, but its `applicationRoutes` lists the same 78 Foundry apps we already serve and none of the Gotham ones. The flag is on and the apps are not deployed, so the developer tier is a dead end as it stands. The same community answer says beta applications can be requested by raising an Issue in the instance. Asking pltcorp support to enable Gaia or Target Workbench on the developer tier is the last open route, and only the tenant owner can make that request.

### Where the Gotham apps are actually served

The Foundry client never loads Gotham app code. It reads `gothamBase`, falling back to `gfisBase`, from the page environment and only links out. Stencil admin opens `${gothamBase}/app/admin/#/stencil-config-admin` in a new tab, and the Titanium launcher builds a `launchPnp` payload with `pnpId: "ri.pgl..application.titanium"` against the same base. The Control Panel server field says the URL "should be the GFIS friendly path (e.g. `<HOST>/gotham/ui`)". So Gotham's UI is a separate GFIS deployment with its own static host, not content-addressed chunks on the Foundry workspace origin.

That changes two earlier conclusions. First, a Foundry tenant with Athena enabled will not serve Gotham chunks even when entitled, because the opt-in chunk fetch only reaches the workspace chunk store. Second, the 5,578 hashes in `docs/reference/unfetchable-chunks.json` are mostly chunks of Foundry apps (the largest referrers are the ai-fde, object-view, notepad and workflow-lineage runtimes), so they are not the likely home of Gotham code. The only place to capture the real Gotham client is a licensed GFIS server's `/gotham/ui`.

### Orphan chunk check

I listed every file in the loose corpus whose sha256 appears in no runtime map, shell, or captured body: 783 files, of which 256 are js and the rest are fonts, svgs and css. All 256 js files are Foundry plugin and widget entries (Workshop plugins, Hubble report sections, Vertex plugins, FDE). None is a Gotham app entry. The Gotham strings in them are cross-app drag-and-drop mime types such as `application/x-vnd.palantir.gotham-graph.layers+json`, `gotham-artifact` object types, and a `__GOTHAM_FE_BUNDLE_VERSION__` meta tag that 297 files read. So the corpus holds Gotham's integration contracts with Foundry and no Gotham app code, and no hidden Gotham chunks sit in it unreferenced.

## Mapping Gotham capabilities onto fossantir

| Gotham capability | fossantir today | gap |
| --- | --- | --- |
| object model with typed properties and links | ontology v2 objects, links, object sets | Gotham URIs and type mapping |
| per-object and per-property ACLs | markings, row and column policies ([security-model.md](security-model.md)) | Gotham ACL semantics are unknown, keep ours |
| graph link analysis | Vertex, `/graph/v2`, search-around | none for Foundry's client |
| collaboration map | map app, Gaia globe, map layers, geotime | `GaiaMapService` and `/public/*` map routes |
| dossiers | object views, Notepad | `DossierInternalConfigurationService` and the dossier app shell |
| search and explorer | object explorer, Highbury and semantic search | none |
| activity feed and app bar | implemented | none |
| ingest from Gotham | artifact import config | RevDB import and PXML parsing |

## New backend services needed

These are the only ones that Foundry's own client calls, so they are the only ones we can verify against the spec.

- `ontology-gotham-typemapping`: the three typemapping endpoints, backed by a `gotham_mapping` column on object and property types in our ontology store. Mapping state should drive the nine validator errors that Ontology Manager already knows.
- `gaia-map`: `GaiaMapService` plus the `/public/*` map routes, stored next to the existing map-layer tables. The `/gotham/v1/maps` public API can reuse the same handlers.
- `revdb-import`: the import lifecycle routes over our build engine. A PXML parser is out of reach without a sample file, so the first version would accept a documented JSON stand-in we define.
- `gotham-artifact` and `gotham-ontology-migration`: thin persistence for the artifact converters and migration property types that Ontology Manager shows.
- `dossier-internal-config`: one config document per organization.

## Phased plan

### Phase 1: finish the integration surfaces Foundry already ships, 3 to 5 days

Implement the typemapping endpoints, so Ontology Manager's "Gotham integration" panel on an object type loads real data and the mapping validators fire. Add `GothamArtifactService`, `GothamOntologyMigrationService` and `DossierInternalConfigurationService` as persisted handlers. Each gets a note under `docs/services/`.

**First milestone:** the Gotham integration panel in Ontology Manager renders a real list of Gotham object types and their install status from our handler, with no `[stub]` lines in the server log. This is the first "Gotham screen" we can render, and it is a Foundry screen about Gotham.

### Phase 1b: public Gotham API, 1 week

Implement `/api/gotham/openapi` and the `/gotham/v1` maps, tracks and federated sources endpoints from the `@osdk/gotham` types, and run `gotham-api-explorer-app` against fossantir as the acceptance test.

### Phase 2: Gaia map service, 1 to 2 weeks

Implement `GaiaMapService` and the `/public/*` map routes on top of the map layer store, plus `/gotham/v1/maps`. The map app already renders the Gaia globe, so the test is creating a map, adding objects and annotations, and linking two maps from the existing map screen. pltcorp's public docs say objects can be created from shapes drawn on this map, which our object writeback can already do.

### Phase 3: RevDB import, 1 to 2 weeks

Implement the `/revdb-import` lifecycle with our build engine, using a JSON object export we define as the input format. This gives the Gotham import wizard in Foundry a working end to end path, minus real PXML.

### Phase 4: Gotham-style workflows on Foundry's client, ongoing

Build the investigation flow, search to object to graph to map to dossier, from apps we already serve: Object Explorer, Vertex, Map and object views. This overlaps with [beyond-foundry.md](beyond-foundry.md) and gets most of what a Gotham analyst does without Gotham's client.

### Phase 5: real Gotham client, blocked

Only possible if someone with a licensed Gotham deployment contributes a capture of the `/gotham/ui` shells and bundles. If that happens, the effort is the same as the Foundry work so far, one service at a time, and would be months, not weeks. The shell chunk tooling and Conjure-from-bundle approach would carry over.

## Blockers

- No Gotham shells, runtime or entry bundles exist in the corpus, and fetching them from pltcorp is not allowed.
- The Athena-gated apps (gaia, dossier, cerberus, maverick and the others) have registry entries only. Their code is absent, so they cannot render even inside Foundry's shell.
- No sample PXML or RevDB export to test an importer against.
- Gotham's ACL and classification model is only described in public material, not in client code we hold.

## Verdict

Serving Gotham's own unmodified client is not possible with what we have, because none of its code is in the corpus. Foundry's client does ship roughly six Gotham integration services and a Gaia map service. About two to four weeks of work would make those real, starting with Ontology Manager's Gotham type mapping panel as a first milestone that renders in days. For actual Gotham-style analysis, Vertex, the map app and Object Explorer already cover graph, map and explorer, so the practical path is to build on those.

### Public demos, recordings and mockups

None of these contains Gotham client code.

- palantir.com pages for Gotham and MetaConstellation are marketing pages with embedded video. MetaConstellation has a "Request a Demo" form and no hosted demo.
- Palantir's own recordings: the Gotham 21 launch notional demo on YouTube, Live Demo Day (January 2021, video on Vimeo and a transcript PDF on the investor site), the AIP for Defense demo, AIPCon and DevCon livestreams (AIPCon 9 includes a Maven and Ship OS demo), and the Deploying AI into Orbit MetaConstellation video. They are useful as visual references for Gaia, dossier, course of action and Force Explorer screens, and they are all video.
- `palantir/defense-sdk-examples` `gotham-api-explorer-app` is real pltcorp code, but it is an OpenAPI form generator for the public Gotham API, not a Gotham app.
- The AIP developer tier is the only free public environment, and it was checked: no Gotham apps are deployed.
- `deep-culture.github.io/demo-palantir` is a third-party teaching mock-up of Gotham and Foundry by an academic. It is not pltcorp code.

I fetched palantir.com directly on 2026-11-28 with the owner's go-ahead. The site is a Next.js marketing site. `/platforms/gotham/`, `/platforms/gotham/europa/` and `/offerings/health/demos/` embed no app, canvas or demo iframe. The Gotham hero is an mp4 on the Contentful CDN. The sitemap lists no demo, sandbox or playground host, only "request a demo" forms.

### Wider sweep of pltcorp public surfaces

Checked on 2026-11-28: all 628 URLs in the palantir.com sitemap by section (newsroom, offerings, platforms, impact, partnerships, solutions, explore, pcl, case studies, shareholder letters), the 5,000 listed docs pages, `/docs/gotham/`, `/docs/gotham/gaia/`, `learn.palantir.com`, `community.palantir.com`, Maven Central for `gotham`, `gaia`, `titanium` and `zodiac` artifacts, the `palantirtechnologies` and `palantir` Docker Hub accounts, and the `palantir` GitHub org.

- The public Gotham docs are the v1 API and platform security only. `/docs/gotham/gaia/` is a 404. The only Gaia and Gotham pages in the sitemap are Foundry integration pages.
- Maven Central has no Gotham, Gaia, Titanium or Zodiac artifact from pltcorp. The matches are unrelated projects.
- Docker Hub holds build tooling images (Cassandra, Spark, Conjure verification), no Gotham images.
- `learn.palantir.com` returns 403 to unauthenticated requests, and `community.palantir.com` is forum text.

### Certificate transparency, archives and registries

Passive lookups on 2026-11-28, no customer host touched.

- Certificate transparency lists about 650 names under `palantir.com`. The pltcorp-owned ones are the marketing site, docs, blog, community, store, investors, VPN and mail endpoints, `foundry-*.status.palantir.com` status pages, and Foundry training sandboxes (`sandbox.training.palantir.com`, `api.sandbox.training.palantir.com`, `alerting-demo.sandbox.training.palantir.com`). The training sandboxes return 403 without a login. `learn`, `training` and `certification` also return 403. No name mentions Gotham, Gaia, Maven, Titanium or GFIS.
- `palantir.com/titanium` is a marketing page for the Titanium desktop client with no download link.
- The archive.org item "The Palantir Papers" holds 5.2 GB of public PDFs: G-Cloud service definitions, whitepapers, filings and third-party reports. The Gotham ones are `Gotham_AI-Enabled_Operations_White_Paper.pdf`, the G-Cloud Gotham service definition and a data protection paper. It contains no code or installers.
- GitHub code search for `ri.pgl..application.titanium`, `gfisBase gothamBase`, `x-vnd.palantir.gotham-graph` and `GaiaMapService` finds only this repository.
- npm and Maven Central have no pltcorp Gotham, Gaia, Titanium or Zodiac package, and the Docker Hub `palantirtechnologies` account holds only build tooling.

### Live probe of the developer tier gateway

On 2026-11-28 the owner's capture setup ran read-only GETs with the capture token against the developer tier tenant. Bearer auth works for API paths (`/multipass/api/me` returns 200) but HTML pages redirect to the login, so the page environment data is not reachable this way.

Every Gotham path returned 404: `/gfis/`, `/gfis/api/`, `/gfis/api/v1/config/server-version`, `/gotham/`, `/gotham/ui/`, `/gotham/ui/index.html`, `/gaia/api/`, `/maverick/api/`, `/cerberus/api/`, `/dossier/api/`, `/target-workbench/api/`, `/api/gotham/openapi`, `/api/gotham/v1/maps`, `/gotham/api/gotham/v1/maps/search`, `/titanium-config/api/v1/config/server-version`, `/workspace-titanium/api/v1/config/server-version` and `/apollo/api/`. The service-style ones answer with a JSON `Route:RouteNotMatched` error from the gateway, while an unknown name like `/zzqx/api/` gets the generic HTML 404 and a deployed service like `/compass/api/` gets an empty 404 from the backend. So the gateway knows these prefixes and has no route behind them: the Gotham services are not deployed on this tenant, which matches the empty `applicationRoutes`. The Gotham client cannot come from this tenant until pltcorp enables GFIS and the Gotham services on it.

Confirmation with real contract paths: `/gaia/api/public/getMapReadFilter/<rid>`, `/gaia/api/public/maps`, `/gfis/api/v1/config/unauthed`, `/gfis/api/v1/config/authed`, `/maverick/api/v1/config`, `/cerberus/api/health` and `/dossier/api/health` all return the same generic HTML 404 as the nonexistent `/nonexist/api/x`. A deployed service answers from its backend instead, for example `/foundry-catalog/api/catalog/datasets/<rid>` returns a 400 `INVALID_ARGUMENT` JSON error. The earlier `Route:RouteNotMatched` bodies came only from the bare `/…/api/` paths and do not mean the service exists. The Gotham services are not deployed on the developer tier.

### npm tarball contents and web-wide archive search

Checked on 2026-11-28, still no touch of any customer deployment.

- Downloaded the actual `.tgz` tarballs (not just registry metadata) for `@osdk/gotham` and its five namespace packages at 0.60.0. Every file is generated TypeScript/JS client bindings (`build/esm`, `build/browser`, `.d.ts`), confirmed by content, not just by file list. No HTML, no UI strings, no `gothamBase`/`gfisBase`/`/gotham/ui` anywhere in any of them.
- The Wayback Machine's URL index for `https://*.palantir.com/gotham/ui*` lists zero captures. A web-wide search for `/gotham/ui`, `/workspace/gaia` and `/workspace/targetWorkbench` turns up no indexed or archived page at any host, customer or otherwise, that ever served those paths. The web has apparently never crawled a live Gotham workspace.

This closes out passive, non-intrusive research: the real Gotham client has left no public footprint anywhere that search engines, package registries, or web archives have ever reached.

### FOIA releases: real usage, still no code

Checked on 2026-11-28. FOIA litigation (EPIC v. ICE) and public-records requests (Motherboard/Vice, 2019; Australian Department of Defence, 2021) released real Gotham training material to the public. These are legitimate public documents, not a breach I caused.

- `documentcloud.org/documents/6190005-PALANTIR-Guide` is a 2016 Palantir-authored training guide for a California fusion center. It walks through Easy Search, the Graph application, Histogram record resolution and SearchAround, confirming real workflow names beyond what the marketing site shows.
- The Australian Defence FOI release `158_2021-Documents.pdf` is a Palantir-run onboarding deck ("JCIT TF Online Session") covering Workspace Applications, Investigations and Tagging, with most technical content redacted under FOI exemptions.
- The EPIC v. ICE FOIA production includes a FALCON PGWeb guide (FALCON is ICE's branded deployment of Gotham) with step-by-step screenshots, redacted, of search, export and SSO configuration.

These are real field manuals for real deployments, and they corroborate workflow names already known from the corpus (Graph, Object Explorer, Tagging) and from Foundry integration docs. None contains a code excerpt, a URL for a Gotham host, a bundle, or an installer. They are evidence of what the UI does, not how it is built. I'm treating this line of search as exhausted: FOIA releases are training material for compliance and oversight purposes, not software artifacts, and the releasing agencies redact anything that would function as one.
