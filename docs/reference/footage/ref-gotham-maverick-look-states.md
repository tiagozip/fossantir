# Maverick non-default states

## Scope and sources

This pass covers the detection panel, selection, image strip, legend, menus, hover, focus, loading and empty states of `/workspace/maverick`. The app is original code; no private instance was accessed.

- [Gotham G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf), page 15: FMV tagging figure, a useful shared-chrome proxy but **not** a Maverick image or an open-state reference. The figure contains military material; none was copied.
- [Gotham app notes](../../apps/gotham.md), reference section: records that previously collected Maverick candidates depict FMV or Workbench, not Maverick.
- Public video title searches for Maverick demo, AIPCon, DevCon, developer deskside, imagery detections and product walkthrough returned unrelated material or military demos, not an identifiable civilian Maverick state. No video was downloaded. Official documentation sitemap searches returned media-set documentation, not the detection-review interface.

The detail pass independently identified the page 15 embedded figure as 1154 × 644. It does not establish a Maverick menu or state. Further direct visual comparison requires a public, civilian, same-state Maverick capture.

## Comparison and inventory

Operator decision #41885 approves evidence-limited completion of the owned states below. They follow the neighboring Blueprint controls and are verified locally. No remaining owned surface has a public comparison frame; shared artifact dialogs are outside this scope.

A local Chromium capture at 1154 × 644 shows a selected detection card, imagery canvas, class legend, transport bar and image strip. The Actions popover opens with `Confirm all shown` and `Dismiss all shown`. These observations are local only; they are not claims about the real product. No matching public Maverick image was found, so before/after pixelmatch cannot be calculated. A comparison to the FMV figure would conflate different applications and content.

| Surface or state | Before | After | Evidence and status |
| --- | --- | --- | --- |
| Detection cards: collapsed, selected, hover, keyboard focus and confirmed/dismissed | N/A | N/A | No direct state reference. Selected card border remains visible on hover in local CSS. Selection and review workflows owned by flows pass. |
| Actions, Show and classification popovers; tooltip | N/A | N/A | Evidence-limited. The three Blueprint menus open with the expected local controls; image thumbnails retain native title hints. Bulk review commands are disabled when no visible pending detection can be changed. |
| Image box selected, hover and focus; show/hide boxes | N/A | N/A | No public same-state capture. Local selected highlight persists on hover and keyboard focus is visible. |
| AI detections legend checked and unchecked | N/A | N/A | FMV is a proxy only. Checkbox filtering and empty state checked locally. |
| Image strip selection, hover, focus and navigation | N/A | N/A | No direct image-strip reference. Production CSS keeps the selected border when hovered, verified locally. |
| Initial loading, failure, retry and empty data | N/A | N/A | No public state. Local loading failure and retry tested. |
| Empty filter result and no image selected | N/A | N/A | Evidence-limited. A successful empty dataset was tested locally; filtered detections and empty image views offer Blueprint recovery actions. |
| Dialogs | N/A | N/A | No Maverick-specific dialog in this component; shared artifact dialogs are owned by shell. |

## Local defects fixed

Any failed initial ontology object request previously left the spinner visible indefinitely. The loading spinner now exposes a named status; failure shows `Could not load images` and an in-place `Retry`. Retry reissues the requests, and a successful empty response remains distinct from failure. Effect cleanup prevents a late result updating an unmounted component. This is recovery behavior, not a visual parity claim.

`server/test/gotham-maverick-load-state.test.ts` exercises a 503, the error, a held retry with its loading status, and a successful empty result in mounted Chromium. Run against an isolated Gotham server:

```sh
MAVERICK_STATES_ORIGIN=http://localhost:8958 FOSSANTIR_ADMIN_PASSWORD=maverick-states-local \
  bun test --timeout 60000 server/test/gotham-maverick-load-state.test.ts
```

Result: 1 test, 3 assertions passed. The credential-free mounted selection-state suite also now exercises a 503, retry, held loading status and successful empty response, so regression coverage does not require a seeded database. Biome checked the changed component and test.

The selected detection box also lost its fill and thick border under the pointer because the generic hover selector overrode the selected rule. A more specific selected rule preserves its 3 px border and fill on hover and active press. The dismissed box's dashed border also became solid on hover because of the same specificity issue; it now stays dashed. A Chromium regression with the production Blueprint and Maverick styles failed before (2 px and transparent for the selected box, solid for the dismissed box on hover) and passes after (1 test, 9 assertions, including selected image-strip and card hover). Run it with:

```sh
bun test --timeout 60000 server/test/gotham-maverick-selected-hover.test.ts
```

Detection cards now expose their expanded state; image boxes and strip thumbnails expose which item is selected, and thumbnails have accessible names. `server/test/gotham-maverick-selection-state.test.ts` mounts the real component with two local fixture images and verifies selection transitions, hide/show overlay, legend filters and their empty state, and all three open popovers (1 test, 39 assertions). The Min confidence slider handle now has an accessible name and exposes its current value. A filtered-empty detection panel offers `Clear detection filters`, restoring the legend classes and removing the confidence threshold without changing images. When the image view filters to zero images, the stage shows `No images match this view` and a `Show all images` action while keeping `No image selected` for an empty dataset. The panel distinguishes `No detections to display.` in an empty image view from `No images available.` for an empty dataset. The same mounted suite reloads with a successful empty ontology response and checks that neither filter-recovery action appears when no images exist. This is accessibility coverage, not a sourced visual comparison.

The selected canvas box's permanent dark outline also suppressed Blueprint's keyboard focus ring. The focused selected box now has the same blue 2 px ring as other controls, with an offset. `server/test/gotham-maverick-focus.test.ts` exercises actual keyboard focus and the production Blueprint, shared Gotham and Maverick CSS. The same keyboard test checks visible 2 px Blueprint focus outlines on the selected image thumbnail and card header. The two CSS tests pass together (2 tests, 18 assertions).

The Actions menu previously left `Confirm all shown` and `Dismiss all shown` enabled in fully reviewed, filtered-empty and image-empty views even though both commands were no-ops. Both menu items now use Blueprint's disabled state unless at least one visible pending detection can be changed. The mounted selection suite checks the commands enabled on a populated image, disabled after confirming every shown detection or filtering to an empty result, and enabled again after resetting a detection. The focused state run passes 3 tests and 67 assertions.

Keyboard retry previously removed its own focused button. During a retry the same Blueprint button remains focusable but unavailable and the named loading status stays visible. On success, focus moves to the Detections panel if it was still on Retry; focus elsewhere is left alone. `server/test/gotham-maverick-retry-focus.test.ts` covers a repeated failure, a held retry and successful empty data. The retry and selection tests pass together (2 tests, 52 assertions). There is no public reference for these transitions.

Confirming from a focused expanded card previously moved selection and removed the focused button, leaving focus on the page body. When a review action removes its focused control, focus now moves to the newly selected card header, or to the Detections panel if no card remains. A mounted Enter regression covers confirmation and focus handoff. The four focused Chromium suites pass with 71 assertions. This local focus fix has no matching public capture.

All three Blueprint review menus now place keyboard focus on their first enabled item when opened and return it to their trigger on Escape. Pointer-opening Actions and pressing `A` before focus settles had accepted a detection behind the menu; the global review shortcut now yields whenever a menu is open. The mounted state test checks the immediate pointer-open sequence, Escape return, and Show/Classification menu focus. Four focused Chromium suites pass with 75 assertions. Public menu pixels remain N/A.

Actions, Show and Classification now share the shell's Up/Down wrapping and Home/End menu traversal, skipping disabled commands. The mounted test covers all three menus, including an Actions menu whose commands are disabled in the empty state. Four focused suites pass with 81 assertions, including preserving an intentional focus move outside the review during a pending retry; public menu-state pixels remain N/A.

Relabeling the selected card to a currently hidden legend class also unmounts the focused Classification item and card body. The focus handoff now covers card, canvas box and popover review controls, returning focus to the new selected card. The mounted regression hides Vessel, relabels from the menu, asserts the card count falls, the newly selected card's Classification trigger remains closed and focus moves to a visible selected card, then restores Vessel. Public pixels for this edge case remain N/A.

The AI detections legend toggle also retains focus and reports its collapsed/expanded state on Enter and Space. The mounted suite checks the four checkboxes disappear and return on keyboard activation. Four focused tests pass with 90 assertions. No published legend alternate-state frame exists for a pixel score.

When no bulk review command is enabled, opening Actions focuses its menu container rather than a disabled item. This follows the shared shell's fallback and keeps Escape available. The empty-filter test verifies the focus state. Product pixels remain N/A.

Image-strip thumbnails retain keyboard focus and update their selected state on both Enter and Space. The mounted selection fixture covers both keys and returns to pointer selection afterward. Canvas box buttons also preserve focus and update selection on Enter and Space. The eye toggle keeps focus and updates its accessible name as Enter hides and Space restores overlays. Together with Reset focus after settled menu close, the final four focused suites pass with 100 assertions.

An independent mounted audit reproduced four additional focus losses: empty-state recovery buttons removed on activation, card actions removed on J/K navigation, arrow selection leaving focus on the old collapsed card header, and transport buttons disabling themselves at a queue boundary. Navigation now records the originating control and restores focus to the selected card only if it was removed, disabled or remained on the prior card header. Intentional focus moves elsewhere are preserved. Both recovery actions, card header/action navigation and Last image keyboard activation are covered by the mounted fixture. Stepping detections with `J`/`K` or arrows from a focused canvas box also moves focus to the newly selected box rather than leaving it on the previous box. Four focused suites pass with 108 assertions. A menu close synchronization was corrected rather than weakening the recovery focus assertion.

A second independent audit reproduced outside-click focus theft in all three popovers: the clicked input briefly received focus, then Blueprint returned focus to the old trigger. Popovers now distinguish pointer dismissal from Escape, preserving a newer focus destination and restoring the clicked control when needed. Reopening Show or Classification also focuses the active choice rather than the first option. Mounted tests cover outside input dismissal for all three menus and active choices for Show/Classification. Four focused suites pass with 114 assertions, including dismissal onto an external button; no direct product menu-state image is available.

The state audit is complete with evidence limits. Surfaces without a public same-state reference follow the adjacent Blueprint and Gotham conventions. Their pixel comparisons remain N/A; the local checks do not establish an exact product match.

## Round 23: immediate menu exit

Four renewed bounded public title searches covered imagery detection review, Confirm/Dismiss detections, Foundry computer vision review and AIP vision demos. They returned unrelated products or excluded military material; no video was downloaded. The public `/docs/gotham/maverick/` URL still responds with a Page Not Found document. The existing FMV proxy is not a Maverick state and cannot supply matching pixels. Every inventory row above remains N/A before and after, not 0% and not a certified product match.

A production-component Chromium regression reproduced Actions returning focus to its trigger after Escape followed immediately by Tab, particularly on the second opening. Blueprint forces delayed focus restoration for Escape even when `shouldReturnFocusOnClose` is false. Waiting for the menu transition before pressing Tab hid the defect.

The three review popovers now control their own Escape close: focus returns synchronously to the opening trigger and the closing portal becomes inert, so the following Tab reaches the next ordinary control. Opening removes inert again. Outside-click dismissal continues to preserve the clicked input or button and Show/Classification still focus their active item. The controlled close also tolerates Blueprint invoking `onClose` without an event. No CSS, menu labels, frame geometry or review persistence changed.

`server/test/gotham-maverick-menu-exit.test.ts` checks all three menus across repeated open, Escape, immediate Tab or Shift+Tab, direct Tab or Shift+Tab from a focused menu item, immediate Enter reopen before the closing transition finishes, releasing a held Space key (pressed inside the menu or held from the opening trigger press across Escape, auto-repeat keydown and outside non-interactive dismissal) without reopening the trigger while preserving a fresh Space reopen, direct pointer switching between menus, and full transition removal. The initial Actions-only 30-cycle stress run passed; the final three-menu regression passes 57 assertions, including direct and post-Escape Tab/Shift+Tab traversal, immediate Enter-then-Tab before menu focus settles, reopening without an inert portal, ignoring repeated Space keydown and stale Space keyup clicks, and switching directly from Actions to Show without delayed focus theft. Combined selected/hover/focus/retry/exit verification passes 5 tests and 172 assertions through the slot limiter. Biome 2.3.6 reports no errors or warnings on the changed runtime and test. Composing all four Maverick branches (`states`, `frame`, `detail` and `flows`) merges with zero conflicts and passes 7 mounted suites and 653 assertions.

The Round 23 isolated real server on port 8958 also passed initial failure, held Retry loading and successful empty result in Chromium: 1 test, 3 assertions. Authenticated local captures at 1154 × 644 record the populated selected review and open Actions state. These captures are local diagnostics only and were not committed. The public comparison remains N/A because there is no same-state civilian product reference. Exact hover, selected, focus, open-menu, tooltip, loading, empty and error parity cannot be certified from this evidence; shared artifact dialogs remain outside this component's ownership.

## Round 24 recheck

The source limit remains unchanged. Fetching the public `/docs/gotham/maverick/` page returned a Page Not Found document. Exact web queries for Gotham Maverick detections and civilian imagery review failed at the search gateway; an exact image query for Maverick AI detections returned nothing. The title-search attempt was tooling-limited: `yt-dlp` was absent from PATH, and the bounded `uvx --from yt-dlp yt-dlp` attempt produced no titles before its timeout. This is not evidence that a public recording cannot exist. The frame and detail owners independently renewed public searches and still identified only the existing FMV proxies. No public footage was downloaded or used to infer a menu, state or gesture.

All rows in the inventory remain **N/A before → N/A after**. No product pixelmatch percentage can be computed without a civilian same-app, same-state frame. Comparing the review against the page 15 Video figure would not satisfy that requirement. No speculative runtime restyling was made in this pass. A subsequently reproduced history-menu state defect was fixed without changing appearance, as recorded below.

Fresh slot-limited verification ran the five owned mounted suites. Focus, selected-hover and retry-focus passed; selection-state and menu-exit reached the 60-second test limit without a failed assertion (3 pass, 2 timeouts, 144 assertions reached). A later isolated two-file retry again hit the limits (94 assertions reached, no assertion failure). Other individual limiter waits expired before Bun produced output. The host load average was approximately 445–481 during these checks. The prior Round 23 complete result of 5 tests / 172 assertions remains historical, not a fresh full-suite pass.

An isolated production server was started on port 8958 against the assigned Round 24 database. The real-server load-state test also timed out at 60 seconds before recording an assertion; it is not reported as passed or silently skipped. No authenticated screenshot or fresh visual parity result is claimed. The server, assigned database and reference scratch were removed afterward.

### History dismissal follow-up

A new production-component Chromium test reproduced Actions staying open after same-path browser Back, retaining a popover from the previous review state. All three controlled review menus now dismiss on `popstate`. If focus was inside the menu, it returns synchronously to its trigger; an intentionally focused outside input is preserved, and the closing portal becomes inert to avoid delayed focus theft. Listener cleanup follows the existing controlled-menu effect. The new regression exercises Back and Forward across Actions, Show and Classification, including reopening after closure and preserving outside focus. It failed before (`aria-expanded` remained `true`) and passes after: 1 test / 13 assertions. Biome 2.3.6 checks both changed TypeScript files without errors. This is a local state-continuity fix; no public history-state reference exists, so its product comparison remains N/A.

The history regression was extended to open Classification on the second detection before navigating Back. History resets selection to the first card, removing the old Classification trigger, so restoring focus to that trigger still lost focus to the body. The component now records review-local focus before history resets selection, using the existing navigation handoff to reach the replacement card. It does not override outside input focus. This additional case failed before and passes after (1 test / 13 assertions); one intermediate run timed out after 12 assertions under host load. The earlier four-file combined check passed history, focus, selected-hover and retry-focus (4 tests / 37 assertions); the longer existing menu-exit stress case still timed out after 31 assertions without an assertion failure. Biome checks the two changed TypeScript files clean.

Final integration checks passed 16 tests / 115 assertions across history-menu, review navigation, cross-app history, linked-review retry, review writer and image/detection navigation files. A separate six-state-file run passed focus, history-menu, hover and retry-focus; the two long selection/menu-exit stress cases again hit 60-second limits (96 assertions reached across the run, no failed assertion). The enabled real-server load-state retry again timed out before assertions; its server and database were removed. Pairwise `git merge-tree --write-tree` checks against the current frame, detail and flows branches returned zero conflicts. Shared team checklist and inbox were re-read; there is no unanswered teammate request or unassigned state surface. Source-only scratch was removed again after the final docs check.

The owned surface checklist is complete as an evidence inventory, with the earlier operator evidence-limited disposition #41885 retained. Literal 1:1 state parity remains unverified. Further source-supported work requires an identifiable public civilian Maverick review showing its non-default states; host-limited test reruns are separately recorded above.

Final adjacent geometry verification passed frame geometry, frame rules, history-menu, hover, focus and retry (13 passed / 1 detail timeout, 146 assertions). The long detail case also timed out on a two-file retry after 43 assertions, while history passed again. These runs do not change the evidence-limited product comparisons or claim a full detail pass.

## Round 25 recheck

Renewed public documentation checks (`/docs/gotham/maverick/overview/` still returns a Page Not Found document), exact image search (`"Gotham" "Maverick" "detections"`, zero results) and exact web search (`"Maverick" "Gotham" "image review"`, unrelated entertainment and retail results) found no identifiable civilian Maverick detection-review state capture; `yt-dlp` is absent from PATH. G-Cloud 14 page 15 (`1154 × 644`) and Europa FMV remain Video shared-chrome proxies rather than Maverick state frames, so all before/after product pixelmatch rows in the inventory remain **N/A → N/A** under operator evidence-limited disposition #41885.

An audit of the AI detections legend in `Unreviewed` queue mode reproduced a keyboard focus loss when unchecking the last visible pending class emptied the image queue and unmounted `.gx-mv-canvas`, dropping focus to `document.body`. The legend `Checkbox` in `web/gotham/maverick.tsx` (`763be2030`) now records `navigationFocus.current` before updating `hidden`, preserving focus on the checkbox while an image remains visible and handing focus to the `Detections` panel when the queue empties. `server/test/gotham-maverick-legend-focus.test.ts` failed before the change (`Expected: true, Received: false`) and passes afterward (1 test, 5 assertions). A separate Chromium forced-colors probe confirmed that selected and focused overlay detection boxes (`.gx-mv-box.gx-mv-box-active` and `:focus-visible`) remain distinguishable without additional CSS overrides.

All eight owned state test suites (`8 tests, 193 assertions`) pass through `slot.sh`:
- `gotham-maverick-focus.test.ts`, `gotham-maverick-selected-hover.test.ts`, `gotham-maverick-retry-focus.test.ts` and `gotham-maverick-menu-history.test.ts` (4 tests, 37 assertions)
- `gotham-maverick-selection-state.test.ts` (1 test, 91 assertions)
- `gotham-maverick-menu-exit.test.ts` (1 test, 57 assertions)
- `gotham-maverick-legend-focus.test.ts` (1 test, 5 assertions)
- `gotham-maverick-load-state.test.ts` against an isolated server on port 8958 backed by `fossantir_r25_ref_gotham_maverick_look_states` (1 test, 3 assertions)

Biome 2.3.6 checks all touched code files cleanly. Pairwise `git merge-tree --write-tree` checks against `r25/ref-gotham-maverick-look-frame`, `r25/ref-gotham-maverick-look-detail` and `r25/ref-gotham-maverick-flows` exit 0 with zero conflicts. Port 8958 was stopped, `fossantir_r25_ref_gotham_maverick_look_states` was dropped, and no scratch media remains.

## Round 26 recheck

Renewed public documentation checks (`/docs/gotham/maverick/overview/` and `/docs/gotham/fmv/overview/` return Page Not Found; the public documentation sitemap contains no Maverick path), image searches for Maverick AI detections (unrelated third-party AI detectors or no results) and `yt-dlp` availability (absent from PATH) found no identifiable civilian Maverick detection-review state capture. G-Cloud 14 page 15 (`1154 × 644`) and Europa FMV remain Video shared-chrome proxies rather than civilian Maverick state frames. Every before/after product pixelmatch row in the inventory therefore remains **N/A → N/A** under operator evidence-limited disposition #41885; strict 1:1 visual parity cannot be certified.

### Linked-review Retry focus fix

Auditing non-default error and loading states in `web/gotham/maverick.tsx` reproduced keyboard focus loss on the footer `Retry loading review` button when `?review=<rid>` fails to load. Passing Blueprint `loading={reviewRetrying}` natively disabled the focused `<button>`, dropping focus to `document.body` during the in-flight request, leaving focus stranded after a repeated failure, and leaving focus on `document.body` when recovery unmounted the button.

Commit `17949673d` keeps Blueprint's `.bp6-loading` and `.bp6-button-spinner` visual state using `aria-disabled={reviewRetrying}` and `aria-busy={reviewRetrying}` without natively disabling the control, ignores duplicate activations while retrying, preserves focus on the button through held and failed retries, hands focus to the selected detection card header (or the `Detections` panel when no images are loaded) on recovery, and leaves intentionally moved outside focus untouched.

`server/test/gotham-maverick-linked-retry-focus.test.ts` failed before the fix (`Expected: true, Received: false` during the held retry) and passes afterward (1 test, 12 assertions), covering held focus, `aria-disabled` and `aria-busy`, duplicate `Enter` suppression, 260 px compact footer containment while loading, repeated failure, empty-dataset panel handoff, outside-focus preservation and populated-card handoff. The frame owner also verified `17949673d` against `server/test/gotham-maverick-review-retry.test.ts` (1 test, 9 assertions).

Post-fix slot-limited verification (`PLAYWRIGHT_MODULE=playwright bun test --timeout 60000`) passed all eight mounted state suites (`8 tests, 202 assertions`):
- `gotham-maverick-linked-retry-focus.test.ts` (1 test, 12 assertions)
- `gotham-maverick-retry-focus.test.ts` and `gotham-maverick-menu-history.test.ts` (2 tests, 19 assertions)
- `gotham-maverick-selection-state.test.ts` (1 test, 91 assertions)
- `gotham-maverick-menu-exit.test.ts` (1 test, 57 assertions)
- `gotham-maverick-focus.test.ts`, `gotham-maverick-selected-hover.test.ts` and `gotham-maverick-legend-focus.test.ts` (3 tests, 23 assertions)

Against an isolated port 8958 server backed by `fossantir_r26_ref_gotham_maverick_look_states` (verified admin login HTTP 200 and `/workspace/maverick` 302 to `/workspace/maverick/`), `gotham-maverick-load-state.test.ts` timed out after 120 s waiting for initial page render under host load ~355; it is recorded as timed out rather than claimed green.

A separate keyboard probe reproduced `Classification` menu-item `Enter` followed immediately by `Tab` skipping the next control during Blueprint's closing transition. A prototype synchronous focus handoff in `useMenuFocus.onInteraction` caused `Show` to reopen on `Home` + `Enter` and was reverted cleanly rather than introducing a regression; closing-transition `Enter` + immediate `Tab` remained open until Round 27, when commit `3972a7264b` fixed it as recorded below.

Biome 2.3.6 checks `web/gotham/maverick.tsx` and `server/test/gotham-maverick-linked-retry-focus.test.ts` cleanly. Pairwise `git merge-tree --write-tree` checks against `r26/ref-gotham-maverick-look-frame`, `r26/ref-gotham-maverick-look-detail` and `r26/ref-gotham-maverick-flows` exit 0 with zero conflicts. Port 8958 was stopped, `fossantir_r26_ref_gotham_maverick_look_states` was dropped, and `/tmp/ref-ref-gotham-maverick-look-states` was removed.

## Round 27 recheck

The public Maverick overview still resolves to a Page Not Found document. Exact public web and image queries for `Maverick`, `AI detections`, `detection review`, `Confirm` and `Dismiss` returned no identifiable same-app civilian state. A bounded video-title search returned defense material or unrelated results, which were not downloaded. The G-Cloud 14 page 15 and Europa captures remain Video proxies rather than Maverick. Under operator rule #80162, every non-default surface in the inventory is closed evidence-limited against the adjacent Blueprint conventions. Its product pixelmatch remains **N/A → N/A**; no cross-application or synthetic score is presented as product parity.

### Input-method-safe menus

All three review menus consumed Arrow, Home, End, Escape and Tab while an input method was composing. Blueprint menu items also synthesized a click for composing Enter or Space before the bubbling menu handler could see the event. Commits `22505c97db` and `73508f0dce` ignore both native composing events and legacy key code 229, and intercept composing activation at menu capture without affecting ordinary keyboard activation. `server/test/gotham-maverick-menu-composition.test.ts` verifies both composition representations and all eight keys for Actions, Show and Classification in the production component. A later audit found that composing Enter or Space on a focused closed trigger still opened its menu through Blueprint's trigger keyboard handler; commit `0b9b3a6bd9` ignores those events in the controlled interaction handler. The regression now checks every closed trigger before the open-menu keys (1 test, 76 assertions; with select-focus and exit stress, 3 tests and 146 assertions).

Classification selection followed immediately by Tab could also skip the next control because focus remained inside the closing inert portal. An unconditional trigger handoff reopened the menu on Blueprint's Enter release. Commit `3972a7264b` tracks held Enter and Space, synchronously restores the trigger only for a menu-local selection close, makes that portal inert and suppresses only the stale release click. The paused-clock regression covers Show and Classification with Enter then Tab and Space then Shift+Tab, plus Actions becoming disabled after bulk confirmation without losing the next Tab stop (1 test, 13 assertions). Menu composition and history pass together with 64 assertions; the existing 57-assertion repeated Escape, Tab, held Space and portal-reopen stress test passes in isolation. One combined run reached the menu-exit test's 60-second limit under host load after the other two tests passed; it had no failed assertion and the isolated rerun supersedes it.

The isolated production server on port 8958 passed the initial failure, held Retry loading and successful empty result check (1 test, 3 assertions). Commit `d44c26fd65` also marks the initial Retry button busy and Blueprint-disabled (`aria-busy` and `.bp6-disabled`) during an in-flight retry without natively disabling focus, and clears both if the retry fails again (`gotham-maverick-retry-focus.test.ts`, 1 test, 10 assertions; `gotham-maverick-loading-frame.test.ts`, 1 test, 5 assertions). Public read-only view already hid the Confirm, Dismiss, Reset, Actions and Classification controls, so the transport hint row now omits the unavailable `A`, `R` and `1`-`4` labels while keeping `N`/`P` image navigation (`gotham-maverick-readonly-hints.test.ts`, 1 test, 10 assertions). The final full mounted state batch passes all eleven owned files with 305 assertions, covering selection, hover, focus, menus, history, input methods, loading, Retry, read-only hints and legend queue removal. Biome 2.3.6 checks the touched runtime and tests cleanly. No menu wording or geometry changed, and no public product state exists from which to calculate a before/after pixel percentage.

A disposable four-owner composition merged the latest flows, detail and frame branches sequentially with this branch. Menu composition/selection, read-only hints, navigation, legend/filter/slider boundaries and review-button contrast passed 16 tests and 244 assertions. An octopus merge first refused the shared report append; sequential ort merges retained all reports without conflict. The disposable worktree was removed. Pairwise merge-trees against the three sibling branches also exit 0. An independent review found no concrete defect in the menu-selection focus handoff, including disabled commands, removed classification triggers and outside-focus preservation.

## Round 28 recheck

Renewed public documentation checks confirm that `/docs/gotham/maverick/` and `/docs/gotham/maverick/overview/` redirect to `/docs/404`, and `sitemap.xml` contains no Maverick or FMV path under `/docs/gotham/` (only API reference and search pages). Exact public web and image queries for pltcorp Gotham Maverick `AI detections`, `Detections`, `Confirm` and `Dismiss`, plus three bounded `uvx --offline yt-dlp` title searches (`maverick demo`, `AIPCon imagery detection review` and `developer deskside imagery`), returned only excluded military footage or Foundry Workshop, pipeline and LLM demos; no video was downloaded. G-Cloud 14 page 15 object 107 (`1154 x 644`), G-Cloud 15 and the Europa FMV clip remain Video proxies rather than civilian Maverick captures. Under operator dispositions #41885 and #80162, every non-default state row in the inventory remains **N/A before -> N/A after**; strict 1:1 product parity cannot be certified without a civilian same-app, same-state reference.

### Disabled-control focus handoff

An audit of keyboard focus across review and history transitions reproduced focus loss when a state update natively disabled the currently focused button in `web/gotham/maverick.tsx`. When React set `disabled` on `Send to Gaia` (after resetting or dismissing the last confirmed detection or stepping Back in history) or on the transport buttons (`Confirm` or `Dismiss` emptying the `Unreviewed` queue, or `Previous image` when the `Unreviewed` queue shrank to a single image), Chromium briefly retained `document.activeElement` on the newly `:disabled` button while `useEffect` ran before dropping focus to `document.body`. Because `restoreReviewFocus` checked only `document.activeElement !== document.body` and `change()` / `restore()` / `onOpen()` did not cover `.gx-mv-panel` header or transport controls across those transitions, keyboard focus fell off the review.

Commit `c55d286601` extends `restoreReviewFocus` to treat a `:disabled` active element the same as `document.body`, and includes `.gx-mv-panel` and `.gx-mv-transport` in the review, linked-open and `popstate` focus-tracking guards while leaving intentional outside focus untouched. `server/test/gotham-maverick-disabled-focus.test.ts` failed before the fix (`Expected: true, Received: false` after `Send to Gaia` became disabled on `U`) and passes afterward (1 test, 18 assertions), covering `Send to Gaia` disabled via browser `Back` and via `U`, `Forward` re-enable, outside-input focus preservation on `Back`, `Previous image` disabled when `Unreviewed` shrinks to one image, and transport `Confirm` (`Enter`) and `Dismiss` (`Space`) handing focus to the `Detections` panel when `Unreviewed` empties.

Slot-limited verification (`PLAYWRIGHT_MODULE=playwright bun test`) passed ten owned mounted state suites (`10 tests, 175 assertions`, zero failed assertions):
- `gotham-maverick-disabled-focus.test.ts` (1 test, 18 assertions)
- `gotham-maverick-menu-composition.test.ts` (1 test, 76 assertions)
- `gotham-maverick-menu-select-focus.test.ts` (1 test, 13 assertions)
- `gotham-maverick-menu-history.test.ts` (1 test, 13 assertions)
- `gotham-maverick-linked-retry-focus.test.ts` (1 test, 12 assertions)
- `gotham-maverick-retry-focus.test.ts` (1 test, 10 assertions)
- `gotham-maverick-readonly-hints.test.ts` (1 test, 10 assertions)
- `gotham-maverick-selected-hover.test.ts` (1 test, 9 assertions)
- `gotham-maverick-focus.test.ts` (1 test, 9 assertions)
- `gotham-maverick-legend-focus.test.ts` (1 test, 5 assertions)

Under shared host CPU contention (`cpu.weight=1`, load ~230-265), the two long multi-loop legacy stress files (`gotham-maverick-selection-state.test.ts` at 19 assertions and `gotham-maverick-menu-exit.test.ts` at 2 assertions) and the live port 8958 `gotham-maverick-load-state.test.ts` run (after port 8958 booted and answered HTTP 302) reached the 240 s preload timeout without any failed assertion; they are recorded as host-load timeouts rather than claimed green.

Biome 2.3.6 checks `web/gotham/maverick.tsx` and `server/test/gotham-maverick-disabled-focus.test.ts` cleanly. Pairwise and four-way sequential `git merge-tree --write-tree` checks against `r28/ref-gotham-maverick-look-frame`, `r28/ref-gotham-maverick-look-detail` and `r28/ref-gotham-maverick-flows` exit 0 with zero conflicts (`b93c3136d7`). Port 8958 was stopped, `fossantir_r28_ref_gotham_maverick_look_states` was dropped, and `/tmp/ref-ref-gotham-maverick-look-states` is absent.

