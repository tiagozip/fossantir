# m (mobile app)

shell `server/shells/m.html`, route `/workspace/m`, entity `foundry-frontend-workshop-app-building-batch` 6.558.12. the short route is the Foundry mobile app: its entry bundle (`cca546d0...js`) registers `foundryMobileAppJsonpFunction` and renders a mobile wrapper around a Workshop module. there is no separate backend service; the module page loads modules through `/carbon-server/api`, which `server/services/workshop.ts` and `carbon.ts` already answer, see [workshop.md](workshop.md).

## routes
- `/app/:moduleRid` lazy `ModulePage` (module 622995, loaded through chunks 88871, 61037, 4263 and 21705).
- `*` lazy `HomePage` (module 364769, loaded through JS and CSS chunk 40137).
- the entry itself only reads the `foundry-branch-rid` query param into sessionStorage key `@foundry/foundry-branch-rid` and mounts the router. it makes no backend calls.

## what was checked
headless Playwright, logged in, on a fresh database: `/workspace/m/`, `/workspace/m/app/ri.workshop.main.module.object-set-view-default` and the rid of a module created through `POST /carbon-server/api/modules/v2`. the server log showed no `[stub]` lines from the app. the module endpoints the page will call (`versions-published-or-latest`, `versions-latest`, `metadata`) answer 200 with the shape described in the workshop note.

## home page replacement chunk
the shipped `40137` JS (`5ddf0f51…`) and CSS (`dd97e345…`) contain the real `HomePage` module 364769: the entry binds that module, and `HomePage` lazy-loads `382451` (`ResourcesList`) through chunks 88871, 57870, 58590, 49517, 45126, 4263 and 73421. only 45126 CSS (`23c89101…`) and 73421 JS (`b425f44d…`) are missing. the prior alias for 40137 was ignored because the files exist; the browser then failed on 45126 and 73421. we now leave 40137 untouched and alias the two missing hashes through `server/lib/m-chunks.ts` to `patches/m/45126.css` and `patches/m/73421.js`.

the replacement 73421 registers module 382451 under `foundryMobileAppJsonpFunction` and exports `ResourcesList`, matching the original loader's `bind(...,382451).then(e => e.ResourcesList)`. it uses React (222255) and Blueprint (102227) already present in the app, and classes from the captured 73421 CSS (`2530c7ba…`), plus minimal styles from 45126. the real `HomePage` renders the title and search input, and passes the input to `ResourcesList`, which fetches all pages of `POST /compass/api/search` with filter `{"and":[{"type":"workshop.main.module"},{"trashStatus":"NOT_TRASHED"}]}`. search results are local Compass resources registered by `POST /carbon-server/api/modules/v2`. filtering is case-insensitive; each row links to `app/<moduleRid>`. there is an empty state and a load-error state. `server/test/m-home.test.ts` covers stateful search and chunk registration.

on a fresh database the 2026-11-27 headless sweep of `/workspace/m` rendered "Foundry mobile No applications yet" with zero console errors, chunk 404s, stubs and failed responses. after creating two modules through the real Workshop handler, the sweep rendered "Foundry mobile Maintenance checklist Field inspections", again with all four failure counts zero and title "Apps • Foundry". `scripts/apps/m-check.cjs` additionally checked that both names and their rid-backed links match the actual Compass search response, the case-insensitive/no-match/reset filter, and no horizontal overflow on a 390×844 viewport. sweep `/workspace/m`.

## still blocked: module page
module route `/workspace/m/app/<rid>` still fails on two js chunks that are not in the corpus:
- chunk 61037 js `c1ed47b135c92454c290b0b10e73c44ce6948e65f5d2b32fd8622e938f5a3535.js`, surfaced as `ChunkLoadError: Loading chunk 61037 failed`.
- chunk 21705 js `4c8038f37d3b9a6efc6b4fbb1bf30d5b6f39a776c2cbf47c78d466205728968f.js`.

chunks 88871 (`c766de58…`) and 4263 (`49219d6c…`) are now present. a replacement for module 622995 (`ModulePage`) would have to embed a Workshop module renderer; that is outside the home screen work.

## not done
module saves (`updateModuleV3`) still fall through to the `{}` stub, see the workshop note.
