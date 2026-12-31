# custom-widgets

the Custom Widgets app (`/workspace/custom-widgets/`, client entity `custom-widgets-app`) is served from `server/shells/custom-widgets.html`.

## what was checked

- `server/shells/custom-widgets.html` declares `<base href="/workspace/custom-widgets/">`, so React Router sets `basename="/workspace/custom-widgets/"`. visiting `/workspace/custom-widgets` without a trailing slash previously failed to match that `basename` and left the page completely blank with no failed requests or console errors. `server/index.ts` now redirects `/workspace/custom-widgets` to `/workspace/custom-widgets/` with HTTP 302.
- a 2026-11-24 headless Chromium check against `http://127.0.0.1:6261` logged in through `POST /login/password`, followed the redirect to `/workspace/custom-widgets/`, and confirmed that the document body stays blank while the browser requests three missing lazy chunks for the route: `0ef92d462e84a50ce0a350dd3b43e77d9fb983c4c6c5a6fcaf532ecf5efffffe.js` (webpack chunk 49491), `7bf6c53ad7e6085a932e6fa3c7903bfb93f6c3238677426f3655ea521172ffc7.js` (chunk 47863), and `36de595b96b7aac3ffa4093dc59d32ffd1d0708e83266244a3fa2c8e461ee5f2.js` (chunk 63689).
- all three files return 404 from the local asset server because they are absent from the corpus and listed in `docs/reference/unfetchable-chunks.json` from their upstream 503 checks. no `[stub]` server log lines fire for the route, so there is no backend handler gap to fill in this app scope.
- the original build's layout and splash import app-only modules `WorkspacePageWrapper` (23501) and `WidgetsSplashPage` (298363). the earlier build contains the same screens under different module ids.

## the fix: a complete earlier build

the corpus holds a second, earlier custom-widgets build whose `/` and splash chunks are all present. its runtime is `f4d84323…` and its main bundle is `9d7e5790…`; the layout is module 330507 and the splash page is 211546. its module numbering differs from the captured build, so its chunks cannot be mixed into the captured one, but the whole build runs on its own.

`server/shells/custom-widgets.html` now loads that build: the runtime and main bundle are swapped, and the eight DLL scripts are swapped to the variants whose inner module ids the earlier main bundle references (found by checking every `n(<proxy>)(<innerId>)` call against each DLL variant's module table). the DLLs are:

| DLL | captured build | earlier build |
| --- | --- | --- |
| `foundryReactDll` | `8dc5c63c…` | `84c7bc74…` |
| `foundryBlueprintIconsDll` | `aef7d9e5…` | `1a35a843…` |
| `foundryBlueprintCoreDll` | `86ba2ac0…` | `1e7cdbe0…` |
| `foundrySecurityContextDll` | `56d0c8f2…` | `73e9a728…` |
| `foundryGraphqlDll` | `36a53dfa…` | `6ef1cea2…` |
| `foundryIntlMessageformatDll` | `7a4b6ea3…` | `074b50a4…` |
| `foundryPolyfillsDll` | `2ff7cc70…` | `c9553e5c…` |
| `foundryRequestTracingOverrideDll` | `3f0f0ef0…` | `2cf5674e…` |

## backend

- the splash page sends `SplashTableQuery` (persisted hash `f21b3125…`) with `resourceTypes: ["WIDGET_SET"]`, which reads `recents`, `favorites` and `searchResourcesV2` from `server/services/graphql-gateway.ts`.
- widget sets are now compass resources of type `widget-set`. `POST /widget-registry/api/widget-sets` in `server/services/widget-registry-sets.ts` registers one under `parentRid` or `parentFolderRid` (falling back to the demo project) and records it as viewed, so it shows in Recents. `PUT /widget-registry/api/widget-sets/{rid}` keeps the resource name in sync.
- the gateway maps `widget-set` to GraphQL type `WIDGET_SET`, typename `WidgetSet`, label "Widget set" and open URL `/workspace/custom-widgets/widget-set/<rid>`.
- `server/test/widget-registry-sets.test.ts` creates a set and checks that the splash query lists it with that open URL.

## status (2026-11-27)

the r11 sweep of `/workspace/custom-widgets` on a fresh local database shows the real splash page with zero chunk 404s, zero page or console errors, zero stub calls and no failed responses. no replacement chunks are needed for this route on the earlier build.

on a disposable instance, run `node scripts/shells/verify-custom-widgets.cjs <base> <user> <password>` to create one widget set through the registry and verify that `SplashTableQuery` succeeds and Recents shows that exact set under `/Home/Demo Project`. the check also verifies that the row links to the RID returned by the registry.

## gaps

- "New widget set" sends the `CreateWidgetSet` GraphQL mutation, which the gateway does not implement and whose text is not in `server/data/persisted-query-hashes.json`.
- the widget set page, the playground and the SDK pages were not swept and may need chunks or handlers.
- favorites for widget sets were not checked.

