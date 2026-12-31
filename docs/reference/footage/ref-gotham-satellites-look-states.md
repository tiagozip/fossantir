# Satellites non-default states

## Scope and disposition

Scope: `web/gotham/satellites.tsx` and `satellites.worker.ts`, civilian earth observation and imaging windows. This pass owns catalog loading, error/retry, empty/filter-empty and state announcements. Planner flow, component detail, dialog geometry and outer frame are owned separately. No worker changes were needed.

The operator's decision in board post 15875 applies: states without a public same-state capture use adjacent Blueprint conventions and count as done, explicitly evidence-limited. This is not a claim of literal 1:1 visual parity.

There was no previous Satellites footage document or `research/gotham/` directory in this worktree. Read `docs/apps/gotham.md` and the adjacent Gaia/tracks state notes. Team coordination is on `gotham-satellites`, with sibling frame/detail/flows notes named `ref-gotham-satellites-<aspect>.md`.

## Public source review

Four videos were downloaded, never above 1080p. No account, instance or stack was opened.

| Public URL | Inspected positions | Evidence and limits |
| --- | --- | --- |
| https://www.youtube.com/watch?v=r8LtdKFcAvg | 00:34, 00:36, 00:38, 01:02, 01:06, 01:12, 01:20, 01:26, 01:32, 01:43, 01:55; whole-video contact sheet | MetaConstellation overview. Request creation and imagery/collection views, not the dark Sensor Capabilities catalog. Does not establish a catalog error, facet keyboard focus, parameter dialog or layer popover. |
| https://www.youtube.com/watch?v=eMQPhlEtim4 | 03:30, 03:40, 03:50, 05:40, 06:00, 06:30, 07:00, 07:30, 08:00; whole-video contact sheet | Commentary and reused promotional UI. No additional catalog same-state target. |
| https://www.youtube.com/watch?v=j2NJscdjtL0 | 04:45, 04:55, 05:05, 05:15; whole-video contact sheet | Space product commentary, not a front-on catalog state capture. |
| https://www.youtube.com/watch?v=sxqGbFAFu-E | 10-second whole-video contact sheet | Satellite manufacturing, not the satellite catalog. Excluded as a state target. |

Public pages and native imagery also inspected:

- https://www.palantir.com/solutions/space/metaconstellation/ and https://www.palantir.com/offerings/metaconstellation/.
- https://www.palantir.com/impact/sonnedix/ contains the civilian MetaConstellation Image Viewer screenshot `Screen_Demo__1_-02.png`, showing imagery analysis, not catalog filtering or a simulation dialog.
- Native 3358×1698 `Screen_Shot_2021-10-14_at_5.04.55_PM.png` from the public MetaConstellation page is an imagery/request surface, not Sensor Capabilities.
- Public Edge AI `Screenshot_2023-05-30_at_9.54.03_AM.png` and the two Edge AI figures at https://carahsoft.com/article/palantir-updates-from-edge-ai-in-space-blog-2023 do not expose the catalog's non-default states.

Initial queries included satellite demo, MetaConstellation, Sensor Capabilities and earth observation. Renewed queries after the evidence-limited decision included satellite orbit simulation developer deskside, Sensor Capabilities AIPCon, and satellite imaging DevCon product walkthrough. Results were unrelated open-source globe demos, previously reviewed overview material, manufacturing, or scenarios outside this civilian task. No fifth video was downloaded. The final renewed exact-label queries combined MetaConstellation with simulation parameters, satellite catalog with sensor capabilities, and imaging windows with satellite software demo. They returned the same overview, unrelated software clones or unsuitable scenarios, not a new catalog state. A round 22 recheck for satellite sensor capabilities product walkthrough, MetaConstellation imaging windows AIPCon and satellite catalog developer deskside again returned the reviewed overview or unrelated apps. An exact image search returned third-party orbit simulators, not this product. A renewed search for catalog load errors, Sensor Capabilities and Simulation parameters surfaced only the previously reviewed overview. Re-extracting that overview at 01:15 and 01:23 confirmed that its loading copy and selected collection card belong to the New Request workflow, not the Sensor Capabilities catalog. No new video source was downloaded.

## Surface checklist

Each row is done as an evidence-limited Blueprint adaptation, not a measured source match. N/A means no comparable public state, never zero mismatch.

| Surface/state | Before pixelmatch | After pixelmatch | Verification |
| --- | --- | --- | --- |
| Catalog pending/spinner | N/A | N/A | One inline Blueprint spinner and live status, no simultaneous failure or Retry |
| Catalog failed/retry | N/A | N/A | Readable alert outside compact count row; Retry starts a new request and removes duplicate retry action while pending |
| Catalog empty | N/A | N/A | Explicit no-satellites status; omit meaningless facets/year slider; settings remains available |
| Filter-empty | N/A | N/A | Explicit status and working Clear filters; fixture combines sensor and launch range |
| Selected/dimmed facet | N/A | N/A | Existing dark active/dimmed palette retained; `aria-pressed` now reflects selection |
| Hovered/focused facet and inline search | N/A | N/A | Blueprint button/input interaction retained; search trigger now announces expansion |
| Rail selected/closed panels | N/A | N/A | Existing active palette retained; `aria-pressed` reflects active panel |
| Simulation parameters dialog | N/A | N/A | Existing Blueprint dialog/form/switch/footer retained; settings trigger announces expansion, fields have accessible names, and save pending/failure locks dismissal and retries; frame owner handles short viewport containment |
| Add layer menu and selected source | N/A | N/A | Existing Blueprint Popover/MenuItem list-option behavior retained and opened in Chromium |
| Custom source dialog, pending and error | N/A | N/A | Shared `live.tsx` Blueprint dialog retains values on failure, announces error/retry and locks fields/dismissal during submission; verified through the Satellites menu |
| Selected satellite/feature card and close | N/A | N/A | Existing Blueprint Card and minimal close button retained; detail/frame owners handle title retention and scroll containment |
| Planner picking, running, no passes, selected pass | N/A | N/A | Flow owner owns planner result/selection and timeline changes; round 24 keeps the pending button accessible name and exposes a live `Calculating collection windows…` status |
| Planner computation failed and retry (round 23) | N/A | N/A | Alert, Retry finding passes, keyboard focus restore; worker `passes-error` and `onerror` |
| Planner point picking pressed state (round 23) | N/A | N/A | `aria-pressed` follows the existing active style |
| Timeline collection window hover and selected (round 23–24) | N/A | N/A | Native title with satellite and peak time, `aria-pressed` on the selected bar, and distinct forced-colors borders |
| Forced-colors rail active panel and timeline collection windows (round 24) | N/A | N/A | `2px solid Highlight` border on `.gx-sat-rail-btn.gx-active` and `.gx-sat-tl-pass.gx-on` / `:hover`, `1px solid CanvasText` with `opacity: 1` on idle `.gx-sat-tl-pass` |
| Facet Show more disclosure (round 23) | N/A | N/A | `aria-expanded` |
| Empty Add layer menu (round 23) | N/A | N/A | Disabled No sources available item, no orphan Built-in heading |
| Native title tooltips | N/A | N/A | Existing rail titles retained; detail owner handles truncated label/card titles |
| Timeline pause/play, speed and keyboard focus | N/A | N/A | Existing Blueprint minimal buttons and slider behavior retained; flow owner handles availability controls |

## Changes and regression

`5e23f1a49` distinguishes catalog pending, failure/retry, empty and filtered-empty. Previously a fetch failure was crammed into the count row with no recovery, while an empty response still rendered empty facet headings and a year slider. Fetches now abort on cleanup and ignore stale completion, Retry bypasses cached responses, and no fictitious catalog rows are introduced.

`38833787f` adds facet and rail pressed attributes plus disclosure expanded attributes without changing visual geometry. The regression additionally opens the real layer menu and settings dialog.

`server/test/gotham-satellites-states.test.ts` mounts the complete production shell in Playwright Chromium with Blueprint and app CSS. Held requests prove loading, HTTP 503, pending Retry, successful empty response, populated civilian Landsat/Sentinel catalog, active sensor, filter-empty and clear recovery. It asserts 28 expectations, including the follow-up facet search checks below. It uses a local fixture server with no remote data and a no-op propagation worker; worker compute is not claimed by that fixture.

Final command:

`bun test --timeout 60000 server/test/gotham-satellites-states.test.ts`

Result after the facet follow-up: **1 test, 28 assertions passed**. A subsequent menu/dialog keyboard follow-up extends that focused test to 32 assertions, and the simulation-save pending/failure follow-up extends it to 41 assertions. Biome 2.3.6 and `git diff --check` passed. A missing UTF-8 declaration in the first test shell caused a JavaScript decode failure; adding the same charset declaration as the production shell fixed the actual fixture issue. No assertion was weakened.

## Mounted server and diagnostic comparison

Started the actual app on port 8966 against the isolated `fossantir_r21_ref_gotham_satellites_look_states` database. Local authentication and Gotham product selection succeeded. Chromium at 1920×1080 inspected error/Retry, selected Earth imaging facet, open Add layer menu and Simulation parameters dialog. External tile requests were blocked and the catalog was intercepted with civilian fixtures so verification never depended on live catalogs.

For the requested raw pixel diagnostic, the 1920×1080 selected-facet capture was compared against native `r8LtdKFcAvg` frames with pixelmatch threshold 0.1:

- 00:36: **86.82%** different pixels.
- 01:12: **55.35%** different pixels.

These are cross-surface diagnostics, not same-state before/after metrics. The reference is a different collection workflow with different map imagery and data. The facet/rail attribute change does not alter its pixels; no visual improvement is claimed from these numbers. Side-by-side, 50% overlay and diff images were generated and inspected. Same-state before and after remain N/A for every row above. Recoloring our catalog to reduce this diagnostic would be unsupported.

## Resumed facet search audit

Read the sibling detail and frame notes in their worktrees before continuing. Their renewed public searches still identify no comparable catalog search state; no additional video was downloaded. The source limit and operator decision remain unchanged.

A concrete local state defect remained: collapsing a facet search hid its input but retained the query, leaving options invisibly filtered. An unmatched query also rendered a blank section with no explanation. Search now resets its query when closed, shows `No matching options.` when appropriate, and supports Escape to close and restore focus to its invoking search button. The input has an accessible label. It continues to use the same Blueprint InputGroup, minimal button, palette and spacing as its adjacent controls.

The mounted Chromium regression covers input autofocus, no-match feedback, Escape focus return, reopening with an empty query and closing/reopening by pointer without retaining hidden filtering. The first follow-up passed 1 test and 28 assertions. Same-state before and after pixelmatch remain N/A: this is a tested Blueprint state correction, not a footage match.

## Resumed keyboard dismissal audit

Mounted keyboard verification found the satellite globe's Add layer Popover closed on Escape but left focus on BODY. The shared `AddLayerMenu` now accepts an opt-in focus-return setting. Only the two Satellites call sites enable it, preserving Gaia's existing menu behavior. A custom-source dialog opened from the menu continues to receive focus without the menu stealing it. The same Chromium test now verifies Add layer Escape returns focus to its trigger, facet Enter selects without losing focus and the parameters dialog opens via Enter, closes via Escape and returns focus to its settings trigger. **1 test, 32 assertions passed.** No source depicts those keyboard states; their before/after pixelmatch remains N/A.

## Resumed simulation save state audit

After the operator requested an additional polish pass across interactive states, the Simulation parameters dialog was found to close immediately on Save before the request finished, discarding any failure with no retry path, and its form inputs had no programmatic labels. Saving now disables the dialog fields and Reset filters, hides the close control and blocks Escape/outside dismissal while pending, shows an alert and Retry save on failure while keeping edited values, and closes only after the save succeeds and returns focus to the settings trigger. If a shell Save command fails while the dialog is closed, it opens the dialog so the failure and retry action are visible.

The mounted Chromium regression now covers pending spinner, locked dismissal, HTTP 503 failure, preserved Name input, Retry save and closing with focus restoration. **1 test, 41 assertions passed.** No public source depicts a simulation-save pending or failure state; before/after pixelmatch remains N/A.

## Compact filter-empty recovery

At 1440×900 the filter-empty message and Clear filters were visible. At 854×480 and 390×640, using the launch slider while the panel was scrolled could leave the message and recovery button above the visible panel. When the filtered count goes to zero, the catalog now scrolls to the top so both controls are visible. The mounted regression verifies the status is within the panel at 854×480 and that Clear filters restores results. Final verification: **1 Chromium test, 43 assertions passed**. Same-state comparison remains N/A.

## Custom-source pending and retry

The shared Add a live source dialog previously left fields and dismissal enabled during submission. It now locks its Blueprint controls and dismissal until completion and exposes a readable error and Retry add source after failure instead of muted transport text. Input values remain intact. Programmatic labels were added to match the displayed field captions. The test opens the dialog through the actual Satellites Add layer menu, enters a civilian GeoJSON URL, holds a POST, verifies locked fields and Escape, releases HTTP 503, checks retained inputs and retries successfully. This does not fetch the URL or modify source data semantics. **Final scoped state suite: 1 test, 52 assertions passed.** Blueprint conventions are preserved; public same-state before/after pixels remain N/A.

## Keyboard save retry focus

A keyboard-only Save trial reproduced focus falling to BODY when the pending loading button became disabled, leaving Retry save unfocused after a failure. The dialog now remembers whether Save initiated the operation from focus and returns focus to Retry save only when focus is still on BODY or the overlay start trap. It does not override another connected control. The regression submits and retries by Enter and verifies the restored focused action after HTTP 503. **Final scoped state suite: 1 test, 53 assertions passed.** No public failed-save frame exists; before/after remains N/A.

## Live layer loading count

A newly enabled layer briefly displayed `0` while its first request was still pending. The row now keeps the existing ellipsis until a response arrives. Refreshes with previously loaded data still show the retained count. Chromium holds the first response, checks the ellipsis, then releases an empty result and checks `0`. **Final scoped state suite: 1 test, 55 assertions passed.** Public before/after remains N/A for this state.

## Failed live-layer retry

The Layers panel showed failed-source text but required removing and re-adding the source, or waiting for its timer, to retry. It now announces the error as an alert and offers Retry layers using the shared live-data hook's existing retry input, matching Gaia's explicit feed retry convention. Retry is disabled during an active request. Keyboard retry restores focus after another failed response unless the user has acted elsewhere; after a successful retry, focus returns to Add layer. The held-response regression checks initial failure, pending retry, repeated failure with focus recovery, successful empty data and alert removal. **Final scoped state suite: 1 test with 89 assertions.** No shared hook, server or worker behavior changed; public before/after pixelmatch remains N/A.

## Inline simulation trigger

The Sensor capabilities footer's Open Simulation Parameters button now has a mounted keyboard check alongside the rail settings trigger. Both open the Blueprint dialog and return focus to their actual invoker after Escape. The layer menu Escape test also focuses a real option before dismissal, so it exercises keyboard rather than an unfocused document shortcut. The suite passes **1 test with 82 assertions**. No equivalent public open dialog frame exists; before/after pixelmatch remains N/A.

## Simulation retry pointer intent

A failed Retry save restored focus even after the user clicked elsewhere while the request was pending. Pointer intent now cancels the one-shot restoration. Dismissing the failed dialog also clears its stale alert while preserving edited parameter values for reopening. The mounted held-response fixture reproduces focus theft, verifies the newer pointer choice and checks clean reopen plus final save. **Final scoped state suite: 1 test with 81 assertions.** Public pixelmatch remains N/A.

## Custom-source keyboard retry

The shared Add a live source dialog disabled the focused submit button during a request and left keyboard focus on the document after failure. It now restores focus to Retry add source if no later pointer action or other focused control has replaced it. Closing and reopening clears the stale failure while retaining the draft values. The mounted Satellites regression holds each response, verifies keyboard retry, checks a subsequent pointer action is not overridden and tests dismissal/reopening. The initial assertion reproduced the failure before the fix; final suite passes **1 test with 66 assertions**. The change also applies to Gaia's shared source dialog and was coordinated with its state owner. Public before/after pixelmatch remains N/A.

## Filter-empty keyboard recovery

Activating Clear filters with the keyboard used to leave focus on the document body when the empty state disappeared. Focus now moves to the result count within Sensor capabilities, without adding a Tab stop. The compact Chromium fixture reproduces the loss before the fix and verifies that focus and results are restored. **1 test with 77 assertions passed.** Public pixelmatch remains N/A.

## Layer removal focus

Removing a focused layer row previously left keyboard focus on the document body. When the focused Remove button is activated, focus now moves to Add layer in the same panel before the row disappears. The mounted test reproduces the loss and verifies focus remains inside Layers after removal. The scoped state suite passes **1 test with 76 assertions**. Before and after pixelmatch remain N/A without a public equivalent.

## Add layer outside dismissal

The opt-in focus-return setting also returned focus after an outside click, overriding the newly clicked rail button. The Satellites menu now preserves that outside interactive target after the Blueprint transition, or a newer focused control if focus moved again while the menu closed. Escape still returns focus to Add layer; the default Gaia menu behavior is unchanged. The mounted regression reproduces both outside-click focus theft and transition-time focus theft, then verifies Escape dismissal. The fixture allows held requests for up to 60 seconds and waits for the source dialog's focused action before pressing Enter, avoiding a pending-transition race. **Final scoped state suite: 1 test with 75 assertions.** No public same-state menu capture exists, so before and after pixelmatch remain N/A.

## Catalog keyboard retry

When a catalog retry failed, the button returned but focus stayed on the document body. Focus now returns to Retry unless the user has clicked elsewhere, moved focus or switched panels during the request. Pending still shows one loading status and no duplicate retry action. The mounted regression reproduces the failed-retry focus loss, then verifies keyboard recovery, two superseding interactions and a successful empty response. **Final scoped state suite: 1 test with 72 assertions.** No public failed-retry capture exists, so before and after pixelmatch remain N/A.

## Panel dismissal focus

The three sidebar Close panel buttons removed their focused element and left focus on the document body. They now return focus to the matching Sensor capabilities, Pass planner or Layers rail button. A mounted Chromium regression reproduced the loss before the fix and verifies keyboard dismissal, focus restoration and the cleared `aria-pressed` state for all three panels. The final scoped state suite passes **1 test with 61 assertions**. This follows the established adjacent Gaia rail convention. No public source depicts this keyboard state, so before and after pixelmatch remain N/A.

## Round 23: planner failure state

Public sources were rechecked with exact-label queries for the Sensor Capabilities catalog, the pass planner and the Simulation parameters dialog. Two more public videos not reviewed in earlier rounds were sampled with contact sheets: https://www.youtube.com/watch?v=ih7pZW82DVo (Edge AI and satellites commentary, every 12 seconds) and https://www.youtube.com/watch?v=touvdfsYLrk (Securing the Air, Space, and Cyber Domains, every 5 seconds). Neither shows the satellite catalog, planner or any open menu, dialog or tooltip. They returned the reviewed MetaConstellation overview (r8LtdKFcAvg) and the Sonnedix image viewer, so no same-state target exists and every pixelmatch row stays N/A. No new video was downloaded and no media is committed.

A mounted audit of states not yet covered found that the pass planner had no failure state. The worker ran `passes` without a guard, so a throwing computation or a worker script that failed to load left Find imaging passes spinning forever, with no message and no way to retry. The worker now answers a throwing computation with `passes-error` for the same request id, and the worker `onerror` handler ends a running search. The planner shows `Could not compute collection windows.` as an alert, relabels the button Retry finding passes, and restores focus to it when a keyboard-started search ends and focus fell to the document body. A later pointer press cancels that restoration. Editing any planner input, a changed catalog or a new search clears the failure.

`server/test/gotham-satellites-worker-error.test.ts` mounts the production shell with a worker that fails the first search, then succeeds. It checks the alert, the missing results list, the Retry label, focus on the retry button, a successful empty result and removal of the alert. The test fails against the previous `satellites.tsx` (no alert appears) and passes now, together with the states and flows browser suites. Same-state pixelmatch is N/A: this is a Blueprint-convention state, not a footage match.

## Round 23: timeline window tooltip and disclosure state

Timeline collection-window bars had only an `aria-label`, so hovering one showed nothing and a selected window was only marked by colour. Each bar now has a native `title` with the satellite name and peak time, and exposes `aria-pressed` for the selected window, matching the pressed state of the facet and rail buttons. The facet Show more control also exposes `aria-expanded`. The planner's point-pick toggle now exposes `aria-pressed` while picking, alongside its existing active style and label change. The Chromium test in `gotham-satellites-worker-error.test.ts` uses a stub worker that returns two deterministic windows and checks both titles, selecting one and the resulting card, and the disclosure attribute. No public tooltip or pressed-state frame exists, so pixelmatch is N/A.

## Round 23: empty Add layer menu

When the live source list is empty or fails to load, the shared Add layer menu rendered a bare Built-in heading above nothing. It now omits the heading and shows a disabled No sources available item, keeping Add a custom source… reachable. The change is in the shared `AddLayerMenu` in `live.tsx`, so Gaia's menu gets the same empty state; with sources present the menu is unchanged. Covered in `gotham-satellites-worker-error.test.ts`. No public frame shows this menu, so pixelmatch is N/A.

## Round 23: selected facet with a zero count

An independent audit found that a selected facet value could vanish from its own section once another filter excluded every matching satellite, for example selecting SAR then a country with no SAR satellites. The control disappeared entirely, so a keyboard or pointer user had no way to deselect it locally and had to clear every filter instead. Facet counts now keep every currently selected value in its section, with a count of zero when nothing passes the other filters, matching the existing deselect-by-click behaviour. `server/test/gotham-satellites-worker-error.test.ts` adds a case that selects SAR and MSI, narrows by country to isolate MSI, checks SAR still renders pressed with a zero count, then deselects it. A zero count renders an empty frequency bar (the 1px minimum for nonzero counts is skipped), flagged by the detail owner. The test failed before the fix (the row detached and the assertion timed out) and passes after. No public facet-count reference exists, so pixelmatch is N/A.

## Round 23: audit confirmations and a known limitation

A fresh independent audit raised five items. Two are covered here (the selected facet zero count above, and a regression check that closing the custom source dialog from the menu returns focus to the Add layer button, which the existing focus-return logic already satisfies). Two belong to the flows owner and were handed over: a stale follow index when a TLE layer changes (reported by dm), and the feature card surviving its layer's removal (already fixed on the flows branch as 8f1e680b8). One is a shared accessibility limitation: the Add layer menu marks toggleable sources as `role="option"` inside a `role="menu"`, which is an imperfect ARIA structure. Changing it would alter the shared control used by Gaia and its tests, so it is recorded here rather than changed in this scope.

## Round 23: collection window selected state

A second independent audit reproduced that clicking one collection window marked every window for the same satellite as selected, in both the planner result list and the timeline bars, because selection only tracked the satellite id. It also found that choosing a pass or timeline bar left a previously selected surface-feature card open beside the new satellite card, with two Close details buttons. Selection now also records the chosen window's start time, so only the clicked window shows pressed, and choosing a pass or bar clears any open feature card. `server/test/gotham-satellites-worker-error.test.ts` adds a stub worker returning two windows for one satellite, selects the first from the timeline, checks only it is pressed in both the bars and the planner list, then selects the second from the planner list and checks the same exclusivity and that only one detail card remains. The test fails against the previous code (both windows report pressed) and passes now.

## Round 23: pending altitude before the first position update

The second audit also reproduced that selecting a satellite before its first worker position update showed `NaN km` for altitude, then a negative value equal to Earth's radius, with Over left off until a real position arrived; neither case showed the existing pending ellipsis. Altitude and the sub-point now check for a finite, positive value and fall back to the pending state until a real position lands. `server/test/gotham-satellites-worker-error.test.ts` adds a worker that never loads or tracks, selects a pass result, and checks the card shows the pending ellipsis, omits Over and never contains the text NaN. The test fails against the previous code (`NaN km`) and passes now.

## Round 23: simulation time range

The Simulation time field accepted any parseable date, so a partly edited native datetime control could move the whole simulation to a year such as 1900 with no warning, and every other control stayed enabled. The field now declares a 1957-10-04 to 2100-01-01 range and the handler ignores values outside it, leaving the clock where it was. The browser's native picker already uses the same bounds. `server/test/gotham-satellites-worker-error.test.ts` fills 1900-01-01 and checks the timeline clock keeps its previous value; the test fails against the previous code (the clock became JAN 01 1900) and passes now. No public dialog frame exists, so pixelmatch is N/A.

## Round 23: surface object with no properties

A picked GeoJSON point whose feature carries no properties rendered a card with only the Source row and no explanation, so it looked like the details had failed to load. The card now says This object has no properties. below the list, using the same muted note style as the rest of the app. `server/test/gotham-satellites-worker-error.test.ts` enables a built-in civilian buoy layer with one propertyless point, clicks it on the globe and checks the message, the absent property rows and the retained Source row. The test fails against the previous code and passes now.

## Round 23: third audit (pick focus, Reset filters, empty Layers)

A third independent audit reproduced three more state defects, each fixed with a failing-then-passing test in `gotham-satellites-worker-error.test.ts`. Escape ended point picking after a missed globe click but left focus on the document body, so the next Tab landed on the globe toolbar; focus now returns to the Pick a point button when it had fallen to the body. Reset filters in Simulation parameters stayed enabled with nothing to reset; it is now disabled until a facet or the launch range is active, and the test also re-enables and clears it. The Layers panel with no additional layers showed only the ISS switch and Add layer, so it now says No additional layers. and drops the note when a layer is added. Two audit items were not taken: the Launched slider keys driving the clock is already fixed on the flows branch, and a late ISS track reply redrawing a hidden track cannot be asserted without WebGL inspection hooks, so no unverified edit was kept. The audit also noted that an empty Name saves an empty title, which the server already replaces with Untitled simulation. Public same-state frames do not exist for any of these, so pixelmatch is N/A.

## Round 23: fourth audit (globe context menu on resize)

A fourth independent audit reproduced that the open globe right-click menu kept its original screen position after the window was resized smaller, so items such as Go Live could land outside the viewport with no way to click them, though Escape still closed the menu. The menu now closes on `resize` while it is open. The other checks in this pass, a parameters dialog over the toolbar, repeated keyboard activation of the window and speed controls, panel switching with a selection kept, whitespace-only facet search and Go Live during point picking, found no defect. A duplicate Add layer accessible name between the panel and globe toolbar buttons was noted but not changed, because every existing query already scopes to its panel or toolbar and renaming would touch several suites for no user-facing gain. `server/test/gotham-satellites-worker-error.test.ts` opens the menu, resizes to 1024×640 and checks it is gone; the test fails against the previous code (the menu stayed open and visible) and passes now. No public frame shows a resize during an open menu, so pixelmatch is N/A.

## Round 23: fifth audit (point size, context menu focus)

A fifth audit reproduced two more defects. Point size in Simulation parameters accepted and saved values outside its declared 1 to 10 range, and clearing it committed 0, which the renderer drew as invisible points. It now clamps to the range, and empty or non-positive input falls back to the nearest valid value. The flows owner then found the same decimal-typing fault they had fixed for the planner coordinates: because the controlled value fed the parsed number back on every keystroke, typing 5.5 produced 4.55. The field now keeps the raw text while focused and releases it on blur, so a decimal can be typed, while the clamp still applies to the committed number. Separately, tabbing past the last item of the globe right-click menu moved focus to the document body while the menu stayed open, and Escape no longer closed it. The menu now closes when Tab or Shift+Tab leaves its last or first enabled item. A blur-based version also closed the menu when a test or script moved focus programmatically, which broke the detail fixture, so it was replaced by this keyboard check. `server/test/gotham-satellites-worker-error.test.ts` checks 20 → 10, 0.5 → 1 and empty → 4.5, then tabs through every enabled menu item and past the end and checks the menu is gone. Each half fails on its own without its fix and passes with it. `gotham-satellites-dialog-frame.test.ts` used to click Reset filters, which is now correctly disabled with no filter, so it now checks that the disabled button is inside the viewport. Composed with the detail branch's updated fixture (b8473d5c2), detail, worker-error and dialog-frame pass together, 14 tests. The other probes in this pass (the ISS switch consistent across the dialog and Layers, the speed label after keyboard cycling, Go Live when already live, loading spinner semantics, a stale card after a catalog reload failure) found no defect. No public frame shows these states, so pixelmatch is N/A.

## Round 23: sixth audit

A sixth independent probe checked these with no defect: the CelesTrak refresh note after a successful catalog retry, a double-click on catalog Retry, removing a layer before its first response, rapid Enter on a facet row, and the dialog focus loop. The one observation is that Tab from the last Simulation parameters control first lands on Blueprint's own overlay focus-trap wrapper before wrapping to Close, and Shift+Tab does the same in reverse. This is stock `Overlay2` behaviour shared by every Blueprint dialog in the Gotham apps. Changing it only here would break consistency with the neighbouring dialogs, so it is recorded as the Blueprint convention and not changed.

## Round 23: seventh audit

A seventh probe covered Follow, Stop following and Close details, switching satellites while following, the timeline ruler keys and paused clicks, changing the timeline window with passes outside it, and Center on globe when already centered. The only defect it reproduced is that with Simulation parameters open, Space pressed after clicking the dialog title toggles background playback, because the key target is the document body. That belongs to the global shortcut listener, which the flows owner handles, so it was handed over by DM and not changed here.

## Round 23: browser Back detaches a saved simulation

The Graph flows owner found that the shared file hook keeps a saved item active after browser Back removes its id from the URL, so the next Save overwrites the old file with a PUT the user can no longer see. Satellites uses the same hook for simulations. After saving a simulation and going Back to the plain workspace URL, the dialog still offered Save (not Save as file) and would have overwritten the earlier simulation. A popstate effect now clears the open file and resets the title to Untitled simulation whenever the `simulation` parameter is gone, leaving globe, planner and filter state alone, so the next Save creates a new file. `server/test/gotham-satellites-worker-error.test.ts` saves once (POST), goes Back, checks the dialog offers Save as file again and that the second save is a new POST rather than a PUT to the first id. The test fails against the previous code and passes now.

## Round 23: pending save announcement

An eighth probe found that during a pending save the Save button lost its accessible name in Chromium's tree (it became an unnamed disabled button with a progress bar labelled only "loading"), and the dialog exposed no busy state or message. The Save button now keeps an explicit accessible name while loading, the dialog body carries `aria-busy` during the save, and a status line reads Saving the simulation…, matching the `aria-busy` with `aria-live` loading pattern used in Browser and Explorer. The other checks in this pass (rename from the top bar reflected in the dialog, a failed second save retrying as a PUT with the alert and kept title, a second dialog not opening during a pending save, catalog scroll and selection across a retry, a non-JSON layer error, and the selected card surviving a save) found no defect. `server/test/gotham-satellites-worker-error.test.ts` holds a pending save and checks the button name, the body `aria-busy` and the status text. The test fails against the previous code and passes now.

## Round 23: shared file bar focus and same-file history

Two classes other agents found in the shared file bar were checked in Satellites. Opening the shell Artifact actions menu, choosing Open…, Save to… or Move…, then pressing Escape leaves keyboard focus on the document body instead of returning to Artifact actions; this reproduces here exactly as in Graph, and it comes from the shared `FileBar` in `files.tsx`, so it was reported to the shell flows owner and not edited here. The same-file history loss does not reproduce: unsaved facet and planner changes survive going Back to the bare `?simulation=` URL, no extra simulation request is sent, and with the parameters dialog open Back correctly turns Save into Save as file and the next save posts a new file. A selected satellite stays selected and the title becomes Untitled simulation, so there is no inconsistency.

## Round 23: focus after a successful async action

A probe for the self-disabling-control class across every submitting control found that double submission does not happen anywhere (each control sends one request for two activations in a tick) and that failure paths all restore focus correctly, but two success paths dropped focus to the document body. A successful catalog retry unmounted the focused Retry button and restored nothing, because the restore effect only handled the failure branch; it now moves focus to the result count in the same panel, the same target Clear filters already uses. A successful custom source add closed the dialog and left focus nowhere, because the opening menu item no longer exists by then; the shared dialog now takes an `onClosed` callback and the Satellites menu returns focus to its Add layer trigger, only where the opt-in focus return is already enabled, so Gaia is unchanged. `server/test/gotham-satellites-worker-error.test.ts` retries a failed catalog to success and adds a source through the real menu, checking focus after each. The test fails against the previous code, waiting forever for focus to leave the body, and passes now.

The same probe found that Escape during an input-method composition closes the facet search and both dialogs, because Blueprint's shared overlay handler checks the key without the composition flags. That is stock `Overlay2` behaviour for every dialog in the Gotham apps, so changing it only here would break consistency; it is recorded rather than patched. Enter during composition commits nothing anywhere in Satellites.

## Round 23: focus when the custom source dialog opens from the menu

The late-restore class from the Chat board finding (Blueprint's overlay hands focus back after its exit transition) applies here too, in a slightly different form. Opening Add a custom source… from the keyboard opened the dialog, but its focus sat on the invisible start-of-dialog trap element rather than on a field, so the first keystroke went nowhere visible and screen readers announced nothing useful. The menu's own focus restore did not reach the trigger, because the dialog's trap kept focus. The shared dialog now focuses its Name field in `onOpened`, and only when focus is on the body or that trap element, so a field the user already clicked keeps its focus. This is consistent with how the Simulation parameters dialog lands on its first control. The new test in `server/test/gotham-satellites-worker-error.test.ts` waits until the menu has fully detached and checks that focus is in the Name field and not back on Add layer. It fails against the previous code and passes now.

Two test fixes in the same commit, assertions unchanged: the pending-save test now holds the save request open, because an instant reply could end the pending state between the spinner check and the assertions (it failed one run in three on the previous code too), and the catalog states test cap moved from 60 to 120 seconds, because it takes 57 seconds alone at load averages above 100.

## Final integration review

The final independent read-only review found no further reproducible retry, focus-listener cleanup or stale polling defect. A four-branch run exposed a fixture race: browser request dispatch can precede server receipt. Held save, source and layer requests now wait for the fixture server to observe each request before checking counts or releasing responses; assertions remain unchanged. Non-mutating merge-tree checks against the frame, detail and flows branch heads completed without conflicts. The final owned state run passed 1 test with 89 assertions through the limiter; an earlier combined state/frame run passed 4 tests with 139 assertions. These checks validate local behavior, not unavailable public same-state pixels.

Round 23 four-owner scratch merges (states, frame, detail, flows) leave only an adjacent-line conflict after `plannerRef.current = planner;`, resolved by keeping both blocks; the combined run passed 22 tests with 321 assertions across the seven Satellites files, and the frame owner's later composition passed 26 tests with 389 assertions. A live check on port 8966 stopped at the sign-in proof of work, so verification relies on the mounted production-bundle fixtures. The isolated database was dropped and port 8966 is clear.

No public videos, frames, screenshots or comparison images are committed. Scratch media is removed and port 8966 is clear. The disposable database DROP completed after PostgreSQL's shared checkpoint. No unrelated sessions were terminated.

## Round 24: pending pass/source announcements, Reset filters focus handoff, and forced-colors state indicators

Renewed exact-label web and image searches (`pltcorp "Sensor Capabilities" OR "Pass Planner" OR "Simulation parameters" satellite`, `pltcorp MetaConstellation "Sensor Capabilities" OR "Next Collection Windows"`) again returned only unrelated attitude-planner papers, ArduPilot documentation, and the previously audited MetaConstellation New Request overview (`r8LtdKFcAvg` / `17bVUUjsMxM`) and Sonnedix imagery viewer. No public Sensor Capabilities catalog or non-default state screenshot exists, so every row in the surface checklist above remains `N/A` before and after under the evidence-limited Blueprint disposition (`#15875`), and literal `<2%` 1:1 visual parity is not claimed.

Four concrete non-default state defects were found and fixed in `50ea68843` and `25caee326`:

1. **Pending pass computation button name and live status (`web/gotham/satellites.tsx`)**: When `Find imaging passes` (or `Retry finding passes`) entered `loading={planner.running}`, Blueprint replaced its visible text with a spinner and stripped the button's accessible name, and the panel exposed no live status. The button now carries an explicit `aria-label={findPassesLabel}` and the form renders `<output className="gx-sat-note">Calculating collection windows…</output>` while `planner.running` is true, matching the `"Calculating Collection Windows"` copy from the public MetaConstellation overview (`r8LtdKFcAvg` at `01:15–01:19`).
2. **Pending custom source submission button name, busy state, and live status (`web/gotham/live.tsx`)**: In `SourceDialog`, clicking `Add source` (or `Retry add source`) set `loading={busy}`, which stripped the button's accessible name and left `DialogBody` without `aria-busy` or a status announcement. `DialogBody` now sets `aria-busy={busy}`, the submit button sets `aria-label={submitLabel}`, and `<output className="gx-sat-note">Adding the source…</output>` is rendered while `busy` is true, matching the Simulation parameters dialog's pending save state (`5161d5391`).
3. **Simulation parameters `Reset filters` self-disabling focus loss (`web/gotham/satellites.tsx`)**: Activating `Reset filters` from the keyboard cleared all active filters and immediately set `disabled={saving || !anyFilter}` to `true`, dropping keyboard focus to `document.body`. When `Reset filters` is the active element at activation, focus now moves to the adjacent primary `Save` / `Save as file` button (`saveButtonRef.current?.focus()`) inside the dialog footer.
4. **Forced-colors active rail button and timeline collection window bars (`web/gotham/satellites.css`)**: Under `@media (forced-colors: active)`, the user agent strips custom `background` colors, making the active rail panel button (`.gx-sat-rail-btn.gx-active`) indistinguishable from inactive rail buttons and making timeline collection window bars (`.gx-sat-tl-pass` and `.gx-sat-tl-pass.gx-on`) invisible against the timeline ruler. Active rail buttons now render `border: 2px solid Highlight`, idle collection window bars render `border: 1px solid CanvasText; opacity: 1`, and selected/hovered collection window bars render `border: 2px solid Highlight`.

`server/test/gotham-satellites-pending-state.test.ts` verifies all four behaviors in Playwright Chromium (failed red before the fixes and passes `2 tests / 15 assertions` through `slot.sh`). Pairwise `git merge-tree --write-tree` checks against `r24/ref-gotham-satellites-look-frame`, `r24/ref-gotham-satellites-look-detail`, and `r24/ref-gotham-satellites-flows` are clean with zero conflicts. Port 8966, database `fossantir_r24_ref_gotham_satellites_look_states`, and `/tmp/ref-ref-gotham-satellites-look-states` are clean.

## Round 25: selected collection window row

Renewed public web searches for MetaConstellation tasking and collection window screens returned only the reviewed public product page, the Edge AI article and the Deploying AI into Orbit overview. `yt-dlp` is not installed on the host this round, so no video was downloaded. No public Sensor Capabilities or pass planner state capture exists, so the rows above stay `N/A` before and after. This is not a claim of literal 1:1 parity.

The detail owner handed off one gap (board post 49635). The planner's selected collection window row was shown only through Blueprint `bp6-active`, while the matching timeline bar used `aria-pressed`. `fc403e664` adds `aria-current="true"` to the active `.gx-sat-pass` menu item. That attribute is valid on `menuitem`, which `aria-selected` is not. The state now follows selection from either the list or the timeline. `server/test/gotham-satellites-pass-selection-state.test.ts` uses two civilian imaging satellites. It failed before the fix (0 current rows after a click) and passes after it (1 test, 8 assertions, through the limiter): the row becomes current when clicked, the current row moves when the other timeline bar is clicked, and the bars' `aria-pressed` values change to match.

| Surface/state | Before pixelmatch | After pixelmatch | Verification |
| --- | --- | --- | --- |
| Selected collection window row (round 25) | N/A | N/A | `aria-current` on the active menu item, kept in step with the timeline bar |

The planner result heading was a bare `div` inside the `role="menu"` list, so the count was never announced and the menu had no name. It is now an `li role="none"` holding an `output` live status, and the menu is named Collection windows. The class and font size are unchanged. The same test asserts the list name, `li`-only children, the announced count and the 12px size; it failed before the change and passes after it (1 test, 12 assertions). The long worker-error suite timed out at 60s per test on a host at load above 300 after the restart: its failed-computation test passed, and the rest failed in fixture setup. This is not a claim of green.

The selected satellite and surface feature detail cards were unnamed `div`s. Each card is now a `region` named after the object it shows. The same test locates the card by the selected satellite's name; it failed before the change and passes after it.

The open globe context menu showed Space and L as visual labels on Play/Pause simulation and Go live, but did not expose them. Both items now carry `aria-keyshortcuts` that match the global shortcuts in `timeCommand`. The same test opens the menu with a right click; it failed before the change (`null`) and passes after it (1 test, 15 assertions).

The timeline window button's `aria-label` replaced its visible value, so assistive tech heard only "Change timeline window" and never the current 24h, 48h or later step. The name now includes the current value and updates when the button is clicked. Red before the change, green after (18 assertions).

The timeline transport controls had the same gap as the globe menu: Play/Pause, Change speed and Go Live respond to Space, the arrow keys and L, but exposed no shortcut. They now carry `aria-keyshortcuts`. The names are unchanged, because the frame owner's transport test matches Change speed exactly. Red before the change, green after (21 assertions). Under load above 300 the same file intermittently times out in fixture setup at 15 assertions; the identical assertion set passes when a slot is free.

## Round 26: zero-count facet focus handoff

Renewed exact-label public searches by the Satellites frame and detail owners still found only the official MetaConstellation request overview and Sonnedix imagery viewer, not the Sensor Capabilities catalog or any comparable non-default catalog state. A final official-domain image search for `"Sensor Capabilities" satellite` and `MetaConstellation "Simulation Parameters"` returned no results; `Zodiac satellite globe UI` returned unrelated Foundry map-widget documentation images. The selected zero-count facet comparison therefore remains **N/A → N/A**. This is a tested Blueprint-convention repair, not a product pixel-match claim.

The earlier zero-count repair retained a selected facet when another filter excluded all of its members. Keyboard-deselecting that retained row then removed the focused button and left focus on the document body. `eb3b19998` moves focus to the same section's Search button before a focused zero-count selection disappears. Pointer deselection does not move focus.

The existing mounted zero-count regression now activates SAR with Enter, waits for its zero-count row to detach and checks that Search Sensor Type receives focus while MSI stays selected. It failed red with focus outside that control and passes green through the required limiter: **1 test / 9 assertions**. Pinned Biome 2.3.6 reports only the pre-existing `paramsOpen` dependency diagnostic at `satellites.tsx:262`; the touched block and test required no formatter change.

A follow-up found that retention alone was insufficient: facet rows are count-sorted, so a selected zero-count value could become the sixth row and disappear behind Show more. `5d077f5e1` prioritizes selected values before applying the five-row collapsed cutoff. A six-sensor civilian fixture selects Alpha and Bravo, then a country that excludes Alpha; Alpha remains visibly pressed with count zero while an unselected row moves behind Show more. The focused regression fails red waiting for hidden Alpha and passes green through the limiter: **1 test / 4 assertions**. The same-state product pixel pair remains **N/A → N/A** because no public catalog state exists.

The audit also identified a degenerate launch-year case: when every catalog entry had the same year, Blueprint received a range slider with equal minimum and maximum and created two inert enabled handles (`0 * Infinity` positioning). `659d8cecc` replaces that unusable control with one noninteractive year chip while preserving the existing two-handle range for catalogs spanning several years. The six-sensor fixture uses one launch year and now asserts zero sliders and one `2020` value. After several saturated-slot timeouts, the focused regression passed through the limiter: **1 test / 6 assertions**. With no matching public catalog state, pixelmatch remains **N/A → N/A**.

Final read-only review found two edges in those follow-ups. A positive-count selected row promoted from below the cutoff could still disappear and drop focus when deselected, and a loaded stale saved launch range could make the single-year chip display its lower bound instead of the catalog's only year. `5ae8c3e7a` hands off focus before any selected row is removed, expands the collapsed cutoff to retain every selected value, and makes the single-year chip authoritative from the catalog. The mounted fixture selects Foxtrot below the normal cutoff, collapses it, changes the country filter, keyboard-deselects it and checks Search Sensor Type receives focus; the one-year checks remain green. Final focused result: **1 test / 7 assertions**.

## Round 27: facet deselection focus continuity

The frame and detail owners renewed exact web and image searches for `Zodiac Sensor Capabilities`, satellite globe UI and the catalog labels. The states owner repeated an exact-label public image query for `"Sensor Capabilities" satellite`; it returned no result. The only still-identifiable public source remains the MetaConstellation New Request form and map, which does not show this catalog. Under the operator's round 27 evidence rule, the facet interaction therefore closes evidence-limited against its existing Blueprint neighbors. Its public pixel comparison is **N/A → N/A**, not an under-2% product match.

The round 26 focus repair was too broad. Keyboard-deselecting any selected facet moved focus to the section's Search button, even when the deselected row still had a positive count and remained in the visible collapsed rows. This unexpectedly discarded the user's row position. `cb518ba53e` now hands focus to Search only when the next filtered and collapsed row set will remove the active facet. A retained visible row keeps keyboard focus; a zero-count row that disappears and a promoted row that falls below the cutoff retain the earlier safe Search handoff.

The mounted production-bundle regression first failed with focus outside the still-visible Optical row, then passed after the repair: **1 test / 11 assertions**. The selected-row cutoff regression also passes **1 test / 7 assertions**. Adjacent pending, reset-focus, forced-colors and selected collection-window state checks pass **3 tests / 36 assertions**. Pairwise merge-tree checks with the round 27 frame, detail and flows branches return the same conflict-free tree. Pinned Biome reports only the pre-existing `paramsOpen` exhaustive-dependency diagnostic at `satellites.tsx:270`; `git diff --check` passes.

An isolated real server on port 8966 initialized the task database and accepted a local test login. Chromium opened Sensor capabilities during catalog loading, opened Simulation parameters, and dismissed it with Escape; the server log contained no stub calls. This replay does not verify populated catalog, worker computation or reference pixels. The server was stopped, the task database dropped, and scratch removed. Every unpictured menu, popover, dialog, tooltip, loading, empty, error, selected and focus state remains recorded as evidence-limited in the checklist above, per the operator's closure instruction.

A final catalog-data edge audit found that a non-empty catalog whose entries all omit `launched` rendered an enabled 1957-to-current-year range. Those dates were fallback UI values, not facts from the catalog. `042d23b5da` omits the entire Launched section when no entry has a known launch year, while preserving the ordinary range and one-year chip when data exists. The mounted regression failed red with two slider handles and passes green with no slider or Launched heading while Orbit remains available: **1 test / 3 assertions**. The adjacent one-year/cutoff regression passes **1 test / 7 assertions**. The full owned transient-state suite passes **18 tests / 83 assertions** in `server/test/gotham-satellites-worker-error.test.ts` and **1 test / 89 assertions** in `server/test/gotham-satellites-states.test.ts`. With no public matching catalog, its product comparison is also **N/A → N/A**, closed evidence-limited under the same operator instruction.

The custom-source Color chooser used Blueprint's active styling, but no semantic selected state. `6f1bccfa6c` adds `aria-pressed` to the existing color buttons in shared `web/gotham/live.tsx`, with no appearance or selection behavior change. In the mounted dialog the existing blue choice failed red with no pressed attribute; after the fix the regression verifies the blue initial selection, keyboard selection of green, exactly one pressed button and Escape focus restoration: **1 test / 6 assertions**. This complements the detail owner's forced-colors selection indicator and applies to Gaia's shared dialog as well. No public matching color chooser is available: **N/A → N/A**, evidence-limited. The final four-file owned states matrix passes **22 tests / 213 assertions** through the slot limiter, covering catalog, worker, pending, forced-colors and pass-selection states after this change.

## Round 28: public-source recheck

An exact public image search for `Sensor Capabilities` with `Zodiac` and satellite globe returned no images. A web search for `Open Simulation Parameters` with Gotham, satellite and developer deskside terms returned unrelated pages. Bounded video searches for the catalog, the orbit simulation and the conference demos yielded no new candidate to inspect; no video was downloaded. The official [MetaConstellation offering](https://www.palantir.com/offerings/metaconstellation/) still lists the previously inspected 3358 × 1698 imagery/request still. The [public overview](https://www.youtube.com/watch?v=r8LtdKFcAvg&t=75s) at 1:15 shows collection-window loading in New Request; at about 1:23 it shows request results, not a selected Sensor Capabilities facet or a globe planning state. Neither source establishes the catalog's hover, focus, selection, menus, popovers, dialogs, tooltips, loading, empty or error pixels. All per-surface before/after comparisons in the checklist remain **N/A → N/A**. No application or worker code changed.

The scoped no-launch-years Chromium regression reached its test file via `slot.sh`, but did not report a result before the 420 s outer limit under host load above 260. The isolated server on port 8966 answered the workspace request with the expected login redirect; Chromium timed out navigating before a local state capture. The round 27 counts above are historical, not a fresh pass. No new pixelmatch score or strict 1:1 parity is claimed. A public capture of the actual catalog in the relevant state is needed for a defensible comparison.

The team also checked the official Satellites documentation route (it redirects to the documentation 404) and the 16 figures in public filing US20230050870A1 (architecture and process diagrams, no UI). A renewed exact image query pairing `Sensor Capabilities` with `Total Satellites` returned no results. A focused tooltip and empty Add layer menu replay timed out waiting for the shared test limiter.

One local disclosure edge remains open: when six facet options are selected, the collapsed list keeps all six visible, yet `Show more…` still appears because its visibility uses the fixed five-row threshold. A candidate reused the actual collapsed row limit for the disclosure and extended the six-sensor fixture. The baseline attempt timed out; the candidate browser closed before the catalog mounted. Both edits were reverted. A separate static React markup test also reached the test file but produced no assertion result before the 480 s outer limit; that temporary fixture was removed. A follow-up should verify that the redundant disclosure disappears and reappears as selections change, without losing keyboard focus. No public reference comparison is available for that state.

The final unchanged cutoff replay timed out at Chromium navigation before reaching the facet assertions. The no-launch-years retry recorded three expectation calls but timed out at the case limit. A later isolated replay completed successfully: **1 test / 3 assertions**, verifying no launch slider or heading and a retained Orbit heading in the production-mounted catalog. It took 436 s including setup under host contention. The subsequent combined timeline tooltip, pass-selection and empty-menu replay reached the test file but exceeded its outer limit, so that surface has no fresh passing result.
