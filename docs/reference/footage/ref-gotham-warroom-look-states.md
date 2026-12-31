# War Room non-default states

## Scope and result

This audit covers hover, selected, focused, open menus/popovers, dialogs, tooltips, loading, empty and failure states in `web/gotham/warroom.tsx`. No identifiable public War Room UI was found. Every external before/after pixelmatch value below is **N/A**, not zero and not a parity claim. There is no defensible reference crop, registered viewport, side-by-side overlay or pixelmatch measurement to manufacture from unrelated applications.

Read alongside the [frame](ref-gotham-warroom-look-frame.md), [detail](ref-gotham-warroom-look-detail.md) and [flows](ref-gotham-warroom-flows.md) notes. Those agents independently reached the same evidence limit. No previous War Room footage note or `research/gotham/` directory existed in this checkout. The older `244d0e8f1` commit is explicitly described in the project inventory as a closest-screen proxy, not measured War Room evidence.

## Round 28 revalidation

The [public War Room overview](https://www.palantir.com/docs/gotham/war-room/overview/) returned the `/docs/404` page. The public documentation sitemap had no `war-room`, `warroom` or `workspace/operation` entry. Renewed exact web and image searches using the app name, tasks, owners and room members returned unrelated results or no images. YouTube searches for a Gotham War Room demo, AIPCon/DevCon developer desksides, and a tasks-and-owners walkthrough returned adjacent products, commentary or no hits. No new video was downloaded. The timestamped exclusions below and the frame and detail owners' independent source checks still apply.

Every before/after product pixelmatch entry remains **N/A / N/A**. There is no same-state viewport to register for an overlay or a diff. Existing Blueprint conventions were retained; no runtime or test changes were made. An identifiable public capture showing the room and the specific state is needed to measure parity.

Initial scoped Chromium runs through `slot.sh` hit their outer limits without completed assertions. A later run passed the reduced-motion regression (1 test, 11 assertions) before timing out in the forced-colors file. An isolated forced-colors rerun then passed (1 test, 20 assertions). The mounted initial-load and creation batch stalled before results; an isolated owner-filtered empty Tasks test reached database migrations but timed out without a result for the UI assertions. The local server startup on port 8954 exited after a PostgreSQL connection timeout before opening a listener. Round 27's broader mounted and live results below are historical, not a fresh pass. The assigned database was confirmed absent and temporary search and startup logs were removed.

## Sources inspected

Exactly four public videos were downloaded at 480p or lower. The public-source search included War Room demo, Gotham War Room, operations command and control, AIPCon/DevCon, developer deskside and product walkthrough. The contact sheets were inspected visually, not inferred from titles.

| Public source | Sampled timestamps | Result |
| --- | --- | --- |
| [Gotham defense decision-making demonstration](https://www.youtube.com/watch?v=rxKghrZU5w8) | 00:00–05:15, every 5 seconds | Stage footage, map, Graph, Workbench and analysis scenes. No identifiable shared room with tasks, owners, members, charts, facets and log. |
| [Gotham embassy evacuation demonstration](https://www.youtube.com/watch?v=NaZmhnj-Q-o) | 00:00–04:05, every 5 seconds | Operational map and evacuation workflows, no identified War Room state. |
| [Gotham Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI) | 00:00–02:51, every 3 seconds | Product montage, maps and collaboration material, no identified standalone War Room. |
| [Multi-domain AI, CDAO at AIPCon 9](https://www.youtube.com/watch?v=yrtDgoqWmgM) | 00:00–10:20, every 10 seconds | Stage/presentation and operational material, not this room application. |

Additional public sources checked:

- [G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf). Native application images on pages 6–15 identify Browser, object views, Chat, Inbox, Slides, Dossier, Graph, Gaia and Video. No War Room figure. The detail owner extracted these native images; this audit downloaded the PDF independently.
- [G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf). No named War Room figure identified by the frame owner.
- [2022 operations white paper](https://www.palantir.com/assets/xrfr7uokpv1b/3A0y10xksgXENvRMNaAsUu/ed8f7f1ed534c0101f64536a85f7297b/Gotham_AI-Enabled_Operations_White_Paper.pdf), downloaded as supplemental material, not a War Room state reference.
- Public Gotham, Europa and defense product pages and exact-name web/image queries. Boardroom describes AI agents and is not War Room. World Monitor, Osiris and third-party dashboard clones are not pltcorp screenshots. Search failures were inconclusive, not treated as proof of absence.
- Public `/docs/gotham/war-room/` paths resolve to the docs 404 page, as independently checked by frame/detail agents. There is no public dialog/menu specification there.
- The local unmodified client registry confirms `operation`, the label `War Room`, icon `gotham-war-room-app` and description “A modern solution for battle management command and control.” It contains no task/member/chart state layout contract. The room API and these controls are our own implementation.

No credentials, private stack or live product instance was used. Temporary media, contact sheets and local screenshots were not committed.

## Complete state inventory

| Surface/state | Before diff | After diff | Local observation / remaining gap |
| --- | --- | --- | --- |
| Room selector menu, active room, New room | N/A | N/A | Opened and captured in Chromium; no corresponding public menu. |
| Charts/Tasks/Log/Objects selected, hovered, keyboard focused | N/A | N/A | Existing Blueprint active styling retained. Added synchronized `aria-pressed` to selected view buttons. |
| Room facet hovered/selected/focused | N/A | N/A | Existing selected fill survives hover. Focus outline was outside the full-width button and clipped by sidebar overflow; inset offset now preserves it inside the rail. |
| Status and task-owner facets selected/toggled/empty rooms | N/A | N/A | Added `aria-pressed` to the shared facet helper; clicking again clears the filter. Switching rooms now clears a previous room's owner filter, avoiding a false empty task state. Unassigned is a distinct owner filter instead of sharing All's empty value, so the facet is not falsely selected and can filter tasks. No source-supported palette change. |
| Expanded/collapsed facet rail | N/A | N/A | Frame owner verifies geometry. |
| Status menu open/selected, owner menu open/selected/All | N/A | N/A | Status, room-switcher and owner items expose checked radio state alongside Blueprint active highlighting. Owner selection and clearing to All are Chromium-tested, with no comparable external state. |
| Members popover, selected tokens, people query/loading/no matches/failure | N/A | N/A | Shared UsersInput/UserPicker behavior; members popover captured. Shared directory components outside this file's ownership. |
| Task owner popover and clear/unassigned state | N/A | N/A | Opened locally; no public task picker reference. |
| Tasks empty, owner-filtered empty, draft add and disabled Add | N/A | N/A | Captured empty pane; existing explanation and disabled blank submission retained. |
| Task completed/reopened/selected/editing/context-menu/drag | N/A | N/A | Flows owner adds task menus, keys and drag. These are local conventions, not footage-derived. |
| Log input focus/blank disabled Log, populated log, no entries | N/A | N/A | Existing controls inspected. An empty log now says No updates, matching the empty-state style used by Tasks and Objects; this is evidence-limited and not copied from a public frame. |
| Donut hover native title, empty No data, timeline No updates | N/A | N/A | Code and local charts audited; no equivalent public chart tooltip or empty image. |
| Objects empty, disabled All in Gaia/Graph, query and result selection | N/A | N/A | Empty pane captured. Shared ObjectSearch now distinguishes loading, no results and recoverable failure; see the round 24 verification below. |
| Object action menu, unlink and drag/drop | N/A | N/A | Flows owner handles menus/drop and behavior; no public matching state. |
| Room actions open, Copy link disabled when empty | N/A | N/A | Opened locally; Copy link now announces success or clipboard denial in a dismissible status rather than failing silently, and clears or ignores stale completions after switching rooms. No real menu frame. |
| Room facet context menu, Copy link | N/A | N/A | Round 22: the facet action now copies the chosen room, announces success or denial with its name when different from the active room, and suppresses late completion after navigation. Tested locally, no corresponding public menu or status capture. |
| Delete confirmation, pending, failure and retry | N/A | N/A | Flows owner adds confirmation and visible errors. Not included in these commits. |
| Rename dialog | N/A | N/A | Flows owner adds it; no reference. |
| New room blank/focused/filled, disabled Create, linked objects/remove | N/A | N/A | Blank dialog captured; no source-supported dimensions/copy claim. Round 22 cancellation now discards title and linked draft objects, so reopening starts blank. Failure still retains the draft for retry. |
| New room pending, duplicate clicks, Escape, failure and retry | N/A | N/A | Fixed: synchronous single-flight guard, pending spinner and interaction lock, visible failure, title/links preserved, real retry succeeds. |
| New room success while an earlier room-list poll is in flight | N/A | N/A | Round 22: a delayed old list response replaced the new room with an empty list, leaving the newly selected room stranded. Successful creation now invalidates polls started before the write. Controlled Chromium test proves failure before the fix and retention after it. |
| Initial rooms loading | N/A | N/A | Fixed: named Loading rooms status instead of unlabelled spinner. |
| Initial rooms failure and Retry loading/recovered | N/A | N/A | Fixed: failure no longer masquerades as an empty room collection. Failed initial read stops background retries until explicit Retry; successful loading enables the existing poll. A failed `?room=` deep link has its own Could not open room state and a pending Retry, rather than showing the unrelated empty collection. |
| Empty collection / No room open | N/A | N/A | Existing New room recovery retained; Chromium verifies it appears only after a successful empty read. |
| Refresh failure and update/save pending/error | N/A | N/A | Fixed room writes: per-room queue serializes later edits behind an in-flight write, stops background polling while edits are unsaved, and surfaces a named alert with Retry on failure without losing the draft. Retry keeps the alert visible with a disabled loading button until the write settles. Refresh failures keep prior data and expose a Retry notice. The flows owner later added revision checks and replay for concurrent edits; see the [flows note](ref-gotham-warroom-flows.md). |
| Tooltips, icon hover and focus states | N/A | N/A | Native chart titles and member avatar titles retained; no invented product-specific tooltip copy. |
| Artifact menus/Open/Move/Save dialogs and shell | N/A | N/A | Shared shell ownership, not changed here. |

## Fixes and verification

Commits `d80e811dd`, `b0d403635` and `175db90ee` implement the scoped loading/create/selection/focus/save fixes. These are local behavior/accessibility corrections, not evidence of visual matching. No guessed menu ordering, color, typography or app layout change was made.

`server/test/gotham-warroom-states.test.ts` mounts the actual Gotham shell, real War Room bundle and production CSS in Chromium. It also accepts `WARROOM_STATES_ORIGIN` for authenticated verification against an isolated running server. It tests delayed GET → 503 → Retry → successful empty list; two create clicks in one JavaScript task → one request, pending input/Cancel/Escape locks → 503 preserves draft → retry creates the room; keyboard focus stays inside the facet rail; facet and view pressed states follow selection; and an edit made during an in-flight PUT queues behind it, surfaces a named Retry alert on 503 without dropping the draft, and clears on retry. Ten tests and 39 assertions pass through the limiter, including deletion during an in-flight save: the late 503 is ignored and never labels the remaining room.

The live verification used `http://127.0.0.1:8954`, isolated database `fossantir_r21_ref_gotham_warroom_look_states`, and `chromium.launch()` at 1280 × 800. Local screenshots covered empty room, New room, room/status menus, members and task-owner popovers, empty Tasks/Objects and focused facet. The create retry performs a real POST against the PostgreSQL-backed room route. This is not a mocked persistence claim.

```sh
WARROOM_STATES_ORIGIN=http://127.0.0.1:8954 \
bun test --timeout 60000 server/test/gotham-warroom-states.test.ts
bunx @biomejs/biome@2.3.6 check --write web/gotham/warroom.tsx web/gotham/warroom.css server/test/gotham-warroom-states.test.ts
```

Biome and `git diff --check` pass. Under the evidence-limited rule, unavailable public states are complete using the adjacent Blueprint conventions already used throughout this app: standard menus, popovers, dialogs, alerts, disabled/loading controls, focus-visible outlines and NonIdealState. N/A is not a 1:1 claim.

## Round 22 revalidation

The renewed exact-name public video query for Gotham War Room and battle-management developer deskside returned Maven content, explainers and third-party World Monitor rather than an identified War Room state. An independent read-only source review also sampled [Demo Day](https://youtu.be/rWafTcJtjP8) at 50:30–51:50 and the [UK defense demo](https://youtu.be/mhwDDPQuUQ0) every 12 seconds; it found presentation and operational/map material, not a named task-owner-member room. The public `/docs/gotham/war-room/` route still redirected to `/docs/404`. G-Cloud 14/15 and public documentation remain without a same-app menu, dialog, selected, focus or loading screenshot. Every registered before/after pixelmatch value in the inventory remains N/A, not 0% or a claimed visual match. This prevents strict 1:1 certification; substituting another product's frame would produce a misleading diff.

Commit `059ba6f5f` fixes the stale-list poll race documented above. `server/test/gotham-warroom-states.test.ts` mounts the actual component and CSS, freezes the poll clock, delays its response across creation and asserts the created room remains open. Before the production change this regression failed with the summary disappearing. Commit `fe9a1c007` adds visible clipboard outcomes for the previously silent facet menu. Commit `4be139dfb` discards the canceled creation draft on reopen while preserving pending locks and failure retry semantics. Its regression failed before the change. Commit `41b3e418d` restores focus to Retry after a repeated initial load failure if focus was lost, without autofocus on the first failure or stealing focus from another control. The keyboard regression failed before the fix. Commit `753cc8bb3` also returns keyboard focus to the deep-linked room Retry on a repeated failure, without stealing focus after a successful open. Commits `5af8c66e6` and `43768b6f7` return focus after repeated background refresh and save failures only when their Retry button initiated the request; pending buttons retain loading feedback. Both regressions failed before the fix. Tests also verify Blueprint dialog focus return after Cancel and that a failed retry does not steal focus moved elsewhere. Commit `640acbd57` also restores Create room focus if a focused submission fails. The scoped suite passes 16 tests and 60 assertions through the test limiter. Explicit Biome 2.3.6 reports only the pre-existing static Objects drag-region diagnostic, already fixed on the flows branch by `6f9ee77e2`. Commit `d3369bc08` exposes the owner's selected radio state consistently with Status and room-switcher menus; checked Unassigned and All are verified. Commit `edd28b8a3` makes deletion-during-save coverage use facet confirmation, compatible with the flows owner's top-menu confirmation change. Commit `1a2837a55` exposes background list failure with a retained-data Retry notice and a disabled pending button, clearing only on successful refresh. Its red-before/green-after test preserves the open room across the 503 and retry. `613955f0c` verifies the same recovery path with an empty room collection. These are tested local state corrections, not public-reference pixel matches.

The isolated server on port 8954 (`fossantir_r22_ref_gotham_warroom_look_states`) passed the final `WARROOM_STATES_ORIGIN=http://127.0.0.1:8954` Chromium run, 16 tests and 60 assertions, including the PostgreSQL-backed creation retry. Both admin username and password must be supplied for bootstrap authentication. The server was stopped by its port, temporary source media are absent, and the assigned database was dropped.

## Round 23

Sources. The renewed queries were "pltcorp gotham war room", "war room battle management", "gotham operation tasks collaboration demo" and "gotham aipcon operations demo". They returned the same four videos as earlier rounds, plus news, interviews and Maven clips. The one new candidate was the public [Foundry 2022 operating system demo](https://www.youtube.com/watch?v=uF-GSj-Exms) (48:59). It was downloaded at 360p and sampled every 45 seconds across the whole video on a contact sheet. It shows Foundry pipeline, ontology, Workshop and Quiver screens, and no shared room with tasks, owners, members and a log. The detail owner found that the exact-name web search now returns a GitHub "War Room: Gotham-style redesign" pull request from an unrelated reimplementation. That is not pltcorp material and was not used. Every before and after pixelmatch value stays N/A. There is still no public same-app frame to register a viewport or crop against, so strict 1:1 cannot be certified.

Local state gaps found and fixed in this round:

| Surface/state | Before diff | After diff | Gap and fix |
| --- | --- | --- | --- |
| Copy link notice (success, denied) | N/A | N/A | Was a bare `div` with a transparent background, no padding and a default dismiss button, so it read as stray text above the content. It is now a compact Blueprint `Callout`, success or warning, with class `gx-wr-notice`. The text is in an `output` and the dismiss cross is minimal and sits at the right edge. `67751c646`. |
| Save failure with Retry | N/A | N/A | Same bare `div`. It is now a compact danger `Callout`, still `role="alert"`, and the Retry ref, loading and focus-return behaviour are unchanged. `67751c646`. |
| Background refresh failure inside a room | N/A | N/A | It is now a compact warning `Callout`. With no room open, the header copy stays a direct `div[role=alert]` child of `.gx-wr-head`, now with class `gx-wr-head-notice`, because the frame owner's 40 px toolbar containment rule targets that selector. `67751c646`. |
| Delete failure after the confirm closes | N/A | N/A | Already a `Callout`. It got the shared `gx-wr-notice` layout so it lines up with the other notices. |
| Initial room list failure | N/A | N/A | Was a plain `<p>` and a Retry button, unlike the Inbox and Chat first-load failures. It is now a danger `Callout` titled "War Room failed to load" with a refresh-icon Retry, capped at 480 px. The repeat-failure focus return is unchanged. `d4c48d308`. |
| New room creation failure | N/A | N/A | Was a plain `<p>` inside the dialog. It is now a compact danger `Callout` above the title field and stays inside the dialog body. Draft retention and Create room focus return are unchanged. `d4c48d308`. |
| Linked object row and log entry hover/focus | N/A | N/A | Both rows open context menus, and object rows are also drag sources and double-click targets. Neither had a hover or keyboard focus cue, unlike the facets and the interactive task table. They now take the facet hover token `--gx-bg-hover` on `:hover` and `:focus-within`. `4c39d87ea`. |

Verification. `server/test/gotham-warroom-states.test.ts` now has 18 tests and 78 assertions, all passing through the limiter. The new notice test checks for two notices at 480 px with a non-transparent fill, each inside the main pane with its action inside the notice. It failed against the previous markup with 0 notices found. The row test hovers, leaves and keyboard-focuses the object row action and the log row. It failed against the previous CSS because the fill stayed transparent. The load and create failure assertions check the danger callout classes, the fill and dialog containment. Against the isolated server on port 8954, with database `fossantir_r23_ref_gotham_warroom_look_states` and `WARROOM_STATES_ORIGIN` set, the suite passed 17 of 17 before the row test was added. A local authenticated screenshot of the stacked save-failure and copy-failure notices was taken for inspection and not committed. Biome 2.3.6 is clean on all three touched files.

Coordination. The frame owner's header focus-scroll handler (`491636359`) and the `.gx-wr-head > [role="alert"]` containment rule both work with this markup, and a pairwise merge of the two branches is clean. Not done in this round: donut arc highlighting when a legend row is hovered. The native SVG `title` tooltip is the only arc hover cue, and adding cross-highlight would be a local convention with no reference behind it.

## Round 23 keyboard exit from open states

The open-state audit found a real keyboard trap on every menu and popover in the app. Pressing Escape and then Tab back to back, with no delay between them, left focus inside Blueprint's overlay focus trap and often left the menu open, so the keyboard was stuck in an invisible overlay. The earlier note from the Dossier work describes the same race and warns that a probe that waits between the two keys reports clean, so each surface was opened and exited 15 to 20 times in a loop.

| Surface | Trapped before | Left open before | After |
| --- | --- | --- | --- |
| Room switcher | 20/20 | 8/20 | 0/20, 0/20 |
| Status menu | 20/20 | 11/20 | 0/20, 0/20 |
| Owner filter menu | 20/20 | 10/20 | 0/20, 0/20 |
| Room actions menu | 20/20 | 17/20 | 0/20, 0/20 |
| Room members popover | 20/20 | 0/20 | 0/20, 0/20 |
| Task owner popover | 20/20 | 3/20 | 0/20, 0/20 |
| Object row share menu | 20/20 | 7/20 | 0/20, 0/20 |
| Room facet context menu | 15/15 | 4/15 | 0/15, 0/15 |
| Task row context menu | 15/15 | 1/15 | 0/15, 0/15 |
| Log row context menu | 15/15 | 6/15 | 0/15, 0/15 |
| Object row context menu | 15/15 | 5/15 | 0/15, 0/15 |

The fix reuses the shared `useMenuExit` helper in `web/gotham/menu-exit.ts`, which Workbench already uses, rather than inventing a second mechanism. `d7ab556c1` spreads it on the four toolbar popovers. `8d0a07cfb` covers the members popover, the task owner popover and the object row share menu. Members and task owner also needed a controlled `isOpen` and a document-level Escape listener, because their `UsersInput` and `UserPicker` overlays consume Escape before the exit handler sees it and the popover has no menu to hold focus. `cfd62b753` covers the four context menus; the three row menus also needed `tabIndex={-1}` and an `onContextMenu` that focuses the row, because a right click leaves focus on `body` and the helper then has no trigger to hand focus back to. A scoped `:focus:not(:focus-visible)` rule keeps that programmatic focus from drawing an outline. The last commit folds the frame owner's overflow modifiers into the same `popoverProps` objects, since a duplicate `popoverProps` key silently drops one of the two.

Two regressions in `server/test/gotham-warroom-states.test.ts` press Escape and Tab back to back in a loop and assert zero trapped and zero stuck for each surface. Both fail against the previous code and pass after, and each was run three times to confirm it is not flaky. The combined states and flows run is 34 tests and 135 assertions. This is a local keyboard defect, not a footage match, and every pixel row in the inventory above stays N/A.

## Round 23 dialog focus return

Opening New room or Rename room from the Room actions menu and closing it with Escape left focus on `document.body`. Blueprint's `shouldReturnFocusOnClose` cannot help here: the menu that held the trigger is already unmounted when the dialog records its last active element, so there is nothing to return to. A document-level `focusin` tracker now remembers the last focused element outside any `.bp6-portal`, and both dialogs call a shared `onClosed` handler that refocuses it, but only when focus has been left on `body` or inside a portal, so focus the user moved elsewhere while the dialog was open is not stolen. `ca43e3c1b`, red before and green after, including the do-not-steal case.

While probing this, the delete confirmation was found not to close on Escape. That is Blueprint's `Alert` default, `canEscapeKeyCancel` is false, and Chat's delete confirmations behave the same way, so a destructive confirm needs an explicit Cancel across the whole app. It was left alone rather than diverging from the other apps on no evidence.

## Round 23 keyboard-opened task menu

The flows branch adds Shift+F10 and the ContextMenu key on the picked task row (`0a7c4c2bd`). It dispatches a native `contextmenu` event on the row, so it reaches the same `ContextMenu` that carries the exit-focus props from this branch. In a detached merge of the two branches there were no conflicts, and a loop of 15 Shift+F10, Escape, Tab cycles left zero trapped and zero stuck menus, on three separate runs. The test lives only in that detached merge, because it needs the flows handler and would fail on this branch alone.

## Left alone: shared object search

`ObjectSearch` in `web/gotham/object-search.tsx` feeds the Objects pane and the New room dialog here, and is also used by other Gotham apps. It shows nothing while a query is in flight, when it returns no objects, or when the request fails, so those cases are indistinguishable from not having typed enough. A loading, no-match and failure row would be a sensible addition, but it changes the other apps' behaviour too, so it needs its owner and a shared test rather than a War Room-only edit. No public frame shows any of these states.

## Round 23 keyboard access to log and object rows

The flows owner asked for keyboard access to the log and object row menus and handed the row tags over, since tab order and focus rings are state surfaces. Both rows now have `tabIndex={0}` and a shared `openRowMenu` key handler. Shift+F10 and the ContextMenu key open the row's existing context menu at the row, but only when the row itself has focus, so the object row's share button keeps its own behaviour. A `:focus-visible` outline inset by 2 px, matching the facet buttons, shows keyboard focus, while the earlier `:focus:not(:focus-visible)` rule still hides the ring on mouse focus. Task rows stay `tabIndex={-1}` because they already have keyboard selection through the table handler. The test tabs from the neighbouring control to each row, checks the visible focus ring, then opens the menu with Shift+F10 and with the ContextMenu key. It also presses Escape and Tab back to back 10 times per row and requires zero trapped and zero stuck menus. It failed on the previous code (`tabindex` was "-1") and passes on two runs. The combined states and flows run is 36 tests and 146 assertions. `fc9e1d3cb`. Evidence-limited: there is no public frame, so the pixel score is N/A.

## Round 24 revalidation and state fixes

Sources. Renewed public searches across G-Cloud 14, G-Cloud 15, the 2022 operations white paper, `/docs/gotham/war-room/` (still redirecting to `/docs/404`), and exact YouTube/web/image queries for Gotham War Room tasks, owners, members, charts, facets and log confirmed that no identifiable public War Room frame exists. All before and after pixelmatch values across the state inventory remain N/A, not 0% and not a claim of visual parity.

Shared `ObjectSearch` async states (`387ae2753`, `8f24a4069`) landed in the codebase and are verified inside War Room's Objects pane (`Loading`, `No matching objects`, and `Could not search objects` with Retry).

Four additional non-default state defects in `web/gotham/warroom.tsx` were reproduced red-first in Chromium and fixed in `aaa14011f`:

| Surface/state | Before diff | After diff | Gap and fix |
| --- | --- | --- | --- |
| Delete room confirmation `Alert` focus return | N/A | N/A | After `e35ef0144` enabled `canEscapeKeyCancel` on the delete `Alert`, opening Delete room from the Room actions or facet context menu and canceling with Escape or Cancel dropped keyboard focus to `document.body`, because the menu trigger had already unmounted before `Alert` captured its focus snapshot. Added `onClosed={returnDialogFocus}` on `<Alert>` so focus returns to the invoking trigger (Room actions button or room facet), matching the New room and Rename room dialogs. |
| IME composition `Enter` in New room, Rename room and inline task rename | N/A | N/A | Pressing `Enter` while an IME composition was active (`event.isComposing` or legacy `keyCode === 229`) prematurely submitted the New room dialog, the Rename room dialog, and the inline task rename editor. Added a shared `composing(e.nativeEvent)` guard before handling `Enter` on all three inputs. |
| Empty-state `Clear filter` focus retention (status-filtered rooms and owner-filtered tasks) | N/A | N/A | Activating `Clear filter` via keyboard in the status-filtered empty room rail (`.gx-wr-side .gx-wr-none`) or the owner-filtered empty task table (`.gx-wr-main .gx-wr-none`) unmounted the `Clear filter` button and dropped focus to `document.body`. Clearing the status filter now moves focus to the active status facet button (`selectedStatus` ref), and clearing the owner filter moves focus to the toolbar `Owner:` filter button (`ownerFilter` ref, falling back to `addInput`). |
| Browser `popstate` room sync and transient state dismissal | N/A | N/A | Switching rooms updates `?room=<id>` in the URL, and `useArtifactFile` listens to `popstate`, but `WarRoom` itself only read `?room=` on initial mount and left transient dialogs, alerts, popovers and inline editing open across browser back/forward navigation. Added a `popstate` listener that syncs `active` (and clears `missingRoom`) from `?room=` and dismisses non-pending New room, Rename room, Delete confirmation, member/owner popovers and inline task editing. |

Verification. Each of the new and updated regressions in `server/test/gotham-warroom-states.test.ts` failed against the prior code and passed after `aaa14011f` via `bun test --timeout 60000`. Pairwise `git merge-tree --write-tree` checks against `r24/ref-gotham-warroom-look-frame`, `r24/ref-gotham-warroom-look-detail`, and `r24/ref-gotham-warroom-flows` are all zero-conflict. Biome 2.3.6 and `git diff --check` pass cleanly.


## Round 25 tooltips on icon-only buttons

Sources. The public `/docs/gotham/war-room/overview/` route still redirects to `/docs/404`. `yt-dlp` is no longer installed on this host, so no new video could be pulled. The four videos and the G-Cloud 14/15 documents above remain the full public set, and none of them shows a War Room frame. Every before and after pixelmatch value stays N/A.

| Surface/state | Before diff | After diff | Gap and fix |
| --- | --- | --- | --- |
| Hover on icon-only buttons (Room actions, Collapse/Expand facets, task Complete/Reopen, task Delete, Clear owner filter, linked object Open and Remove, Dismiss notice) | N/A | N/A | These buttons had only an `aria-label`, so hovering gave no visible name. Chat, Inbox, Graph and Explorer use a Blueprint `Tooltip` for the same controls. A local `Tip` wrapper now renders a compact top `Tooltip` with a 400 ms delay that does not open on keyboard focus, which is the Chat convention. The tooltip portal has class `gx-wr-tip` with `pointer-events: none`, because the Collapse facets tooltip otherwise sits over the toolbar view buttons while it fades and swallows the next click. `className` still passes through to the `Button`, so the frame owner's absolutely positioned `.gx-wr-collapse` is unchanged. `1bd4ef1d7`. |

Verification. The new test `icon-only buttons show a delayed tooltip on hover but not on keyboard focus` in `server/test/gotham-warroom-states.test.ts` checks four things. Focusing Room actions shows no tooltip. Hovering Room actions, Collapse facets, Complete Alpha and Delete Alpha shows each tooltip with a filled background and no pointer events. Clicking through to delete a task still works. The tooltip goes away when the pointer leaves. Through the limiter it failed first on the interception (the view-tab click timed out behind the tooltip), then passed after the portal rule. The combined run of states, detail and toggle-once gave 30 passing and 3 failing at host load above 400. All three failing tests (`room writes serialize newer edits…`, `a deleted room ignores a late failed save`, `members, task owner and object popovers close on escape then tab`) also fail on the previous commit with the original `warroom.tsx` and `warroom.css` copied back in. The escape-then-tab case fails on a different surface each run (objectMenu once, members twice), and it fails on its 2 s close wait rather than on trapped focus. That points to host load, not a regression, and it is recorded here rather than weakened.

| Surface/state | Before diff | After diff | Gap and fix |
| --- | --- | --- | --- |
| Objects pane drop failure (dropped Dossier link whose object fails to load) | N/A | N/A | `dropObject` swallowed the lookup error, so a drop of a deleted or inaccessible object did nothing, with no feedback. It now shows the shared compact warning notice "Could not link the dropped object. It may have been deleted or you may not have access." and writes nothing. It uses `copyVersion`, so switching rooms before the lookup settles clears the notice or suppresses it. `a678581ce`. The new test `a dropped object that cannot be loaded reports a warning and links nothing` 404s the object lookup, then checks the warning intent, that no room PUT was sent and that Dismiss works. It failed on the previous code (no notice in 10 s) and passes after the fix. |

## Round 26 copy-notice dismissal focus

Sources. On 2026-12-05 the public War Room overview URL still redirected to `/docs/404`. Exact video queries for `pltcorp gotham war room demo` and operation tasks, owners and members returned the already reviewed defense, evacuation and Europa videos plus unrelated Maven and third-party material. None identifies this app or shows its notice state. The before and after product pixelmatch values are therefore N/A, not 0% and not a visual-parity claim.

A keyboard user could open Room actions, choose Copy link, tab to the success or failure notice and activate **Dismiss notice**, after which the focused button unmounted and focus fell to `document.body`. The copy helper now remembers the invoking control, and keyboard dismissal returns focus there when it is still connected. Pointer dismissal does not move focus. The focused regression in `server/test/gotham-warroom-states.test.ts` fails against the prior implementation and passes after the fix through the test limiter (1 test, 1 assertion).

The same notice is also used when keyboard **Assign to me** fails, but that path bypassed the copy helper and initially had no return target. It now records the focused task row before awaiting the current-user request. Keyboard dismissal returns to that row, while pointer dismissal remains unchanged. Its focused regression also passes through the limiter (1 test, 1 assertion). The shared cross now says **Dismiss notice**, rather than inaccurately saying **Dismiss copy notice** for assignment and drop failures.

The read-only public header disabled the members `Popover` but left its trigger Button exposed as enabled. Task owner popovers did the same. The visible **Room members** and task owner controls now expose disabled state matching their behavior. Read-only log and object rows also retained `tabIndex=0` even though their context menus and object double-click were disabled; they now leave the sequential tab order. The production-shell read-only regression passes with 21 assertions across 320, 768 and 1280 px viewports. These states also have no public same-app frame, so their product diffs are N/A.

A failed room deletion kept the confirmation open with retry enabled, but its visible error Callout had no alert role, unlike the app's other asynchronous errors. It now announces `Could not delete the room. Try again.` as an alert. The focused regression passes with 2 assertions that the Alert stays open and the confirm action becomes available for retry. Its product diff is N/A.

In forced-colors mode, the selected view tab and selected facet lost their fill and became indistinguishable from inactive neighbors. Selected `[aria-pressed=true]` controls now get an inset 2 px `Highlight` outline. The light and dark forced-colors regression passes with 20 assertions and verifies inactive neighbors remain unoutlined. This accessibility state has no public same-app frame, so its product diff is N/A. Biome 2.3.6 and `git diff --check` pass on the touched files.

## Round 27: composing Escape and reduced-motion feedback

The [public War Room overview](https://www.palantir.com/docs/gotham/war-room/overview/) still renders the `/docs/404` page. Renewed exact-name image searches found no results; the video query combining Gotham War Room, tasks and demo surfaced Maven and general coverage rather than the room. No new video was downloaded. The timestamped exclusions above still apply. The state inventory is evidence-limited under operator decision #80162: there is no like-for-like crop, so every product pixelmatch result remains N/A before and after. Existing Blueprint styling is retained.

| State | Before / after pixelmatch | Local gap and fix |
| --- | --- | --- |
| New room and Rename room during text composition | N/A / N/A | Escape could dismiss the dialog instead of canceling composition, losing the draft. A capture listener scoped to these dialogs now leaves composing Escape to the input method without closing the overlay. Ordinary Escape still closes it. `e0ee82f00d`. |
| Room facets, linked objects and log rows under reduced motion | N/A / N/A | Background feedback still animated for 120 ms. With reduced motion enabled, the same hover and focus colors now appear immediately. Default motion is unchanged, and this rule does not affect facet-pane resizing. `cf846754bc`. |
| Populated Tasks owner chip cleared with Enter | N/A / N/A | The Clear owner filter button unmounted on keyboard activation and dropped focus to `body`, while the empty-list Clear filter already retained focus. Keyboard activation now focuses the surviving Owner: All toolbar control before clearing, without opening its menu. Pointer activation does not steal focus. The red-before/green-after regression and both empty-list Clear filter neighbors pass together (3 tests, 11 assertions). `04af8b217c`. |
| Delayed Assign to me failure after room switch | N/A / N/A | A failed lookup started in one room could show its warning in another. The notice now checks the existing room-change version before appearing. A controlled delayed lookup failed before the fix and passed after, and the source-room assignment regression still passes. `fb188824f3`. |
| Member and task-owner directory popovers during text composition | N/A / N/A | Composing Escape closed these nested overlays and discarded the typed query. The War Room Escape listener now preserves composing events in its own directory popovers, with legacy keyCode 229 included. Plain Escape still closes. Red-before/green-after test 1/8; neighboring popover and dialog exit tests together 3/19 green. `35daa82b37`. |

The dialog regression checks modern and legacy composition events, retained drafts after the Blueprint exit interval, and plain Escape on both dialogs. The mounted dialog and nearby popover/history checks passed (4 tests, 19 assertions). The dialog Enter and Escape checks also passed with the authenticated local shell on port 8954 (2 tests, 14 assertions, routed room fixtures, no stub calls). The production-CSS motion and forced-colors checks passed together (2 tests, 31 assertions). Both fixes were reproduced before the change. Biome reported only the existing tooltip specificity warning in the stylesheet. A final complete mounted run of the state, reduced-motion and forced-colors suites passed 40 tests and 183 assertions through `slot.sh`, spanning room loading, retries, selected states, menus and popovers, dialog states, hover, focus, notices and drag. Final live-shell checks of delayed assignment failure, owner-chip focus and directory composition passed 3 tests and 13 assertions with routed room fixtures and no stubs. All three sibling merge checks passed; the private server, database and scratch files were removed.
