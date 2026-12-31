# Gaia live tracks: non-default states

## Unmatched surface inventory after reopening

No surface below has a public same-state Gaia track frame, so none can carry a pixel score. Repeated searches across rounds 20 to 23, covering YouTube, pltcorp's public Gotham and Foundry Map documentation, the public procurement PDFs and image search, found no live-track list, card, badge, action menu, task dialog or async state.

Each row is therefore closed as evidence-limited: its appearance and behaviour are matched to the Blueprint conventions of the referenced Gaia surfaces beside it in the same app, which are listed in the convention table further down, and verified in mounted Chromium against the real Blueprint and gotham stylesheets with the shipped fonts. N/A means a reference is absent, not that a difference is zero. No row carries a pixel score, because no row has a public frame to score against. The light Map Shape dialog comparison recorded further down is a diagnostic against a different app and is deliberately not used as any row's number.

| Screen, pane, menu or state | Before pixelmatch | After pixelmatch | Reference status |
| --- | --- | --- | --- |
| Initial loading aside and spinner | N/A | N/A | Evidence-limited: no public loading frame; Blueprint Spinner, reduced motion honoured (`fe2a91839`) |
| No source / empty aside and add-layer button | N/A | N/A | No public track-list empty frame |
| Filtered-empty search and My objects state | N/A | N/A | No public filtered track-list frame; Clear filters focus return verified in mounted panel (`3c4d2fbb`) |
| Feed failure and retry state, with or without retained cards | N/A | N/A | Evidence-limited: no public failed-feed frame; retained-card notice tested; background refresh no longer reflows the list (`517347c3e`) |
| Hovered track card and action buttons | N/A | N/A | Evidence-limited: card is our adaptation; hover tint and disabled action verified against adjacent Gaia tree hover |
| Focused card action and search input | N/A | N/A | No public keyboard-focus track frame |
| Selected / followed card and stop-follow action | N/A | N/A | Evidence-limited: no public followed-card frame; forced-colors selected card and active button outlines preserved (`66ec88211`) |
| Live / stale badge and missing update time | N/A | N/A | No public comparable freshness badge |
| My objects enabled, disabled, saved and failed notice | N/A | N/A | Evidence-limited: load failure retry (`7ab7d7b8`), save focus return (`44fd740fc`), confirmation expiry (`a29ec8fa1`) |
| Open More actions popover and context menu | N/A | N/A | Evidence-limited: no same-state Gaia reference; open trigger active (`1d90723ea`), Escape-then-Tab/Shift+Tab, direct Tab/Shift+Tab, and `popstate` dismissal fixed (`7f0d8a391`, `d6ea5d5d7`) |
| Focused, hovered and disabled action menu items | N/A | N/A | Public menu image does not show keyboard or disabled-item state |
| Native browser title tooltips | N/A | N/A | No public track tooltip image |
| Assign task dialog: initial and input focus | N/A | N/A | Evidence-limited: no public frame of this dialog exists. The light Foundry Map Shape dialog is a different app, theme and field set, so it is not a reference for this surface; its 89.30% to 89.48% comparison is kept below as a diagnostic only and is not a score for this row. Initial Task focus, IME composition guard, and idle `popstate` dismissal verified (`365eb5ce3`) |
| Assignee popover: search, results, empty, selected and clear | N/A | N/A | No public track assignee-picker frame; empty/search/clear verified and stale query results fixed in `7c417d088` |
| Assign task invalid / disabled submit | N/A | N/A | No public comparable task validation state |
| Assign task pending / locked dismissal | N/A | N/A | No public pending task frame |
| Assign task failure / retry | N/A | N/A | Evidence-limited: no public failed task frame; alert now uses the Gaia error colour (`cd56c128a`) |
| Task assigned footer notice | N/A | N/A | Evidence-limited: no public completion frame; expires after 4s like `gaia.tsx` copyNotice (`a29ec8fa1`) |
| Show-more / long-list scrolled aside | N/A | N/A | No public track list pagination state; flow fix `c703cf556` focuses newly revealed action on intermediate and last page |
| Closed aside, reopen, narrow viewport | N/A | N/A | Frame owner audits; no exact civilian tracks reference |

N/A means the relevant reference is absent, not zero difference. The only previously recorded numerical check was an unrelated baseline map comparison (85.86%); it does not close any row in this inventory. Generic Map menu/dialog proxy comparisons will be recorded separately without calling them literal track matches.

## Scope and evidence limits

This review covers loading, empty, filtered-empty, failure, hover, action focus and following states for a civilian live-tracks panel. The original `web/gotham/gaia-panels.tsx` had filter and board panels but no tracks panel. The requested delivery-van, crew and vessel card design is an original adaptation, not an exact reproduction established by footage.

The frame, card and flow owners implement the surrounding panel, selection, actions and task dialog separately. `TrackPanelState` is imported by the flow owner's assembled panel. No source assets are committed.

## Public sources inspected

- [FDSE Demo: Live Transit Monitoring with Foundry & AIP](https://www.youtube.com/watch?v=2RDoF4y3u_c), downloaded at its available 1108 × 720 resolution. At 01:45 the civilian map shows a left source/route list and a right selected-bus properties pane. At 02:30 and 03:00 the selected object remains beside the map, with small source cards, a text search and muted secondary metadata. These frames support adjacent map/list/detail context. They do not show track empty states, a track action popover, focus rings, a stale badge or a task dialog. This is a Foundry application, not evidence of exact Gaia styling.
- [pltcorp Gotham public overview](https://www.palantir.com/platforms/gotham/), retrieved without credentials. The overview describes near-real-time information in a single view. It does not document the requested state styling or freshness threshold.
- [pltcorp Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8), sampled in a 20-second contact sheet. Rejected as an implementation reference because its scenario is outside this civilian scope. No content or labels were copied.

Searches also used Gaia live tracks, developer deskside, product walkthrough, AIPCon and DevCon terms. Only two videos were downloaded. No instance or stack was opened.

## Changes

| Gap | Result |
| --- | --- |
| An initial empty list could be mistaken for a completed load | Added a spinner, “Loading tracks”, progress announcement and busy state |
| A completed empty feed had no explanation | Added “No tracks to show”, point-layer guidance and an optional “Add live layer” action |
| Search/filter exclusion was indistinguishable from missing data | Added “No matching tracks” and a “Clear filters” action |
| Failure could appear as empty data | Added a separate alert with the supplied error and an optional retry action; error takes precedence over loading |
| Keyboard recovery action lacked deliberate focus styling | Added a visible outline scoped to panel buttons and inputs |
| Cards did not distinguish hover, action focus or map following | Added hover background, focus-within outline and a blue following background/rail, coordinated with the flow owner's following wrapper |

Implementation: `web/gotham/gaia-track-states.tsx` and its standalone CSS. The component receives callbacks rather than inventing feeds or persistence. Unavailable callbacks do not produce dead buttons. CSS uses the existing dark-panel palette and compact type scale; these choices are an adaptation, not a measured state match.

## Browser and pixel comparison

A private local database and server on port 8942 were used. Playwright Chromium opened `/workspace/gaiaHomeApp` after local authentication. It then rendered the real state component and Blueprint styles in a browser-only preview, on the same localhost origin, to exercise otherwise unavailable states independently of feed availability. The preview was not added as a production route.

Chromium verified loading, empty, filtered-empty and error displays; clicking retry and add-layer invoked the supplied callbacks; Enter on the focused clear-filter button returned to the unfiltered state. Computed styles verified the 2px action focus outline, card hover background, focus-within outline and following background against the agreed card/wrapper class contract. Screenshots were inspected at 1920 × 1080. These interaction styles are original dark-theme adaptations. No public card, popover or task-dialog pixel parity is claimed by this verification.

For the requested numerical check, a 02:30 transit frame was compared with the baseline Gaia screenshot resized to 1108 × 720 using pixelmatch at threshold 0.1. Side-by-side, 50% overlay and diff images were generated and inspected locally. **Before: 85.86% different pixels. After: 85.86% for the unchanged baseline map screen.** This is not a state-parity score: the footage is a different application, has a different map extent and data, and does not contain any of the four implemented states. Reducing that percentage would require changing the map/frame outside this task and would not establish correctness. No before/after percentage for an actual empty/loading/error reference can honestly be supplied without such a public reference.

## Extended public imagery audit

After the operator requested further visual investigation, the following additional public sources were downloaded and inspected:

- [G-Cloud 14 service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), printed page 14. The caption explicitly identifies a civilian missing-person location example. Embedded image xref 105 is 1153 × 591. Its sidebar is a map layer list, not moving-object cards. It supports the Gaia dark application chrome but does not expose a comparable track loading, failure, action menu or tooltip state. The dated PDF is not proof that the screenshot's UI was first produced in 2024.
- [Public Map getting started](https://www.palantir.com/docs/foundry/map/getting-started/), including `navigation-bar-map.png` and `toolbar-draw-button.png`. The latter highlights a drawing toolbar control. No track action tooltip is shown, so a new tooltip design was not invented from it.
- [Public Map visualize tracks](https://www.palantir.com/docs/foundry/map/visualize-tracks/), including `styling-tracks.png`, `styling-track-breadcrumbs.png`, `track-breadcrumb_add-geometry.png` and `timeline_track-breadcrumbs.png`. These show civilian vessel geometry, breadcrumb styling controls and timeline visualization. The sharp breadcrumb frame is 3344 × 1572 and shows an open layer styling editor with a selected sidebar tab, labeled fields and a slider. It is a layer-editing state, not an object action menu or live-track list, so reproducing its controls in our card would be misleading.

The [Vancouver vessel movements animation](https://www.palantir.com/docs/resources/foundry/announcements/vancouver-vessel-movements-map.gif?width=720) from the November 2022 release notes decodes to 1400 × 788 and runs 21.1 seconds. A three-second contact sheet and native frames at 00:00, 00:07, 00:14 and 00:20 show vessel icons and trails, a light Map layer sidebar and timeline playback. No live-track card list, action menu, task dialog, loading or failure state appears. This supplies movement evidence, not a same-state pixelmatch target; the inventory scores are unchanged. Two further public candidates were excluded by teammates: Europa `ship_detection_PM` (18 seconds) is FMV/image detection, and Crozdesk screenshot 907 (900 × 600) is a legacy Gaia Selection/Race Details view rather than a live-track list or action state. No access challenge was bypassed.

The image-rich public PDF and docs library were shared/reinforced on the swarm board, with native image extraction details. Relevant findings by other agents were acknowledged. Search attempts through the web search tool returned errors; YouTube searches primarily returned unsuitable scenarios. No additional video was downloaded during this pass.

A renewed search found [Frontend Engineering: Redefining Real-Time Map Collaboration](https://blog.palantir.com/frontend-engineering-at-palantir-redefining-real-time-map-collaboration-8845ebb928d1), dated June 2026. The indexed snippet describes following another user's cursor, pan, zoom and selection, not following a moving vehicle. Public curl returned HTTP 403 with a challenge; it was not bypassed and no article imagery was inspected or used as evidence. No comparable state source was established.

The flow owner confirmed public Map documentation distinguishes centering a selection from ongoing follow. They retained existing action titles rather than adding speculative tooltips. No additional card-state pixel comparison is claimed: none of these sharper sources depicts the same card state, and diffing a styling editor against an empty track list would not yield a meaningful match target. The extended review therefore adds evidence and exclusions rather than unsupported visual changes.

## Menu and task-dialog state pass

A further operator-requested pass inspected the public Map selection and action pages, specifically `actions-right-click-menu.png` and `actions-dialog.png`. The former shows a light-mode contextual action list over a map; the latter shows a Shape action dialog with stacked form fields and a Cancel/Submit footer. These establish the action-menu-to-parameter-dialog flow, not the exact dark live-track labels or dimensions. The action-menu screenshot is 647 × 547 including map background; comparing it pixel-for-pixel to our differently positioned menu would measure the surrounding map, theme and item count rather than a shared state. The flow owner separately owns that diagnostic.

The actual flow owner's task dialog and Blueprint action menu were built and rendered in Chromium at 1365 × 768 with our app CSS. In the reopened pass, the public `actions-dialog.png` was 812 × 588 and our native dialog was 501 × 294. We resampled the dialog to the reference dimensions using nearest-neighbor and compared with pixelmatch threshold 0.1. A reproducible rerun using the pre-autofocus dialog from `c1f6f3cb` measured **89.30% before**; the focused current dialog measured **89.48% after**. The after proxy is slightly worse because the required focus outline has no equivalent in the unfocused public screenshot, not because a shared layout diverged. Runtime font loading was not asserted in this historical preview capture; these values are diagnostic only and must not be treated as production-font measurements. The behavior fixtures likewise do not establish typography parity. The half-opacity overlay and diff were inspected locally. `scripts/apps/compare-gaia-track-task-dialog.ts` (`2f1b86b78`) makes this proxy calculation reproducible from caller-supplied reference/before/after PNGs, writes optional scaled/diff diagnostics, validates the fixed 812 × 588 reference, and labels the result non-parity. Two synthetic CLI tests pass with 15 assertions; no source image is committed. Follow-up `750d8a22f` validates both image inputs before writing diagnostics, reports corrupt PNGs cleanly, and skips the optional-package synthetic case when tools are absent. `58afe800b` also refuses fixed-output collisions with an input or existing PNG and uses exclusive writes, so comparisons cannot replace source images or prior evidence. Follow-up `0eb48eeee` rejects dangling output symlinks during preflight instead of leaving a partial earlier output. Two CLI tests originally passed with 25 assertions. `acabea4f7` adds rollback of fresh outputs after a post-preflight collision, preserving the competing file; the deterministic regression passes with 31 assertions across two tests. Follow-up `3bf16914b` moves collision injection into a temporary test script only; production comparator has no test-failure environment hook. `344792c7a` records output file identity and skips rollback if another process has already replaced a generated path. This is best-effort only: the identity check and unlink are not atomic. The flow owner integrated the symlink guard as `656950e2d` and rollback as `2ea42c43f`; the composed suite passes 58 tests/378 assertions across 26 files with Biome clean after the styled context-menu fixture was integrated. The flow owner integrated `3bf16914b`; comparator tests pass 2/31. Dominant mismatches are light versus dark theme, object-specific field count, typography and surrounding shape data. This is deliberately labeled a proxy diagnostic, not literal Gaia task-dialog parity. Both open-state screenshots were inspected. This uncovered a concrete keyboard gap: the task dialog initially focused its container instead of the task input. `fce90072` adds task-input autofocus. A committed Chromium regression in `server/test/gotham-track-dialog-focus.test.ts` asserts initial input focus, immediate keyboard typing and disabled submission while an assignee is missing. This is a behavior fix, not a speculative screenshot-derived theme change.

The flow owner separately reproduced and fixed the More actions menu's missing initial item focus and keyboard navigation. Their regression covers enabled-item focus, Arrow/Home/End navigation that skips disabled items, and Escape returning focus to the trigger. No overlapping edits were made to their menu implementation or the detail owner's footer sizing.

## Pending, failure and retry dialog pass

The next operator-requested bug audit exercised a delayed task request, a failed response and a successful retry. Two concrete defects were found in the pending dialog: its assignee picker remained editable after submission, and the close X stayed visible even though its handler silently refused to close. `f9cdf160` wraps the fields in a disabled fieldset and explicitly hides the close button and disables Escape/outside dismissal while busy. Task values remain intact after failure and controls re-enable for retry.

`server/test/gotham-track-dialog-focus.test.ts` now runs two real Chromium tests with 15 assertions, including empty assignee search, selecting, clearing, reselecting and submit gating (`895f9dce`), plus the accessible Assignee combobox name with unchanged Search people placeholder (`c6a18a0f`). The flow owner integrated the picker regression as `6b633c01` and the accessible-name fix as `509a8788`, confirming both tests pass with Biome clean. The second routes a delayed first request to HTTP 500, verifies the locked fields and dismissal state, checks retained task text and restored close button, then retries successfully. No live remote service or source data is used. The flow owner integrated `f9cdf160` and confirmed combined validation: 12 tests passed, 116 assertions. No changes to their menu or membership-write work were made.

## Official Gaia live-feed reference and retained cards

[Add Ontology data to Gaia](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/) documents a Historic search / Live feed choice. Its native 2788 × 1442 `gaia-map-geotemporal-series-sync.png` shows civilian flight paths, the map layers list and a selected flight object pane. The other inspected images, `configure-geotemporal-series-sync.png` and `search-for-foundry-object-in-gaia.png`, show feed configuration and object search, not an assignee picker or a live-track card state. These are closer product references than the Shape dialog but do not provide a comparable crop for any of the unresolved card, empty, loading, error or dialog rows. The strict under-2% gate is not met.

The reopened audit found that when a refresh fails but earlier positions are still available, the assembled panel's empty-only state condition hides the failure and retry. Commit `2cfb8e50` adds a separate `TrackFeedNotice` for retained cards. It distinguishes refreshing from a failed refresh, identifies retained positions, and disables retry while one is pending. The flow owner owns the composition change above the cards. The two additional state tests cover the notice, retry availability, pending status and omission after recovery. Real Chromium regression `c9958abc` verifies that retained cards remain visible through failure and pending retry, and that success clears the notice. The flow owner integrated the notice and added a panel-level regression. Feed Retry success also restores Search focus if its button disappears; a repeated failure clears the pending restoration, and a held-response regression confirms another connected control keeps focus. Their composed suite passes 59 tests/388 assertions across 27 files. An additional bug remained when there were no retained cards: retry stayed clickable with `loading + error`. Commit `c6afad9c` disables duplicate retry and announces the pending attempt in this empty-error state. The flow owner also fixed pending propagation in `b56f1fba`: during retries, the live-data hook retains the previous result and exposes `loading: true`, and Gaia passes that status to the panel. The flow owner reports 28 scoped tests passing with 191 assertions. A subsequent live-data audit found non-2xx HTTP responses replacing retained positions with empty features. The flow owner fixed this in `976d7c67`: a Chromium test covers successful feed → HTTP 503 retaining stale cards/error → pending retry retaining cards → success replacing positions. TrackFeedNotice receives the error while cards remain. These are behavior fixes, not visual matches to footage.

## My objects preference failure

The preferences loader previously showed “Could not load my objects” while leaving bookmark controls disabled for the remainder of the mount. A recoverable `TrackPrefsNotice` (`7ab7d7b8`) now provides an optional retry action, disabled during the retry, with a pending announcement. The flow owner integrated async preference loading and composition in `1befabb3`; a Chromium test verifies initial GET 503, pending retry, successful GET, and working My objects filtering. Follow-up `5a9021c3e` restores Search tracks focus when the retry control unmounts after success while preserving newer connected focus; a held-response test focuses Close before completion and confirms it is not stolen (one test/17 assertions). Its tests verify alert copy, available/absent retry, disabled pending state and busy status. No public reference depicts this preference failure, so its before/after pixel scores remain N/A.

## Closing the task dialog

A mounted keyboard regression (`012dcc7c`) reproduced focus falling to BODY after Cancel. The parent immediately unmounts the dialog, so Blueprint's deferred onClosed return-focus callback never runs. The dialog now captures the original invoking element and returns focus on unmount when that element is still connected. The regression covers Cancel and Escape. A reopened audit also reproduced the deferred restoration stealing focus when the parent deliberately focused another connected action during close. Restoration now only runs when focus is still on the document body/root; the mounted StrictMode regression covers both restoration and preservation of newer focus. Three dialog tests pass with 23 assertions. The close-focus regression also verifies React StrictMode replay does not move initial Task focus back to its trigger (`f83936c8`); no additional production change was needed. The flow owner integrated it as `0b84ef41` and reports a combined 34 tests / 245 assertions, including production pane close focus and preference retry. No public same-state dialog-close frame exists, so this is a behavior repair with N/A visual percentages.

## Assignee search query changes

Changing a selected assignee also revealed an Enter hazard: with no matches, Enter in the expanded picker submitted the task using the previously selected person. The form now prevents native form submission from expanded-combobox Enter without blocking Blueprint's keyup selection. Mounted Chromium covers empty results, a held pending query, selecting a new result with ArrowDown/Enter, and subsequent explicit submission/retries using the new person ID. The empty-state assertion fails before and passes after; three dialog tests pass with 36 assertions. Public picker-state imagery is absent, so no pixel parity is claimed.

Failed keyboard submission previously left focus on Blueprint's overlay start focus trap instead of a usable retry control. After a failed request, the dialog now focuses the re-enabled Assign task only when focus is on BODY or its own start trap, preserving newer connected focus. Chromium verifies keyboard submission, held failure, keyboard retry and preserving deliberate focus on a dialog container during a second failure; three dialog tests pass with 31 assertions. No public failed-assignment frame is available, so before/after scores remain N/A.

Escape from an open assignee picker previously propagated through the form to the parent dialog, closing it and discarding the task. The task form now handles the expanded combobox Escape after Blueprint closes the picker, retains the title and returns focus to Task; a second Escape closes the dialog normally. Mounted Chromium fails before and passes after, including both Escape presses and the existing pending-dismissal lock. Three dialog tests pass with 28 assertions. This is a behavior repair, not public-state pixel parity.

The selected-assignee Clear action previously removed its own focused button and left keyboard focus on BODY. The picker now returns focus directly to its input; the mounted keyboard regression fails before and passes after, while preserving disabled-submit behavior.

The directory picker kept the previous query's people visible until the next debounced request completed, so a user could select a stale assignee. Commit `7c417d088` clears prior entries immediately on query change while retaining the existing cancellation guard. A mounted Chromium test holds the second response, confirms the first person's option disappears before it resolves, then confirms the correct empty result. The regression fails before and passes after. Follow-up `beb076862` distinguishes the pending directory request from a true empty result: “Loading people” remains visible until the response, then becomes “No matching people” if appropriate. The delayed-response regression fails before and passes after; three assignee/dialog tests pass with 19 assertions. The flow owner integrated this as `dee308d43` and independently confirmed the same three-test result; the latest composed track suite passes 51 tests/337 assertions across 24 files. This changes every `UserPicker` and `UsersInput` consistently without changing their caller API; existing dialog tests still pass. A later timing investigation reproduced a separate popover-opening race: Blueprint Suggest `resetOnClose` clears its query on opening, so immediate typing could be erased before the popover mounts. `77375cc47` removes that reset; the deterministic focus/input regression fails before and passes after, and five assignee/dialog tests pass with 23 assertions. Integrated as `fbbbd8a12`, the full track suite passes 54 tests/349 assertions across 26 files. No public task-assignee state exists, so visual scores remain N/A.

## Assignee directory failures

People search previously caught HTTP failures as an empty result. Commit `c1a88ee37` distinguishes failures with “Could not load people. Try again”, leaves the query unchanged on retry, and keeps the picker open while retrying. UsersInput retains successful people/group results on a partial failure; empty-only failures expose retry. A mounted HTTP503→same-query retry→person-result regression covers pointer recovery. Follow-up `21ff83281`, corrected by `f89f22eb9`, adds keyboard Enter retry from the focused picker input because the no-results option is not reachable by tab. Space remains text input, retry only applies to an empty failed result, and Enter still selects partial group results. Chromium verifies multiword input and partial group selection; six assignee/dialog tests pass with 28 assertions. No public reference depicts the directory failure, so visual scores remain N/A.

## Clearing filters from the empty state

Because Clear filters removes its own button, keyboard focus can fall to BODY unless the panel returns it explicitly. Mounted TracksPanel regression `3c4d2fbb` enters an unmatched query, activates Clear filters by keyboard, waits for cards to return and asserts Search tracks is cleared and focused. The regression fails against the pre-fix `6f1c73f44` panel and frame specifically on the focus assertion, then passes against the flow owner's committed integration fix `d3201ff6c` (test integrated as `6f1c73f44`), both run through the slot limiter. The state-only branch does not export `TracksPanel`, so `5894cc5cc` skips this one test there. It still runs on the composed branch or with `TRACKS_PANEL_COMPONENT` pointing to an assembled panel; all three assertions passed against the composed panel. No public filtered-empty track-list frame exists, so visual percentages remain N/A.

## Round 21: task dialog containment

Renewed public video searches for Gaia product walkthrough, AIPCon, developer deskside and DevCon live feeds returned unrelated or out-of-scope results and the already reviewed Workshop demo. No additional videos were downloaded. The public [Map actions guide](https://www.palantir.com/docs/foundry/map/actions/) still shows the 812 × 588 light Shape dialog, not the Gaia track assignment dialog. Its historical proxy scores above remain diagnostic only.

At 320 × 568, the mounted Assign task dialog extended about 95 px beyond the left viewport edge. Long unbroken feed names could also overflow its body. Commit `36e230c36` caps the dialog to the viewport, wraps feed names and footer actions, and allows internal scrolling on short viewports. The Chromium regression verifies horizontal containment and task entry at 320 × 568, then vertical containment, scrolling and a working Cancel at 320 × 220. This is a usability fix; **before and after pixelmatch are both N/A** because no comparable public narrow or short track dialog exists.

The intermittent held-response assignee failure was subsequently diagnosed: Blueprint Suggest sometimes restored the previous selected person as its active keyboard item while the new directory request was pending. Enter selected that stale person and closed the picker before Sam arrived. Commit `b85d65604` explicitly clears the active item while loading. The strengthened regression waits for the exact Sam request and verifies the input before exercising pending Enter. Three repeated runs pass (6 tests, 87 assertions), and the combined state/menu/card checks pass 25 tests with 201 assertions across 12 files. All existing failure, retry, Escape, selection and dismissal assertions remain intact.

## Evidence-limited closure and Blueprint convention check

Operator decisions `#15135` and `#15875` accept evidence-limited completion for this original civilian panel, conditional on checking adjacent Gaia conventions. Renewed exact live-track action/task-dialog and live-feed task-assignment video queries found no additional applicable capture. No extra video was downloaded. This closes the state inventory as evidence-limited, not pixel parity; its historical N/A and proxy percentages remain unchanged.

| State inventory | Adjacent Gaia / Blueprint convention checked | Result |
| --- | --- | --- |
| Initial loading and refreshing | Gaia uses the same Blueprint Spinner at 16–20 px, muted text and explicit pending copy | Complete, evidence-limited |
| Empty, no source and filtered empty | Gaia Object list and Filters explain absence in muted text; available recovery uses a real Button callback | Complete, evidence-limited |
| Feed / preferences failure and retry, retained cards | Gaia Map layers and Links use alerts, named retry and retained successful content; retries disable duplicate actions | Complete, evidence-limited |
| Hover, keyboard focus, selected / followed cards | Gaia tree hover uses `#2f343c`; Filters use blue active tint; track focus remains visibly blue and separate from following | Complete, evidence-limited |
| Live / stale / missing update time | Existing dark Blueprint green and amber status colors; semantic UTC time; readable secondary metadata | Complete, evidence-limited |
| My objects off / on / pending / failure and completion notices | Blueprint active and disabled button states, `aria-pressed`, status output; filtering never fabricates membership | Complete, evidence-limited |
| More actions and context menu, hovered / focused / disabled items | Real Blueprint Menu, MenuItem and divider, dark inherited theme; Arrow/Home/End, disabled-item skipping and Escape return verified | Complete, evidence-limited |
| Native title tooltips | Adjacent Gaia Pan, Zoom, Hide layer and side-rail actions also use native `title` plus accessible labels; no invented tooltip overlay | Complete, evidence-limited |
| Task dialog open / focused / invalid | Real dark Blueprint Dialog, FormGroup, InputGroup, DialogBody/Footer and primary submit; initial Task focus and required assignee | Complete, evidence-limited |
| Assignee results / pending / empty / error / selected / clear | Shared Blueprint Suggest and MenuItem results; stale options and active keyboard item cleared during request; retry, selection and clear focus tested | Complete, evidence-limited |
| Task pending / locked / failed / retry / assigned / dismissed | Blueprint loading button, disabled fieldset and cancellation, no ineffective close control while busy; preserved draft and deliberate return focus | Complete, evidence-limited |
| Long list, Show more, narrow / short dialog and closed / reopened aside | Standard scrolling, real buttons, preserved visible focus; dialog constrained without replacing Blueprint theme | Complete, evidence-limited |

This review checked the actual state components, menu, card styles and shared picker against `gaia.tsx` Selection/Map layers controls and `gotham.css` tree/Filters active styles. Current scoped Chromium checks cover the rendered states and keyboard paths. No state requires a speculative imitation of the unrelated light Shape dialog. The flow and frame owners retain their independent ownership of the assembled panel and map behavior.

## Follow-up state checks

The empty-results keyboard regression (`7b99d9e07`) now checks that Enter keeps the assignee picker open and preserves the typed query, in addition to preventing task submission. Three repeated Chromium runs passed 6 tests and 93 assertions. The retained-card retry notice now exposes the same busy state as the empty-feed retry (`dd9e4e700`); the scoped state and refresh tests passed 10 tests with 50 assertions, including the mounted retained-card recovery path. Neither change alters the pixel comparison, which remains N/A for these states. The detail owner also reproduced a specificity bug where hovering a followed card changed its blue selected surface to gray. Their `a9f279928` (integrated here as `57098d5c2`) keeps the selected background blue while hovered. A real Blueprint/font-loaded Chromium test checks default, hovered, followed-hovered and focused card surfaces; the integrated card and state suite passes 13 tests and 132 assertions. This corrects state consistency, not a public-reference pixel match.

The narrow viewport polish pass inspected mounted empty, refresh, error and task states. While task assignment was pending, the disabled fieldset blocked the Assignee input and Clear button but did not apply Blueprint's disabled appearance. `5029bbc1e` explicitly passes the disabled state to the shared picker and Clear button; the existing pending regression verifies both styling and actual disabled controls. It also clears the active suggestion for completed empty results, preventing Enter from selecting an old person. Three repeated dialog and error runs passed 12 tests and 123 assertions. The final composed state suite passed 27 tests and 248 assertions across 13 files. At 240 px viewport width, the Add live layer button could be squeezed to 55 px wide and 136 px tall. `f7591de7c` reduces horizontal state padding at the existing narrow-toolbar breakpoint. The Chromium regression checks the recovery label fits, the button stays inside its pane, and activation still works. Before and after reference pixel scores remain N/A.

## Round 22 revalidation

Renewed exact-label web and image searches for Gaia live tracks, the task assignment dialog and assignee picker found no comparable public state capture. The web provider failed one query and the two image queries returned no results. A fresh YouTube search also returned no applicable civilian Gaia live-tracks state. The official Map track-visualization page remains available and unchanged in the relevant respect: its civilian vessel images show track styling, breadcrumbs and the timeline, not this list, its loading or failure states, card hover or focus, an action menu, or task assignment. No new video was downloaded.

The 20-test scoped state, dialog, assignee, refresh and narrow-layout run passed with 123 assertions. An independent audit suggested that Escape from an active assignee option might bypass the dialog's picker guard. A mounted Chromium regression exercises a populated picker, ArrowDown and Escape. Blueprint keeps DOM focus on the combobox while its result anchor has `bp6-active`; Escape collapses the picker, leaves the dialog open and returns focus to Task. The suspected production defect did not reproduce, so no runtime behavior was changed. The partial-group Enter regression also exposed a fixture race: selecting a group legitimately resets the query and can start another directory lookup before the assertion. Its no-retry assertion now counts only the original `Field` query, preserving the selected-person assertion and distinguishing a retry from that normal reset. The final combined state, assignee and dialog run passes 16 tests with 99 assertions. The new Escape regression contributes seven assertions.

A second independent 240 × 320 audit reproduced a real keyboard defect: Try again disables itself while pending, moving focus to BODY. When the empty feed, retained-card feed or My objects retry failed again, the re-enabled button did not regain focus, so a second Enter did nothing. `a3176cec4` restores focus to the same Try again only when focus was lost to BODY. A newer focused control keeps focus. The new Chromium regression covers both Enter and Space across all three variants, failed before the fix and passes after. The integrated failed/successful retry suite passes 13 tests with 76 assertions, and the card/menu/retry run passes 7 tests with 102 assertions. Before and after pixels remain N/A because no public failed-retry frame exists.

Follow-up `899b35dc9` keeps focus from jumping to Try again after a newer pointer action on a non-focusable background. The mounted 240 × 320 regression checks this for all three notices, alongside repeat keyboard activation and preservation of newer button focus. The focused state and assembled retry suite passes 12 tests with 72 assertions. Pixel scores remain N/A.

The same audit kept a 418-character track name, 224-character assignee name and 425-character feed error within a 240 × 320 viewport.

All state inventory rows and historical pixel values remain unchanged. The task dialog's 89.30% to 89.48% figure is still an explicitly non-comparable light Map Shape proxy. Every actual live-tracks non-default state remains N/A because no same-state public frame exists. Completion therefore remains evidence-limited under operator decisions `#15135` and `#15875`, not a claim of strict 1:1 parity.

## Tests and remaining gaps

`server/test/gotham-track-states.test.tsx`: nine passing tests, 42 assertions covering announcements, precedence, empty-state distinctions, conditional actions and scoped focus/card state selectors. Run through the required test-slot limiter. Touched source files pass Biome.

Exact public Gaia card hover, keyboard focus, selected background, open action menus, tooltips, task-dialog and loading/empty visuals remain unverified. The card and flow owners own their implementations; a public recording showing those states is needed before claiming a match. The component-level browser verification does not substitute for testing live feed failures and retries in the assembled panel. The flow owner reports assembled Chromium verification in integration commit `04efc8ce`, including right-click menus and keyboard actions; that is separate from this review's component-level check.

## Round 23 revalidation

A fresh public video search for Gaia live tracks, vessels and follow-object walkthroughs returned nothing usable, and no video was downloaded. The board shows every other Gotham app reaching the same conclusion: no public same-state capture exists for menus, hover, focus, tooltips, dialogs or async states.

Before the shared Postgres pool saturated (error 53300), the state, retry-focus, dialog-focus, clear-focus and refresh suites passed 14 tests with 98 assertions. I re-read the state, actions, menu, card and frame sources and the panel composition and found no new defect. In particular:

- The feed notice shows "Updating tracks" for every background refresh. I prototyped a 1.2 s delay to avoid flicker and reverted it: no public reference supports a threshold, and a delay would hide the busy state from assistive tech.
- Failure, retry, empty and filtered-empty states are reachable only through the paths already covered by mounted tests.

The task dialog proxy (89.30% before, 89.48% after) and every N/A row above are unchanged. This remains an evidence-limited result and does not claim 1:1 parity. No production code changed this round.

While Postgres was unavailable, I ran a standalone Chromium probe with no database. It loaded Blueprint, gotham.css, the card CSS and the state CSS. It rendered eight variants: loading, empty, filtered-empty, long error, error while retrying, My objects failure, retained-feed failure and the busy feed notice. Each ran at 316 × 616, 240 × 320, 200 × 560 and 160 × 400 inside the real panel classes. The probe found no horizontal overflow, no button outside the pane and no button squeezed taller than 60 px. Visual scores remain N/A.

Public Map docs pages re-fetched in round 23, with native sizes:

- `selection-panel-single-object.png`, 655 × 1425
- `selection-layer-actions-menu.png`, 775 × 909
- `selection-right-click-menu-intersecting.png`, 328 × 634
- `gaia-map-geotemporal-series-sync.png`, 2788 × 1442

They show the selected-object pane, a layer actions menu and a right-click menu in Map and Gaia. None shows a live-track card list, a freshness badge, a track task dialog or any loading, empty or failure state, so no row is closed and no pixel score is added. The docs paths now answer through a redirect, so `curl -L` is needed.

## Round 23 open-state and save-focus fixes

Two concrete non-default-state defects were reproduced in standalone Chromium with real Blueprint and gotham CSS and fixed:

- Open More actions state. While the card More actions popover was open, its minimal trigger rendered a transparent background and no box shadow, so the open state was invisible and matched no adjacent convention. `1d90723ea` sets `active={open}` and `aria-expanded={open}` on the existing Button in `web/gotham/gaia-track-menu.tsx`, leaving the placement, Escape and focus-return logic untouched. `server/test/gotham-track-menu-open-state.test.ts` mounts a one-track panel, asserts the closed trigger is transparent and not active, then that opening the menu makes it `bp6-active`, `aria-expanded="true"` and a non-transparent surface, and that Escape clears both and returns focus to the trigger. It fails before the fix.
- Save focus loss. Pressing Enter on a card's Add to my objects disabled the button while the write was in flight, dropping keyboard focus to BODY, and after success focus was never restored, so a second Enter did nothing. `44fd740fc` adds a per-key save-button ref map to `TracksPanel` and, when the saving element was that button, returns focus to the re-rendered save action for the same key once the write resolves, only if focus is still on BODY. `server/test/gotham-track-save-focus.test.ts` holds the first membership write, confirms the button disables, then that focus lands on the re-labelled Remove from my objects action, and that a second keyboard toggle restores focus to Add. It times out before the fix.

Both are behavior and visible-state repairs confirmed against real CSS, not pixel matches to footage, so their rows stay N/A for a public reference. The More actions trigger now follows the same open-feedback pattern our Chat composer uses.

## Background refresh layout shift

A mounted probe measured the busy refresh state in a populated list. Each poll mounted a full-width amber "Updating tracks" band above the cards and unmounted it on completion, moving the first card heading from y 99 to y 134 and back on every cycle, so a track the user was reading jumped roughly 35 px at the layer's refresh interval. A pointer could land on the wrong card.

`517347c3e` keeps the busy announcement but takes it out of the flow. The success-path busy state is now a sticky, zero-height, non-interactive strip holding a small 18 × 18 spinner badge in the top right of the scroll area, with its "Updating tracks" label kept for assistive tech and as the badge title. The failure notice is unchanged: a refresh that actually fails still gets the full amber band, its explanation and Retry, because that state needs the space and does not repeat on a timer.

`server/test/gotham-track-busy-layout.test.ts` asserts the first card heading keeps the same y before, during and after a refresh, that the badge is at least 14 px square and that the title is "Updating tracks". It times out before the fix because no badge exists. This replaces the delay idea noted above: the problem was the reflow, not the announcement, so the busy state stays immediate and the list stays still. Visual score remains N/A, as no public reference shows a Gaia track refresh.

## Task error alert paint

An independent paint audit by the detail owner found the task dialog's failure
alert rendering in ordinary dialog white (`#f6f7f9`), visually identical to the
track name above it, so a failed assignment read as normal copy. `cd56c128a`
gives the alert its own class and Gaia's existing error-text colour `#e76a6e`,
the same value `.gx-gaia .gx-status-error` and `.gx-bp-p` already use, rather
than inventing a red. The alert keeps `role="alert"`, so the announcement is
unchanged.

`server/test/gotham-track-dialog-error-paint.test.ts` drives a real failed
assignment through a 500 response and asserts the alert's computed colour is
`rgb(231, 106, 110)` and differs from the sibling plain paragraph. Before the
fix it measures `rgb(246, 247, 249)` and fails. The thirteen dialog, assignee
and task tests stay green with 114 assertions. The colour comes from our own
adjacent Gaia surfaces, not from a public frame, so this row stays N/A.

## Contrast audit of the state palette

Contrast was measured on the real rendered backgrounds (computed colour against the first opaque ancestor) in mounted Chromium with Blueprint and gotham CSS, not estimated from CSS values. All state text clears the WCAG 4.5:1 minimum for text under 18 px:

| Text | Colour on background | Ratio |
| --- | --- | --- |
| Feed notice title and body | `#ffd48a` on `#43351c` | 8.52 |
| Live badge | `#a3e0be` on `#1d3b35` | 8.07 |
| Stale badge | `#ffd48a` on `#43351c` | 8.52 |
| Card type and updated time, followed card (worst case) | `#abb3bf` on `#213b59` | 5.41 |
| Property label, followed card | `#f6f7f9` on `#213b59` | 10.68 |
| Task failure alert | `#e76a6e` on `#1c2127` | 5.16 |

A first estimate of 3.43 for the task alert used the card colour `#383e47` by mistake. The dialog actually paints `#1c2127` behind the alert, so the fix needed no lighter shade. No change was made from this audit.

## Further transient-state probes with no change needed

These mounted Chromium probes used real Blueprint and gotham CSS:

- **Action hover and disabled.** The followable action shows a hover tint against a transparent rest state. A save action disabled while preferences load shows Blueprint's muted 60% foreground and a not-allowed cursor, and does not react to hover.
- **Task failure at narrow and short sizes.** With the new error paint, the failure alert stays visible and unclipped inside the dialog body at 320 × 568, 240 × 420 and 320 × 220, and the dialog stays within the viewport.
- **Busy badge and failure notice.** These cannot overlap. When a refresh is both pending and failed, the feed notice takes its error branch, so only the amber failure band and its Retry render and the busy badge is omitted. A 320 px probe confirmed no badge in that state.

None of these needed a fix, and none has a public reference, so visual scores stay N/A.

## State composition matrix

A ten-case probe at 320 px drove every combination of card presence, pending and failed feed, plus the filtered-empty query, and read back the rendered surfaces. The result is consistent in every case, with no stuck or contradictory state and no horizontal overflow:

| Case | Rendered |
| --- | --- |
| Cards, idle | cards only |
| Cards, refreshing | cards plus the busy badge |
| Cards, failed | cards plus the amber notice with Retry enabled |
| Cards, failed and retrying | cards plus the notice with Retry disabled, no badge |
| Empty, idle | "No tracks to show" plus Add live layer |
| Empty, loading | "Loading tracks", no recovery action |
| Empty, failed | "Tracks unavailable" plus Try again enabled |
| Empty, failed and retrying | "Tracks unavailable" plus Try again disabled |
| Filtered empty | "No matching tracks" plus Clear filters |
| Filtered empty with a failed feed | the notice with Retry and Clear filters both available |

The last row preserves the flows owner's earlier fix: a retained-feed failure does not swallow Clear filters when the query matches nothing. The error branch of the feed notice also excludes the busy badge by construction, so the two can never overlap. Keyboard focus on the recovery action shows the 2 px outline.

## Late round 23 search

Four more YouTube queries (maritime vessel tracking, fleet tracking live map, Foundry Map live tracks walkthrough, AIPCon logistics fleet map) returned only military demos already rejected, general explainers, a Contour dashboard tutorial and an unrelated community project. None shows a Gaia or Map live-track list. No video was downloaded.

## Churn resilience

A 60-cycle probe flapped loading and error props at a 320 px viewport: 40 rapid busy/idle pairs, then 20 busy+error/idle pairs. After settling, no busy badge, feed notice or alert was left mounted, the card count stayed correct and the card list never moved from y 99. The fix holds under rapid refresh churn, not only a single transition.

## Reduced motion

The busy badge introduced an always-spinning 12 px Blueprint spinner pinned over the list. Blueprint spins at 500 ms linear infinite and only stops for its own `bp6-no-spin` class, so neither the badge nor the loading state honoured a reduced-motion preference. Our Chat typing indicator already guards its animation this way, so `fe2a91839` follows that convention in `gaia-track-states.css`: under `prefers-reduced-motion: reduce` the small persistent busy badge stops animating entirely, and the larger initial loading spinner slows from 500 ms to 2 s rather than freezing, so the panel still reads as working.

`server/test/gotham-track-reduced-motion.test.ts` measures the computed animation name and duration in four Chromium contexts, combining `reducedMotion: "reduce"` and `"no-preference"` with the populated and empty panel. It asserts 0.5 s in both default cases, `none` for the reduced badge and 2 s for the reduced loading spinner, and fails before the fix. This follows an existing in-repo convention, not a public frame, so the row stays N/A.

## Accessible names and final run

A probe over the populated panel with every optional action enabled found no button without a text label, `aria-label` or `title`, so all icon-only track and state controls are named. Forced-colors styling was considered and not added: only `graph.css` uses it in this app, so it is not an established Gotham convention and inventing it here would be speculative.

The final scoped run covers 77 tests and 620 assertions across 40 track files, all passing through the required limiter. Biome is clean on every file this round touched; the two Biome errors in `gaia-panels.tsx` are pre-existing and sit in the unrelated Filter and Board panels.

## Stale confirmations

A mounted probe added a track to My objects and waited. The footer confirmation "Added to my objects." was still on screen after 8 seconds and stayed after the list was filtered to a different set, so a stale success sat under unrelated cards. The same Gaia file already clears its copy confirmation after 4 seconds (`copyNotice` in `gaia.tsx`), so `a29ec8fa1` follows that convention in `TracksPanel`.

Success confirmations ("Added to", "Removed from", "Trail shown", "Trail hidden" and "Task assigned") now clear 4 seconds after they appear, and a newer confirmation restarts the timer. Failures, which start with "Could not", do not expire, so a failed save is never missed and stays until the next action replaces it.

`server/test/gotham-track-notice-expiry.test.ts` uses Playwright's fake clock. It asserts the confirmation is still present at 3 s and gone at 4.5 s, that a failed write is still shown after 60 s, and that the next successful write replaces it. It fails before the fix, with the confirmation still present. Neighbouring save, trail, task and panel suites stay green at 10 tests and 50 assertions. This follows an in-repo convention, not a public frame, so the row stays N/A.

Final round 23 queries (live tracking panel with vans and crew, Foundry Map follow button on moving objects, Gotham assign task from a map object) returned only military demos, Workshop and Copilot tutorials and a Foundry application-building course. None shows a track list, a follow action or a task assignment from a map object. This confirms the evidence-limited closure above.

## Round 24 non-default state audit and fixes

Re-fetched the public Map documentation pages (`visualize-tracks`, `actions`, `selection` and `layers`) in round 24 and audited their embedded image manifests (`styling-tracks.png`, `styling-track-breadcrumbs.png`, `timeline_track-breadcrumbs.png`, `track-breadcrumb_add-geometry.png`, `actions-dialog.png`, `actions-right-click-menu.png`, `actions-shape-menu.png`, `actions-update-shape.gif` and the 12 `selection-*.png` assets). None depicts a civilian Gaia live-tracks list, freshness badge, card action popover, task assignment dialog or loading/empty/failure state. Every actual non-default state row therefore remains **N/A → N/A** (evidence-limited), and the light Map Shape action dialog comparator (`server/test/gotham-track-dialog-compare.test.ts`, 89.30% → 89.48%) remains a non-parity diagnostic only.

Three non-default state defects were reproduced in mounted Chromium with the real Blueprint and Gotham stylesheets, verified red-before and green-after through the test-slot limiter, and fixed:

- **More actions `Escape`-then-`Tab` / `Shift+Tab`, direct `Tab` / `Shift+Tab` and `popstate` dismissal (`7f0d8a391`, `d6ea5d5d7`).** Pressing `Escape` in an open card `More actions` popover (`web/gotham/gaia-track-menu.tsx`) previously waited for Blueprint's 300 ms closing transition (`onClosed`) before restoring focus to the trigger, and kept `enforceFocus` active during exit. Pressing `Shift+Tab` or `Tab` immediately after `Escape` left focus trapped inside the closing portal or redirected to the end of the document instead of stepping to the adjacent `Assign task` or next-card `Follow on map` control; pressing `Tab` or `Shift+Tab` directly inside the open menu left the popover open, and browser Back/Forward (`popstate`) did not close it. `TrackMenuButton` now disables `enforceFocus` and `shouldReturnFocusOnClose`, marks the menu container `inert` while closing (`onClosing` and `Escape`/`Tab` capture), removes `inert` on `onOpening`/`onClosed`, ignores IME composition `Escape`/`Tab`, focuses the trigger synchronously on `Escape` and `Tab` so card tab order is preserved, and closes on `window` `popstate`. `server/test/gotham-track-menu-escape-tab.test.ts` fails before both fixes and passes 13 assertions after. Before/after public pixelmatch: **N/A → N/A**.
- **Selected card and active button outlines under `forced-colors: active` (`66ec88211`).** An independent forced-colors probe found that Chromium strips both `background` (`#213b59`) and `box-shadow` (`inset 3px 0 #4c90f0`), making selected/followed track cards (`gx-track-card-selected`) and active/expanded panel buttons (`aria-pressed="true"`, `aria-expanded="true"`) visually identical to idle unselected cards and buttons (`outline: none 0px`). `web/gotham/gaia-track-states.css` now adds `@media (forced-colors: active)` rules giving `.gx-track-card-selected` a `2px solid Highlight` outline (`outline-offset: -2px`) and active/expanded non-focused buttons a `1px solid Highlight` outline while preserving the `2px` `:focus-visible` ring. `server/test/gotham-track-forced-colors.test.ts` fails before the fix (`Received: "none 0px"`) and passes 6 assertions after. Before/after public pixelmatch: **N/A → N/A**.
- **Task dialog IME composition guard and idle `popstate` dismissal (`365eb5ce3`).** In `TrackTaskDialog` (`web/gotham/gaia-track-actions.tsx`), dispatching an IME `Escape` (`isComposing: true` or `keyCode === 229`) inside the `Task` input bubbled to Blueprint's `Dialog` and closed the modal, discarding the draft; inside an expanded `Assignee` combobox it closed the picker and jumped focus back to `Task`. Navigating browser history (`popstate`) while the dialog was idle left the modal stranded on screen. `TrackTaskDialog` now stops propagation (and prevents default on `Enter`) for capture-phase `keydown`/`keyup` events during IME composition, and registers a `window` `popstate` listener that dismisses the dialog when idle while preserving the dismissal lock while `busy`. `server/test/gotham-track-dialog-ime-popstate.test.ts` fails before the fix (`Expected: 1, Received: 0`) and passes 7 assertions after. Before/after public pixelmatch: **N/A → N/A**.

Pairwise `git merge-tree --write-tree` checks against `r24/ref-gotham-tracks-look-frame`, `r24/ref-gotham-tracks-look-detail` and `r24/ref-gotham-tracks-flows` are clean with zero conflicts.


## Round 25: stale badge timing

Sources rechecked: the public [Add Ontology data to Gaia](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/) guide (Historic search or Live feed, then Map layers and selection) and the Map `visualize-tracks`, `live-layers`, `time-series` and `timeline` pages, fetched with `curl -L`. None shows a live-track card list or a freshness badge, and none states a staleness threshold. The web search provider failed on every query this round, and no video was downloaded. The pixel inventory above is unchanged: every row stays N/A, and the light Shape dialog proxy stays at 89.30% before and 89.48% after.

Gap found in the Live and Stale badge state: freshness was computed only when `collectTracks` ran, which happens only when a poll returns. If a poll hung, or the panel stayed open between long refresh intervals, a card kept saying Live long after its own window had passed. `b02a04ab2` gives each track a `staleAt` time (its update time plus the existing window, `max(30 s, 2 × refresh)`) and runs one timer in `TracksPanel` for the earliest pending expiry. When the timer fires, that card flips to Stale with no new data. `server/test/gotham-track-stale-clock.test.ts` checks the computed `staleAt`, then uses Playwright's paused clock to check two cards with different windows: both are Live before their windows end, and each flips on its own expiry. It fails before the fix, where the badge is still Live, and passes after (2 tests, 8 assertions). Neighbouring flow, panel and trail suites pass 10 tests with 41 assertions. Before and after pixelmatch are N/A because there is no public badge frame.

## Round 25: header count during the first load

While the first load was pending, or had failed with no tracks to keep, the header count read "0" next to "Loading tracks" or "Tracks unavailable". That told the user there were no moving objects before anything was known. `1a5b4965c` hides the count in these two states only. A settled empty feed still shows 0, and a refresh or failure with retained cards keeps the real count. `server/test/gotham-track-count-state.test.tsx` covers all five cases. It fails before the fix, receiving "0", and passes after. Before and after pixelmatch are N/A because there is no public loading frame.

A combined Chromium probe ran with the real Blueprint, gotham, card and state stylesheets. It drew three panels side by side: followed and hovered cards, the first load and a retained-card failure. It confirmed that the count is absent only in the loading panel, that Live and Stale badges render per card, and that both the More actions popover and the right-click context menu open one "Track actions" menu with five items inside the 316 px panel. No further defect turned up. No public frame exists, so these rows stay N/A.

## Round 26: history dismissal focus

The official Map overview, selection, actions and track-visualization references were rechecked. They still show an adjacent selection pane, light action menus, action dialogs and civilian vessel tracks, not the Gaia Live tracks panel, its More actions popover or a browser-history dismissal. Actual state pixelmatch remains **N/A → N/A**; the unrelated light Shape dialog proxy remains **89.30% → 89.48%** and is not a parity score.

A mounted Chromium audit found one concrete open-menu defect. When browser Back or Forward dispatched `popstate` while a track's More actions menu held keyboard focus, the popover closed but its focused menu item was removed without a return target, leaving focus on the document body. `a706d091a` marks history dismissal for focus return before closing, so Blueprint's closing lifecycle restores the corresponding More actions trigger. `server/test/gotham-track-menu-popstate-focus.test.ts` failed before the change and passes afterward; the existing Escape, Tab and open-state regressions also pass. The focused run completed 3 tests with 25 assertions. This is a keyboard-state correction under the panel's established Blueprint convention, not evidence of exact visual parity.

Every state in the opening inventory remains evidence-limited because no public civilian same-state card, menu, task dialog, loading, empty or failure frame exists. Strict 1:1 is therefore not certified.

A second round 26 mounted audit covered automatic refresh while the retained-feed failure action was focused. If the next scheduled poll started without the user activating Try again, disabling and then removing that focused button left focus on the document body after a successful refresh. `4111a406b` tracks focus ownership for the lifetime of the pending action and returns lost focus to Search tracks when the notice unmounts; pointer interaction elsewhere cancels restoration. The extended feed-focus, retry-focus and state suites pass 11 tests with 55 assertions. This state also has no public matching frame, so its before and after pixelmatch stays **N/A → N/A**.

Round 26 image search used fresh Gaia live-feed, moving-object, Foundry Map follow-object and action terms. Results repeated `styling-tracks.png`, `styling-track-breadcrumbs.png`, `timeline_track-breadcrumbs.png`, the Vancouver vessel animation, Map overview, timeline and geotemporal-series imagery already audited. No result showed the Live tracks list, open More actions state, task dialog or async states. `yt-dlp` is unavailable on this host, so no new video was downloaded. The inventory and N/A scores are unchanged.

The final composed round 26 state run passed 17 tests with 123 assertions across the menu open/history/Escape-Tab, automatic and explicit retry focus, loading/error/empty rendering, task-dialog focus/pending/failure and IME/history dismissal cases. No assertions were weakened and no unrelated suite was run.

Exact-label searches for “More actions” with Gaia, “Assign task” with Gaia Map and the retained-feed error copy returned no pltcorp product result. Results were unrelated Gaia GPS, task-management and consumer tracker pages. They do not change the evidence set or justify copying another product's state design.

## Round 26: history during pending task assignment

A pending task request deliberately locks Escape, outside-click and the close button. The same lock previously removed the `popstate` listener entirely. If browser navigation happened during the request and the request later failed, the dialog remained on the now-stale page until a second history event. `c0dd6705a` remembers history dismissal while the request is locked, preserves the pending visual state until the request settles, then closes without flashing the failure alert. The existing idle history and IME behavior is unchanged. The extended IME/history regression failed before the fix and passes afterward (1 test, 8 assertions); dialog focus, retry and StrictMode return-focus checks pass 3 tests with 44 assertions. No public pending-task/history frame exists, so this row remains **N/A → N/A**.

A later combined rerun passed StrictMode return focus and initial dialog focus before an outer 500-second host timeout. The affected suites remain verified by the preceding isolated green runs; no test timeout or assertion was relaxed.

The remaining focused state sweep passed 7 tests with 31 assertions: long-name and narrow dialog layout, task failure paint, assignee HTTP failure/retry, partial group results, immediate typing race, stale-result removal and reduced-motion spinner behavior. No new defect reproduced.

Forced-colors and constrained-layout verification passed 4 tests with 28 assertions: selected cards and expanded buttons remain distinct, the panel count/search focus survive forced colors, narrow recovery copy remains usable and the background-refresh badge does not reflow the list. No additional state mismatch reproduced.

The final stale/count/notice/card batch passed freshness timing, loading-count and notice-expiry cases plus the first three card-width cases before the shared 600-second outer timeout (7 passing cases reached). The full card suite was already verified by the detail owner; no assertion was changed and no new defect appeared.

## Round 27: retry focus ownership after keyboard departure

Sources rechecked: the public Map actions page still lists only `actions-dialog.png`, `actions-right-click-menu.png`, `actions-shape-menu.png` and `actions-update-shape.gif`, all light Map Shape actions. Fresh YouTube queries for Gaia live tracks, Foundry Map live tracks, developer deskside map tracks and AIPCon fleet tracking returned only military demos, explainers and the already reviewed Workshop map session. No video was downloaded. Every non-default state row above stays N/A, and the 89.30% to 89.48% Shape dialog figure remains a non-parity proxy.

Defect: `RetryButton` in `web/gotham/gaia-track-states.tsx` set its focus-ownership flag on focus and never cleared it unless the button was unmounted or the user pressed elsewhere with a pointer. After Shift+Tab away from a focused Try again, a later automatic poll that disabled and re-enabled the button returned focus from BODY to the action the user had already left. Commit `36c6198888` clears ownership on blur when the blur is not the button being disabled, or when focus moves to another element.

`server/test/gotham-track-retry-focus.test.ts` gains a keyboard-departure case for the empty, retained-feed and My objects notices. It fails before the fix (focus is on the retry button instead of BODY) and passes after. The feed-focus and states suites pass with it, 11 tests and 58 assertions. Before and after pixelmatch stay N/A because no public frame shows this state.

## Round 27: composing keys in the track action menu

A mounted open-menu audit found that `TrackActionMenu` handled ArrowUp, ArrowDown, Home and End even when the browser marked the key event as IME composition (`isComposing` or key code 229). A composing ArrowDown moved focus to another action and prevented the event, while a composing End jumped to Assign task. Commit `9d02ac7367` adds the same composition guard already used by the menu wrapper and task dialog. The new mounted Chromium test fails before and passes after; ordinary End and ArrowUp navigation still works. The open-state, Escape/Tab and browser-history menu regressions pass with it, four tests and 31 assertions. Before and after pixels remain N/A because no public same-state track menu frame exists.

## Round 28: public state reference refresh

- [Public G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf#page=17), page 17, image 110 (1203 × 616): Gaia Layers and object authoring, not Live tracks.
- [Add Ontology data to Gaia](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/), `gaia-map-geotemporal-series-sync.png` (2788 × 1442): the Layers tree and selected flight object show where live geotemporal data appears, but not a list of track cards or actions.
- [Public Map actions](https://www.palantir.com/docs/foundry/map/actions/): `actions-right-click-menu.png` (647 × 547) shows light Map actions over the map; `actions-dialog.png` (812 × 588) shows the Shape parameter form. Neither depicts a dark Gaia track action state. The historical 89.30% → 89.48% Shape dialog proxy above is not a track dialog score.
- Renewed video queries for a Gaia civilian live feed, AIPCon fleet/vessel tracking and a developer deskside map walkthrough did not yield an identifiable civilian Live tracks panel. No new video was downloaded. The earlier civilian transit footage at 01:45, 02:30 and 03:00 remains adjacent evidence only. The exact image query returned no result.

Before and after remain **N/A → N/A** for each of the actual states in the inventory. No public still or video shows the same hover, focus, selection, tooltip, popover, task form, or loading/empty/error state. An actual comparison requires a public civilian capture of the matching state. The local server on port 8942 reached the login redirect; Chromium timed out during navigation, so there is no production screenshot or authenticated replay for this pass.

Automatic recovery from an empty failed feed could leave focus on the page. The retained-card notice passed a Search tracks focus fallback; the empty-feed notice did not. Commit `b2198d24ec` gives both notices the same fallback when a poll disables and then removes a focused **Try again** button. After earlier timeouts in the broader suite, a single-transition mounted regression in `server/test/gotham-track-empty-recovery-focus.test.ts` reproduced the missing focus and passed with the fallback (1 test, 1 assertion via `slot.sh`). The fixture completes the poll without clicking another element: an outside click during the poll intentionally cancels focus restoration. This is a keyboard recovery fix, not a public pixel match.

The unchanged retained-feed suite subsequently failed its 2-second focus wait. Its automatic-refresh fixture uses a synthetic button click to start the poll, so scheduling can deliver that outside click to the retry ownership cancellation listener. A proposed direct-callback fixture covering both empty and retained cards hit its outer limiter timeout before producing assertions; that fixture expansion was reverted. The committed single empty-feed case remains the verified result. No retained-feed pass is claimed from this rerun. Pairwise merge-tree checks with the frame, detail and flow branches are clean.

## Round 27: repeated confirmation expiry

An independent state review found that two identical success messages did not restart the four-second expiry timer. Adding Van 0, waiting three seconds and then adding Van 1 showed “Added to my objects.” for only one more second because React ignored the repeated string state. Commit `763d9785e6` stores each notice update as a new reducer state, so the expiry effect is re-armed even when the text repeats. A paused-clock Chromium regression fails before and passes after; follow-up `ec1b55c6d7` waits for the second membership response before advancing the paused clock, and the eight-file state, retry and menu batch passes 16 tests with 97 assertions. The notice, save-focus and panel suites pass four tests with 18 assertions. Before and after pixels remain N/A because the public sources do not show this confirmation state.
