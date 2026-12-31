# Target Workbench

## Boot blocker

Target Workbench does not boot in this checkout. headless Playwright on port 5420 reproduces the failure at both `/workspace/targetWorkbench` and `/workspace/target-workbench`. the server returns the Compass shell, whose client displays "404: Page not found". neither route reaches a Target Workbench screen or its backend calls.

`server/index.ts` selects `server/shells/<third-path-component>.html` and falls back to `compass.html` when that file does not exist. neither candidate has a shell. none of the captured shells' `x-workspace-application-entry-manifests` or `x-workspace-page-environment-data` values contains `targetWorkbench`, `target-workbench`, or `gaia-map`.

## Bundle evidence

- `c9241d1952c474fc0df57d6a28be77c9a40ee59ec4cdd7a2a68521ad80239838.js` has the app registry entry `targetWorkbench`, message `01b31e0c45eb.targetWorkbench`, description "A modern solution for collaborative target management.", and icon `gotham-target-workbench-app`. this is shared registry metadata, not the application entry.
- `b96dde80b10c2b22ce928149079c464287d91e5329f979ac5268e930e17c890c.js` constructs links with `getAppRoute("targetWorkbench")`, followed by `/#/?collection=<id>` or `/#/?situations[]=<id>`. guidance links use `/#/guidance/<id>`. the workspace route prefix comes from configuration, so these strings do not establish its literal path.
- module `67740` in `ca1f754e37c5953c99d05f0b067e2728c25a76397ff4faef8aadedc70d435bc3.js` exports `CQ` as the `getAppRoute` bridge. the nearby `target-workbench` value belongs to the release-notes application mapping, not the route configuration.
- `5e97943e2de43fe3b4e16f44f7cdefefef32775e8184d66591eab6b1635c5ccc.js` implements the control-panel Target Workbench extension. its `/target-workbench` path belongs to that extension, and its required service is `cosmos`.
- the registry bundle also contains `application/x-vnd.palantir.rid.gaia.gaia-map`, a drag-and-drop media type for Gaia map identifiers. that string is not an entry manifest.

an inventory of JSONP names in the first 250 characters of every local JavaScript file found Foundry app and plugin runtimes, including `foundryVortexAppJsonpFunction`, but no Target Workbench or Gaia runtime name. this check does not prove that every executable module is absent. no usable Target Workbench entry manifest was found.

`map.html` loads the Vortex Map application. changing its application name without the Target Workbench scripts would still execute Vortex. no speculative shell or backend contract was committed.

## Reproduction

start the server with `env -u FOSSANTIR_FETCH_HOST PORT=5420 bun run server/index.ts`, then run `node scripts/target-workbench/reproduce.cjs` with Playwright installed or its package directory available through `NODE_PATH`. the script uses `chromium.launch()`, blocks browser requests outside localhost port 5420, reports both fallback routes, and closes the browser.

fetching must stay disabled under the no-Foundry-fetch constraint. `fetchMissing` in `server/index.ts` runs an authenticated curl against Foundry through the configured SSH host and writes the result into `bundles/frontend`. the configured SSH host is not a local archive source in this implementation.

## Remaining work

obtain the Target Workbench shell or entry manifest and its referenced assets from an authorized offline capture. then trace the actual screen requests before implementing service handlers. the civilian demo remains unimplemented: "Coastal Inspection 2026", about 25 fictional coastal infrastructure sites, priorities, inspection queues, statuses, and one to three inspection geopoints per site. no endpoint response shapes have been verified for those screens.

## Grouped Activity events

Cards keep the flat `log: {at, text, by}[]` list and gain an optional, additive `events` list (`web/gotham/workbench-activity.ts`). Each event is `{id, version: 1, at, by, action, changes}`. `action` is `move`, `priority`, `assignment` or `requirement`. Each change is `{field, from?, to, fromLabel?, toLabel?, key?, label?, automatic?}` for the fields `stage`, `priority`, `assignee` and `requirement`. One user action writes one event. A checklist completion that moves the card automatically writes a requirement change and a stage change in the same event. Every change is also written to the flat log as a legacy entry, with an `event` back-reference. Older readers and tests that only use `log` therefore see the same text, and flows that do not create events, such as archive, restore and create, only write to `log`.

The boards store (`server/lib/gotham-store.ts`) runs `cleanEvents` for every card on POST and PUT. Events the store already holds are kept byte-for-byte; a client cannot rewrite them or drop them. New events are validated field by field: stage needs a non-empty string, priority an integer from 1 to 9, assignee a string or null, and requirement a boolean plus a key. Each change can have at most 8 entries and each write can add at most 100 events. `by` is always the session user. A timestamp more than 5 minutes in the future is replaced with the server time. The legacy `log.by` stamping is unchanged. Demo purge only treats a board as seeded if none of its cards has events.

The Activity tab (`web/gotham/workbench-activity-log.tsx`) merges legacy entries and events by time. Log entries that mirror an event are hidden behind that event. An event renders an actor/time header on the canvas and an inset `#383e47` body. A single change renders inline (`was <old value>`); several changes render as a subordinate field/from→to list. Legacy-only cards render exactly as before.

## Reopen after save

`useWorkbenchSave` keeps the last committed PUT response per board. `openBoard` takes its data from `boardSave.source(item)`: a pending draft first, then the committed response when the fetched item's `updatedAt` is older than it, otherwise the fetched item. A GET that was snapshotted before a PUT committed and resolves after it therefore cannot discard the saved edit, and a later remote update with a newer `updatedAt` still wins. `persist` resolves `true` when the write succeeded or was superseded and `false` when it failed.
