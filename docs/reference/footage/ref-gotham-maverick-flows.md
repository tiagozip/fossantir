# Maverick interaction review

Scope: what each button, menu, keyboard shortcut and right-click does in `web/gotham/maverick.tsx`, and the order of steps in the detection review. The frame, detail and states agents own layout, component styling and non-default states.

## Sources

| Source | What it shows | Use |
| --- | --- | --- |
| [Europa FMV demo](https://videos.ctfassets.net/xrfr7uokpv1b/17GFdzbC1xNW6v2ul9nl6X/22fd8ea4259b7dba45a445fbd256555d/fmv.mp4), on the public `/platforms/gotham/europa/` page | 1280 × 720, 10.7 s. Frames at 0, 3, 6 and 9 s. A side panel, a video stage and a timeline. | Shared chrome only. It shows no Maverick screen or interaction sequence. |
| pltcorp G-Cloud 14 Gotham service definition, page 15 ([pdf](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf)) | A still of FMV tagging an observation from an AI detection. | Shows an expanded FMV observation card, but not the preceding clicks or any Maverick menu, shortcut or right-click. |
| Public Gotham docs index (`/docs/gotham/`) | Security and API reference pages only. | No Maverick page. |
| Bundle corpus | A `maverick` registry entry and planning-related links, but no Maverick frontend. | This does not establish a detection-review contract. The local detection review is a civilian design built on the FMV chrome. |
| YouTube searches for Maverick demo, Maven detection review and object detection | Military clips, news and unrelated videos. | None used, and no video downloaded. |

No public source shows a Maverick interaction, so there is nothing to compare our flows with step by step. Round 22 searches for AIPCon Maverick, DevCon FMV detection review and developer deskside imagery found unrelated products or excluded material. The public Gotham Maverick and FMV docs paths return a Page Not Found body despite HTTP 200. Pixel scores for every flow surface are N/A.

## The flow as implemented

1. The app loads airport, tracked asset and store objects and builds an image for each, with 4 to 8 seeded detection boxes.
2. The first card of the first image is selected. Clicking a card head, or a box on the image, selects it.
3. Confirm (or `A`) and Dismiss (or `R`) set the selected box and move to the next one. `U` and the undo button on the review status row reset it. `1` to `4` and the Classification menu relabel it.
4. `J` / `K` or Down / Up move between boxes. `N` / `P` or Right / Left, the four transport arrows and clicking a thumbnail in the strip move between images.
5. Actions > Confirm all shown / Dismiss all shown changes every pending box that the filters show on the current image.
6. Show (All images, Unreviewed, Reviewed) filters images based on whether they have any visible pending boxes. Class checkboxes and Min confidence set which boxes count as visible. The eye button hides the canvas overlays without changing the cards or queue.
7. The first change creates "Detection review" in Home and puts `?review=<rid>` in the url. Later changes update it. Send to Gaia passes images that have confirmed boxes, and Open dossier opens the current image's object.

The image review has no custom right-click menu or image/box drag. No reference shows one, so none was added. The Blueprint Min confidence control supports pointer dragging.

## Gaps found and fixed

| Gap | Fix |
| --- | --- |
| Confirming quickly before the first create returned sent two POSTs and made two "Detection review" files. Overlapping PUTs could also undo each other's boxes. | `web/gotham/maverick-review.ts` `reviewWriter` keeps the latest local images, creates the review once, queues later writes per review and ignores responses from a review that is no longer open. |
| A failed save showed "Could not save" and left nothing to retry. The draft lived only in the review response. | The draft stays in local state and in the writer. Artifact actions > Save sends it again. The status uses an `output` element and shows "Saving…" while a write runs. |
| Opening `?review=<rid>` and confirming before the review loaded created a new, unrelated review and replaced the URL. A failed linked-review GET had no error or retry UI. | While the URL names a review that is not loaded yet, writes are blocked. A failed GET shows Could not load review and Retry; repeated failure remains retryable and success opens the exact linked review without creating or replacing it. |
| An in-flight save could replace a newly navigated review URL before the linked review finished loading. Returning via browser history to a URL with no review kept writing to the last file. | Save callbacks check the current review link before updating the UI. A fresh history entry without a review starts its own draft; Back to the originating entry instead restores its draft. |
| Clearing the draft on cross-app navigation discarded queued changes before the initial create finished. Switching to another saved review also canceled queued changes for the old one. | Each draft owns its pending queue. Queued updates finish against the original review, including one created after navigation, without replacing the currently open draft. Cross-app navigation does not clear the draft. |
| Reopening the same review while its earlier PUT was pending or after a failed PUT could load a stale server snapshot and hide unsaved changes. | Pending and failed drafts are retained by review ID when reopened, so local changes remain visible and are retryable. The status restores Saving or Could not save as appropriate. |
| Ctrl+A, Cmd+R and similar browser shortcuts also confirmed or dismissed the selected box. | Shortcuts are ignored when Ctrl, Cmd or Alt is held. |
| Arrow keys also scrolled the page or the card list. | Arrow shortcuts call `preventDefault`. |
| Slider arrows changed the confidence and navigated images at the same time; menu keystrokes could review boxes behind the popover. | Global shortcuts ignore events already handled by controls and events originating in sliders, menus, dialogs, selects and editable fields. |
| Completing the last image in a filtered queue could show an out-of-range counter and Previous could skip an image. The selected box index could similarly become stale after filtering. | Counter, transport and box navigation use the clamped visible indices. A mounted test confirms the last unreviewed image, checks the new count and moves to the immediately preceding image. |
| Transport buttons and keyboard navigation (`N`/`P`, Left/Right, `J`/`K`, Up/Down) could select an image thumbnail or detection card outside the scrollable viewport without scrolling it into view. | `web/gotham/maverick.tsx` scrolls the horizontal image strip and the detection card list to reveal the selected thumbnail or card header when the active selection changes. |
| `P` / Left on the first image and `N` / Right on the last image reset the selected detection to the first card even though the corresponding transport button was disabled and no image navigation occurred. | Boundary image navigation is now a no-op. The selected image, selected detection and keyboard focus remain unchanged. |
| Holding `A` or `R` let OS key auto-repeat apply a second and third review action to the newly selected detections, including across image boundaries. | Repeated status and classification shortcut events are ignored. A mounted Chromium regression holds `R` through three trusted keydown events and checks that only one card is dismissed. |
| Malformed stored labels or statuses were spread onto boxes as they were. | Stored entries are normalized: unknown labels fall back to the model label, and unknown statuses become unreviewed. |

## Tests

- `server/test/gotham-maverick-review.test.ts`: the writer creates once and keeps every change across rapid edits, keeps the draft after a failed create, isolates a newly opened review from older in-flight writes while completing their queues, and normalizes malformed stored data. Switching reviews is tested during an existing-file update and during the first create; reopening a review during a PUT retains its pending draft. 8 tests.
- `server/test/gotham-maverick-flows.test.ts`: mounted Chromium against a real server. Rapid confirms create one review and survive a reload. A failed save is retried with Artifact actions > Save. A pending `?review=` blocks writes. The test runs the keyboard shortcuts in order (modifier ignored, relabel, confirm and advance, move back, reset, dismiss, next and previous image). It also covers slider/menu keyboard isolation, Hide and Show detections, toggling a legend checkbox, Actions > Confirm all shown, the Show filter, clicking a thumbnail and Send to Gaia with the workspace refs. It verifies first/previous/next/last transport boundary states and the current image's Open dossier deep link. Classification, Dismiss all shown and Reset are tested through persisted read-back and reload. A filtered queue test covers shrinking the queue at its final image. 9 tests.
- `server/test/gotham-maverick-navigation.test.ts`: mounted Chromium with production Blueprint and Maverick CSS. Jumping to the last or first image and stepping with `P`, `J` and `K` keep the selected thumbnail and selected card header inside their scroll panes. At the first and last image, `P` / Left and `N` / Right preserve the second selected detection and its focus. Holding `R` through repeat events dismisses only one detection. Dragging Min confidence to 100% filters detections without changing the active image before Clear detection filters restores them. 1 test.
- Dedicated verification against `http://localhost:8959/workspace/maverick` on `fossantir_r21_ref_gotham_maverick_flows` confirmed 52 seeded images, 5 detection cards on the first image, and single-review creation (`ri.gotham-artifact.0-0.maverick-review.<uuid>`) on keyboard confirm (`A`).

- `server/test/gotham-maverick-review-navigation.test.ts`: holds review create and linked-review load responses in Chromium. Releasing the earlier save cannot overwrite the pending review URL. Leaving the loaded review via browser history and confirming creates a separate draft. 1 test.

- `server/test/gotham-maverick-review-navigation-loss.test.ts`: holds the initial create across a conditional Maverick unmount. Back before or after the create resolves restores both image edits. A confirmation made immediately after Back, even before the create response, updates the same review. Forward retains the original Dossier URL. 2 cases.
- `server/test/gotham-maverick-review-retry.test.ts`: mounts production CSS at a compact height and 260 px panel, verifies the failed linked-review footer is contained, Retry can fail and succeed, writes remain blocked, and the original URL is retained. 1 test.

Final slot-limited verification after the queued-draft follow-ups: 12 isolated tests and 65 assertions, plus 9 real-server flow tests and 45 assertions after the linked-review retry fix, pass. A combined run had five initial card-load timeouts under shared-machine load; the full real-server file passed on its own afterward. An earlier setup hook was blocked by shared PostgreSQL CheckpointStart/Done waits, before any assertion ran; it passed after recovery. A separate Round 22 Chromium check against port 8959 loaded 52 images and 5 initial detection cards, revealed the last thumbnail on transport, and created a review on `A`. Port 8959, task/test databases and reference scratch were cleared afterward.

## Surface checklist

| Surface | Behaviour | Test | Diff before | Diff after |
| --- | --- | --- | --- | --- |
| Detection cards and Classification menu | Confirm, relabel, dismiss-all and reset tested through persisted read-back | flows, review | N/A | N/A |
| Actions menu | Confirm all shown and Dismiss all shown tested | flows | N/A | N/A |
| Show menu | Existing; Reviewed and All images tested | flows | N/A | N/A |
| Canvas boxes | Existing; eye toggle tested | flows | N/A | N/A |
| AI detections legend checkboxes, Min confidence slider | Legend toggle, keyboard threshold filtering and pointer dragging tested | flows, navigation | N/A | N/A |
| Transport | Confirm and all four image transport buttons tested, including queue boundaries and strip scroll reveal | flows, navigation | N/A | N/A |
| Image strip thumbnails | Selection and horizontal reveal tested | flows, navigation | N/A | N/A |
| Keyboard shortcuts | fixed, tested, including card and strip reveal | flows, navigation | N/A | N/A |
| Save, retry and linked review | fixed, tested | flows, review | N/A | N/A |
| Send to Gaia, Open dossier | Both tested in mounted Chromium | flows | N/A | N/A |
| Image/box right-click and drag | not built, no reference | none | N/A | N/A |
| Loading failure and retry | states agent, b28399716 | gotham-maverick-load-state | N/A | N/A |

## Round 23 interaction checks

Renewed public title searches for Maverick detection review, imagery AI detections, AIPCon, DevCon, developer deskside and image strip found no civilian review sequence. The Europa video and G-Cloud 14 page 15 remain FMV references, not a basis for Maverick workflow or pixel comparisons. No new gestures were inferred from them.

| Local gap | Result |
| --- | --- |
| A linked-review GET captured before a PUT could arrive after it completed and restore older statuses. A second stale response could do the same if the first changed the cached revision. | The writer preserves the newer saved draft and revision over older or timestamp-tied responses. The regressions deliver two older responses after the save, then write another image and check both confirmations survived; a separate test covers equal-millisecond timestamps. A newer server response still replaces a clean draft. |
| Completing the final image in Unreviewed hid the save status, including a failed write. | The footer remains visible while it has a save message even when the queue is empty. A mounted regression forces a failed write and checks the message without changing the filter. |
| Confirming the last visible pending detection carried the previous detection index into the next image. | When confirmation or dismissal removes the image from Unreviewed, the next image starts at its first visible detection, as it does with the transport. The mounted test reviews the first image, checks the new selection, then verifies the last-image counter and Previous behavior. |
| The cross-app draft identity used `crypto.randomUUID`, which is unavailable on ordinary non-loopback HTTP origins, so Confirm failed before writing. | The draft token uses `crypto.getRandomValues`, available on plain HTTP. The conditional-unmount regression runs at an intentionally insecure `maverick.test` origin, verifies saving, Back and same-review updates. |

After the history follow-up, the six scoped flow files pass 25 tests and 148 assertions through the slot limiter: five mounted/writer files pass 15 / 102, and the authenticated production-shell flow file passes 10 / 48. A combined run hit a server setup timeout during shared PostgreSQL checkpoint waits; both subsets passed separately. The isolated server booted on port 8959, and the authenticated flow suite used a separate disposable database. All product comparison cells above remain N/A.

## Round 24 interaction checks

The public `/docs/gotham/maverick/overview/` URL still serves a page-not-found title. Four bounded video title searches (demo, AIPCon detection review, DevCon imagery and developer deskside walkthrough) produced no usable civilian review sequence before timeout. The exact web query for `Maverick`, `image strip` and `Gotham` returned unrelated game assets. Nothing in these results identifies which card is selected after Confirm, which shortcuts the product accepts, or whether its image strip supports dragging. No new video was downloaded and no product comparison score changed.

Locally, Maverick listens for keyboard shortcuts even when a detection card has focus. The handler now ignores input-method composition events, including legacy key code 229. In the mounted navigation regression, `R` must leave every card undismissed and Right must leave the same thumbnail selected during composition. A normal `R` immediately afterward must still dismiss one card. This protects the local review from unintended edits; it is not inferred from FMV footage.

In Show > Unreviewed, select the third detection and use Actions > Confirm all shown. The image leaves the queue. Before the fix, detection 3 on the replacement image was selected, skipping its first two cards. Both bulk commands now start the replacement image on detection 1, like individual confirmation. The mounted Chromium regression failed with `3` instead of `1` before the fix, then passed for Confirm all shown and Dismiss all shown (1 test, 5 assertions). This is a local workflow consistency fix, not a product comparison.

## Round 25 source and interaction recheck

The public `/docs/gotham/maverick/overview/` and `/docs/gotham/maverick/` pages still return Page Not Found. The public Gotham docs index does not provide a Maverick workflow. The G-Cloud 14 page 15 image 107 and Europa FMV at 0, 3, 6 and 9 seconds show Video, not the civilian detection review. A bounded YouTube title search could not run because `yt-dlp` is absent from PATH; that tooling limit is not evidence that no other video exists. No new source established a product gesture, so no speculative shortcut, drag or context menu was added. The existing interaction inventory above is a local workflow, not a claim that the real Maverick accepts those exact keys or changes selection in that order.

An audit of the current component covered card and canvas selection, Classification, Actions, Show, the eye toggle, class checkboxes, confidence dragging, four transport buttons, the strip, Confirm, Dismiss, Reset, save/retry, cross-app handoff, keyboard guards and history restoration. Previously fixed queue, composition and held-key regressions remain in source; no additional locally reproducible gap was identified from this pass. The owned tests were submitted through the slot limiter under host load around 370–400. Initial runs emitted only a suite header or expired waiting for a slot. A later writer run passed all 10 tests and 41 assertions. The navigation run passed the composition/repeat and slider-drag tests, but its two longer cases timed out after opening Chromium; Playwright reported the page was closed when Bun's 60-second per-test limit expired. It logged 25 assertions and the outer run timed out at 142 seconds. An isolated bulk retry expired waiting for a slot without starting Bun. These are host-limited runs, not full navigation passes; the prior complete navigation baseline is four tests and 35 assertions.

| Flow surface | Product diff before | Product diff after | Status |
| --- | --- | --- | --- |
| Cards, classification and review actions | N/A | N/A | No same-app gesture or state frame. Local behaviour inventoried and previously regression-tested. |
| Actions, Show, legend, slider and overlays | N/A | N/A | FMV proxy cannot establish Maverick menu contents or gestures. |
| Transport, strip, shortcuts and focus | N/A | N/A | Local boundary and keyboard behaviour verified in earlier mounted regressions, not comparable to product footage. |
| Save, history, Retry, Gaia and dossier handoffs | N/A | N/A | Existing persistence and linked-review tests; no public Maverick flow sequence. |
| Right-click, image/box drag and open states | N/A | N/A | No direct civilian reference; no custom gesture inferred. |

No before/after pixelmatch percentage exists for any row because there is no corresponding product frame. Strict 1:1 interaction parity cannot be certified; comparing the FMV screenshot to Maverick would falsely report a cross-app difference.

### Workspace shortcut boundary

A separate mounted reproduction found that global review shortcuts remained active when keyboard focus was on a button outside Maverick (for example a shared shell control). Pressing `R` there dismissed a detection; Right also navigated the image. The handler now accepts events from inside `.gx-mv` or the document body, preserving unfocused shortcuts while excluding focused shell controls. A production-component fixture adds an external shell button and checks `R` and Right leave the review unchanged there, then `R` still works from a focused card. The isolated test failed before (`1` dismissed versus `0`) and passed after (1 test, 4 assertions). Writer verification passed 10 tests and 41 assertions; the full navigation run passed four tests including this regression, but the pre-existing long scroll/focus case timed out at 60 seconds under shared load, with 26 assertions recorded. Biome 2.3.6 checked both changed TypeScript files. No product shortcut behaviour is inferred from FMV; this fixes a local cross-app edit hazard. Product pixel diff is N/A before and N/A after.

### Further Round 25 verification under shared host load

The authenticated keyboard flow subset passed two tests and 14 assertions: review/relabel/navigation shortcuts and slider/open-menu isolation. Linked-review navigation and conditional-unmount history passed three tests in a four-test run (29 assertions overall). The compact linked-review Retry case failed waiting five seconds for its initial error label under host load above 450; a standalone retry failed at the same five-second wait. The failure occurred before its first behavioural assertion and is not reported as passing. The dedicated long thumbnail/card reveal case also timed out after five assertions within Bun's 60-second per-test limit, while the other four navigation cases passed in the combined run. No assertion was removed or timeout extended. The retry case later passed alone (1 test, 9 assertions). The long thumbnail/card reveal case passed alone (1 test, 18 assertions), and the complete navigation plus writer suite then passed 15 tests and 80 assertions through the limiter, including the shell-focus regression. These successful reruns supersede the saturated-host timeouts; they do not establish a different product sequence.

Three exact image searches for Maverick detection review, image strip and AI detections returned no matching result. The direct docs routes still report Page Not Found. All comparison rows remain N/A before and after, rather than synthetic diffs against FMV.

### Real-server batch capacity

A final 10-case authenticated flow batch could not establish a new pass: browser setup timed out under shared host load around 455, closed its context, and the remaining cases failed immediately on the closed context without reaching their assertions. This is not counted as ten independent workflow defects. The two focused authenticated keyboard/menu cases passed separately (2 tests, 14 assertions); mounted navigation, writer, Retry and history checks are recorded above. No server or source-backed behaviour change follows from the batch setup failure.

## Round 26: queue transitions and shortcut timing

Four YouTube title searches (Maverick demo, imagery review walkthrough, AIPCon imagery detection and developer deskside detection review) found no usable civilian Maverick walkthrough. The public Gotham docs index links to security and API documentation, not a detection-review guide. The [G-Cloud 15 service definition, p. 17](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf#page=17) describes Video tagging but gives no review steps; its image (xref 110) shows Gaia. The G-Cloud 14 p. 15 still (xref 107) and the Europa FMV clip sampled at three-second intervals show a video stage, observation panel and timeline, not the Maverick workflow. No public source establishes a Maverick keyboard map, context menu, image-drag gesture or review sequence. Flow pixel comparisons remain N/A before and after.

| Local reproduction | Result |
| --- | --- |
| In Reviewed, select card 2 and activate Reset. The image leaves the queue, but card 2 stays selected on the replacement image. Relabeling the last visible pending detection into a hidden class in Unreviewed could carry the index across in the same way. | `a099a1095` starts at card 1 whenever an edit removes the active image from its filtered queue. The mounted test verifies both transitions and that keyboard focus returns to the first card after Reset. Before the fix, Reset left card 2 selected. |
| Press `J` immediately after choosing Reviewed from Show. The menu no longer accepts input, but its exit animation can still block the shortcut. | `656f382e3` ignores inert menus in the shortcut guard. Menus that still accept input continue to block review shortcuts. |

The focused Chromium regression passes all nine assertions. The navigation, writer, history and Retry batch passes 20 tests with 126 assertions via the slot limiter. All ten existing real-server flow cases passed across separate runs: eight before a shared-host timeout, then the two remaining cases on focused runs. The live port 8959 check did not reach a populated card, so no assigned-port workflow replay or screenshot comparison is claimed. The frame agent's composed populated and short-viewport suites passed two cases with 383 assertions. Two additional public web and image queries (`"Maverick" "detection review" civilian imagery software` and `"Gotham Maverick" "image strip"`) returned only unrelated third-party tools and zero matching frames. Biome and all three sibling merge checks passed.

| Flow surface | Diff before | Diff after | Disposition |
| --- | --- | --- | --- |
| Detection card selection, Confirm, Dismiss, Reset and Classification menu | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Actions menu (`Confirm all shown`, `Dismiss all shown`) and `Show` queue filter (`All images`, `Unreviewed`, `Reviewed`) | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Canvas detection boxes, eye overlay toggle, `AI detections` legend checkboxes and `Min confidence` slider drag/keys | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Transport buttons (`First`, `Previous`, `Confirm`, `Dismiss`, `Next`, `Last`) and image strip thumbnails | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Keyboard shortcuts (`A`, `R`, `U`, `1`-`4`, `J`/`K`, `N`/`P`, arrows), IME/modifier/shell/closing-menu guards | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Draft creation, serial save queue, `Artifact actions > Save` retry, linked-review `Retry`, browser history, `Send to Gaia` and `Open dossier` | N/A | N/A | evidence-limited (Blueprint conventions, regression-tested) |
| Custom image/box right-click context menu and box/strip drag | N/A | N/A | evidence-limited (no public reference; not inferred) |

## Round 27: focused image-strip navigation

The public Maverick and FMV documentation URLs still serve `Page Not Found`. An exact web search for `"Gotham Maverick" "detection" review civilian` returned unrelated passive-radar, game and commentary pages, while an exact image search for `"Maverick" "AI detections"` returned no results. A bounded developer-deskside YouTube title search returned Foundry overview material and unrelated computer-vision videos. No footage was downloaded. G-Cloud 14 page 15 and Europa remain FMV shared-chrome proxies with no Maverick flow.

A local keyboard audit found that Right or `N` from a focused image-strip thumbnail selected the next image but left focus on the old thumbnail. A subsequent key still navigated because shortcuts are global, but the focused and selected images disagreed for keyboard and assistive-technology users. Image navigation now records a focused thumbnail and moves focus to the newly selected thumbnail after React renders it. Left or `P` returns selection and focus together. The mounted regression failed before the fix and passes afterward; the complete navigation and writer batch passes 17 tests with 94 assertions. This is a Blueprint-consistent local accessibility correction, not a product gesture inferred from unavailable footage. Product pixel comparison remains N/A before and N/A after.

A follow-up keyboard audit found the same selection/focus mismatch when confirming a detection from its focused card or dismissing from its focused image box: selection advanced but focus stayed on the old card or box. The existing navigation focus handoff now follows advancing review actions from those controls, while transport and menu actions retain their own focus behaviour. The regression failed before the fix, then passed for both card and box; navigation, linked-review history and retry pass 11 tests / 80 assertions. Product comparison remains N/A.

An independent no-edit audit found that `U` on a fresh, already unreviewed detection created a new "Detection review" file and added `?review=` although no box changed. The same applied to choosing the existing classification. Non-advancing edits now return early when the patch matches the box. Confirm and Dismiss still write, because they also advance the selection. The mounted regression failed with one create before the fix and now verifies no create or URL change for `U`, choosing the current Classification menu item or pressing its current classification key, then one create on `A`.

Final round 27 verification: navigation, conditional-unmount history, linked navigation and retry pass 12 tests / 97 assertions before the added menu-selection checks; the extended no-op action regression passes 1 / 9 through the limiter; writer passes 10 / 41, and the full authenticated real-server flow suite (`gotham-maverick-flows.test.ts`) passes all 10 tests / 48 assertions on its disposable database. The assigned-port server at 8959 authenticates and renders the empty review with zero stub calls, but the fresh task database has no source objects, so it cannot demonstrate a populated strip or persisted confirm. No populated assigned-port replay is claimed. A scratch script first resolved a different Playwright installation; using the worktree package reached the local app. No code change follows from that tooling issue.

Under operator disposition #80162, all flow surfaces with no public frame close evidence-limited using neighbouring Blueprint conventions. The inventory above covers cards, Classification, Actions, Show, overlays, legend, slider, transport, strip, shortcuts, save/history/retry and cross-app links. Image/box right-click and drag remain uninferred. None has a direct public Maverick comparison; every before/after cell remains N/A. This is not a strict 1:1 product certificate.

## Round 28: source refresh and shortcut audit

`/docs/gotham/maverick/` and `/docs/gotham/fmv/` now redirect to `/docs/404` ("Page Not Found"). A YouTube title search for `palantir maverick` returned military Maven clips (excluded by scope), a film clip, finance commentary and unrelated AIPCon talks. A search for `palantir maverick detection review imagery` returned nothing. No video was downloaded and no new public source shows a Maverick workflow.

A code-reading audit of the global shortcut handler, `change`, `go` and `bulk` in `web/gotham/maverick.tsx` found no new local inconsistency. Modifier, IME, repeat, open-menu, slider and outside-app guards are in place. No-op edits return early, and advancing edits hand focus to the new card or box. Confirm or Dismiss on the last visible detection keeps it selected and does not jump to the next image. No public reference shows auto-advance across images, so none was added. The host load average was about 257 during this round, and sibling agents reported Chromium suites timing out, so no runtime edits were made and no new test pass is claimed. Every flow surface stays N/A before and after, as in the round 26 table.

### Filter changes kept the index, not the detection

Unchecking an `AI detections` class kept the numeric selection index. Hiding a class that came before the selected card then silently selected a different detection, and the card and box pane jumped to it. Moving `Min confidence` always reset to card 1, even when the selected detection was still visible. Both handlers now find the selected detection by id in the newly filtered list and keep it. If it is filtered out, selection falls back to card 1. This is local consistency with the card, box and keyboard selection model, not a product gesture taken from footage. The new `server/test/gotham-maverick-filter-selection.test.ts` failed before the fix (the selected title and confidence changed) and passes after it (1 test, 9 assertions, 263 s under load). The relabel-into-hidden, bulk review and focused-card navigation cases still pass (3 of 3) when run with a longer per-test timeout. The other six navigation cases hit their hard-coded 60 s limit at host load around 260 without failing an assertion, and are not claimed. Pixel comparison stays N/A before and after.

### Show filter kept jumping to the first image

Choosing a Show option always returned to image 1, card 1, even when the current image was still in the new queue. The handler now keeps the current image and detection when it stays in the queue. Otherwise it falls back to image 1, card 1. `Show all images` from the empty view still starts at image 1. A second case in `gotham-maverick-filter-selection.test.ts` failed before the fix (expected Airport 3, got Airport 0) and passes after it. Both cases pass (2 tests, 388 s). The reviewed-reset/relabel and bulk review navigation cases still pass. Pixel comparison stays N/A.

## Still open

- Strict 1:1 certification remains blocked by the lack of a public civilian same-app reference. The real Maverick workflow, its menus and shortcuts remain unknown. Following operator disposition #15875, unmatched surfaces are complete under adjacent Blueprint conventions but remain evidence-limited, not claims of product parity. Renewed exact searches for civilian review, image strip, AI detections and developer deskside produced no identifiable matching screen.
- Box ids come from seeded random boxes, so a stored review only lines up with the same seeded objects.
