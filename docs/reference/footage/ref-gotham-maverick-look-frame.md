# Maverick overall frame footage review

## Result

The public sources reviewed did not contain an identifiable civilian Maverick frame, so no before and after **product** pixel diff could be taken. The desktop frame remains unchanged where the shared FMV chrome supplies only a proxy, not a product comparison. Round 22 fixed compact-window frame overlap and the empty-view toolbar/strip shrink, which need no footage to verify.

Scope: app bar, panels, toolbars, widths, heights, borders and backgrounds in `web/gotham/maverick.tsx` and `web/gotham/maverick.css`. The detail, states and flows agents own card internals, loading and retry, and behaviour.

## Sources

| Source | What was inspected | Use |
| --- | --- | --- |
| [Europa FMV demo](https://videos.ctfassets.net/xrfr7uokpv1b/17GFdzbC1xNW6v2ul9nl6X/22fd8ea4259b7dba45a445fbd256555d/fmv.mp4) | 1280 × 720, 10.7 s. Frames at 2, 4, 6 and 8 s. The 4 s frame was probed for column and row edges. | Chrome reference for the player: dark rails, side panel, video stage, bottom timeline. |
| [Europa detection demo](https://videos.ctfassets.net/xrfr7uokpv1b/3HIn60zGmzKL0pxZtR401w/0fbc2e7074aa7a13c97a97cab48c2b48/ship_detection_PM.mp4) | 2616 × 1636, 17.9 s. Contact sheet every 2 s and a frame at 6 s. | Checked for a detection review screen. It is a map with overlays, not an image review, and it is maritime and military, so nothing was taken from it. |
| [pltcorp Gotham G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf), page 15 image 107 | Native front-on FMV still, 1154 × 644. Tagging panel on the left, split at about x280. The 32 px Tagging header and player title are side by side at y0; no separate global app bar is visible. Context row in the panel, timeline below the player. | A stronger FMV chrome proxy than perspective Europa video, but **not** Maverick. No detection-review panel, image strip or review controls are shown. |
| [pltcorp G-Cloud 15 Platform service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/537897689861072-service-definition-document-2026-01-29-1213.pdf), pages 4, 7–9, 11, 16–17 | This PDF is byte-identical to the already reviewed 131276691828957 service definition. Independently rechecked all seven large embedded UI figures (xrefs 81, 86, 88, 90, 99, 107, 110) and searched page text for Maverick. The FMV description on page 17 has no video-player figure. | Figures depict other apps and workflows, not a civilian Maverick detection-review frame; the product score remains N/A. |

The Europa page also lists Chat, audio and diagram videos. They show other apps and were not used.

## What the FMV frame measures

At 1280 × 720, frame at 4 s:

- Rows: the page content stops being chrome at y = 72, where the video image starts. Our app bar (32 px) plus the stage toolbar (40 px) also end at y = 72.
- The bottom block begins near y = 600 and runs to the frame bottom, about 115 px. Ours is a 40 px transport bar and a 92 px strip, 132 px in total, starting at y = 588.
- Columns: a rail ends near x = 60, the side panel ends near x = 277, and the image stage runs to about x = 1216 with a narrow rail after it. Panel and rails are `#13171b` to `#1e2428`; the stage background is `#0b1117`.

The recording scale and its browser zoom are unknown, so the 217 px panel cannot be converted to a Maverick width. Our 330 px panel holds the detection cards with a thumbnail, two lines of text, a number badge and a chevron, which the FMV panel's rows don't have, so narrowing it to 217 px would clip them.

## Gaps

| Gap | Status |
| --- | --- |
| Header band height (72 px) | Matches the FMV frame. |
| Bottom block 132 px against about 115 px in FMV | Not changed. Ours holds a transport bar with keyboard hints and a thumbnail strip with a status badge, which FMV doesn't. |
| Panel width 330 px against 217 px at unknown scale | Not changed, see above. |
| Panel, rail and stage colours | Ours use Blueprint dark grays (`#252a31`, `#1c2127`, `#111418`), a little lighter than the FMV frame. Not changed: video compression and unknown colour management make a few levels unreliable. |
| Pixelmatch before and after for every surface | N/A. The search found no comparable public Maverick capture. A 1154 × 644 *local-to-local* pixelmatch reports 0 / 743,176 changed pixels across the compact-only fix; this measures desktop non-regression, **not** product parity. |

## Local baseline

At 1280 × 720 in Chromium: panel 330 px wide from y = 32, panel head 40 px, action bar 40 px, blue context bar 32 px, stage from x = 330, stage toolbar 40 px, canvas 516 px high, transport 40 px at y = 588, strip 92 px at y = 628. On authenticated port 8956 at the PDF native viewport **1154 × 644**, the actual review panel is x0–323, stage x323–1154, toolbar y32–72, canvas y72–512, transport y512–552, strip y552–644. These are our app measurements, not PDF parity. The FMV figure has a 280 px Tagging panel and a 95 px timeline, a different component and function.

## Narrow windows

Measured at 1920, 1280, 1024, 800 and 600 px wide. The 330 px panel took 41% of an 800 px window and the Actions and Show row overflowed. Fixes in `web/gotham/maverick.css`, covered by `server/test/gotham-maverick-frame.test.ts` for the rules and `server/test/gotham-maverick-frame-geometry.test.ts` in Chromium:

- The panel is `clamp(260px, 28vw, 330px)` wide, so it is still 330 px at 1280 × 720 and wider.
- The panel bar clips and the select buttons can shrink to an ellipsis, so the row no longer overflows at 260 px.
- The image is sized from the canvas as a size container, `min(100cqw, 100cqh, 768px)` square. Before, a canvas shorter than 768 px at 1280 × 720 (516 px high) kept a 768 px image and clipped the lower detection boxes, and a narrow one stretched it. It now fits at every size from 600 to 1920 px wide, and stays 768 px when there is room.
- The stage toolbar title clips to 30vw with an ellipsis, so a long object title can't push the min confidence slider off the bar.
- The stage is a size container and hides the key hints under 640 px, which stops the transport bar overflowing at 600 px.

The Chromium test also checks that the Actions and Show menus still open inside the viewport at 1280 × 720 and 800 × 600, because the clipped bar could otherwise have hidden them. Blueprint portals them, so they are unaffected.

## Polish sweep

Checked at 1920 × 1080, 1280 × 720, 1440 × 400, 1024 × 600, 800 × 600, 700 × 420 and 600 × 380 for clipped labels, overlaps, doubled borders and dead controls.

| Finding | Fix |
| --- | --- |
| In windows under about 700 px high the AI detections legend (122 px) covers a third of the image, with no way to move it | The legend header is now a toggle with a chevron. It collapses to its 30 px header and reopens, and the count rows come back unchanged. Tested. |
| Transport bar overflowed at 700 px wide, reported by look-detail | Already fixed by the hidden key hints under 640 px. Re-measured at 600 px: no overflow. |
| Legend and HUD coordinates | Originally checked only down to 600 px. At 501–520 px it overlapped the lower-left HUD; at 1440 × 320 and 320 × 320 its top sat above the canvas. The round 22 outer legend max-width and max-height constrain it inside the canvas without hiding rows. |

## Round 22 compact and empty-view sweep

The native and perspective FMV sources were rechecked. YouTube searches for Maverick demo, developer deskside, AIPCon, imagery detections and product walkthrough returned either unrelated videos or military demonstrations. An image search found no identified civilian Maverick review. No military content was copied. The only useful direct image is the page 15 FMV still, whose rows and timeline are structurally different; pixelmatch against it would be misleading. The Maverick panel, legend, image strip, actions, empty view, menus and dialogs therefore all retain **N/A before and after product scores**, not 0%. The desktop *local* same-state pixelmatch is 0 / 743,176 across the first fix.

Authenticated Chromium at port 8956 reproduced further frame defects:

| Local surface | Before | After | Check |
| --- | --- | --- | --- |
| Stage at 360 and 320 px wide | Panel 260 px plus stage 100/60 px; stage bar/transport overflow. | Panel stacked above full-width stage at ≤560 px, as the adjacent Video frame already does. Header, transport and strip stay inside width. | Mounted fixture exercises 320, 360, 501, 520 and 560 px, plus larger reference widths. |
| 501–520 px stage | Min-confidence slider squeezed to 28–40 px; confirm and dismiss buttons truncated, and legend intersects HUD. | Full-width stacked stage at ≤560 px. Legend max-width is canvas width minus 96 px, reserving lower-left coordinates. | At 320–1440 px mounted checks assert canvas containment, HUD separation, ≥133 px legend width and all four class rows. |
| Short canvas at 320 px tall | Legend 122 px tall started 6–18 px above the canvas. | Legend scrolls inside a maximum height of canvas minus 24 px. Four class rows remain clickable. | Mounted click on Aircraft at 320 px tall and measured bounding boxes. |
| Reviewed-empty stage, 1154 × 644 | Toolbar 31 px, transport 31 px, strip 75 px (nominal 40/40/92); short 1440 × 320 view shrank to 25/25/63. After reserving bars, the 138 px Blueprint empty-state minimum still pushed the strip below the real 288 px app area of a 320 px-tall shell. | `flex: none` reserves 40/40/92; the direct empty state gets `min-height: 0` and scrolls within the remaining stage. | Mounted test covers empty view at five shell-adjusted app sizes, including 1440 × 288. |
| Compact stage title | At 600 px, the title/timestamp block wrapped to about 42 px inside a 40 px toolbar and crossed both edges; independent audit also reproduced this at 561, 360 and 320 px. | Timestamp is single-line ellipsis within the title track. | Mounted test asserts the title top and bottom remain inside the toolbar at eleven widths. |
| Initial load and error container | Mounted inside the real `.gx-shell > .gx-main` wrapper at 320 × 288, `.gx-mv-loading` collapsed to its 138 px content height at the top edge instead of filling and centering within the app area. | `.gx-mv-loading` sets `height: 100%; min-height: 0; overflow: auto;`. | Mounted test verifies 288 px height and in-bounds Retry button for both error and held loading states. |

The production CSS and browser regression are in `web/gotham/maverick.css` and `server/test/gotham-maverick-frame-mounted.test.ts`. The mounted test opens Actions, Show and Classification at 1154 × 644, 600 × 380, 360 × 640, 320 × 320, 320 × 200 and 1154 × 200, verifies all menu boundaries, waits for Blueprint's enter transition before Escape and waits for returned trigger focus before opening another menu. No placement changes were needed. The short-menu regression passed 409 assertions. A temporary four-branch composition (detail `0b91b3411`, states `367786f54`, flows `ca2066411`, plus this frame branch) passed the mounted frame, static frame and review suites: 8 tests and 439 assertions. The detail overlay helper was included. In `maverick.tsx`, the composition kept both the menu-focus and selection-reveal helper blocks and combined the cards-pane ref with the Clear detection filters focus handoff. All files were restored afterward. Biome check passed. The app bar is shell-owned; its horizontal scrolling at ≤720 px is intentional so controls stay reachable and the document itself does not overflow, confirmed by the shell frame owner.

## Final frame surface inventory

Final exact image queries for `Maverick detection review Gotham`, `Maverick AI detections Confirm Gotham screenshot` and `Maverick image strip civilian imagery review` returned no matches. The following rows are complete under the no-public-frame Blueprint convention rule, not certified product matches:

| Frame surface | Before product diff | After product diff | Local verification |
| --- | --- | --- | --- |
| App bar | N/A | N/A | Shared shell-owned 32 px bar; intentional compact horizontal scrolling confirmed with owner. |
| Detections aside, context, progress and footer | N/A | N/A | Native bounds, 260–330 px desktop panel, stacked compact panel; linked-review error/Retry composition passes. |
| Stage toolbar and image canvas | N/A | N/A | Eleven viewport checks; timestamp and fitted image stay contained. |
| Expanded/collapsed AI legend | N/A | N/A | Four checkbox rows, short-canvas scrolling and HUD separation; collapse/expand already covered by frame and state tests. |
| Confirm/Dismiss transport and image strip | N/A | N/A | Reserved bar heights, compact controls and scroll reachability; detail owns thumbnail interiors. |
| Actions, Show and Classification popovers | N/A | N/A | All three fit six viewport sizes including 320 × 200; Escape and trigger return tested. |
| Hover, focus and selected frame | N/A | N/A | Blueprint control states; sibling state/detail composition verified without frame regression. |
| Initial loading, load error/Retry and empty review | N/A | N/A | Actual shell wrapper, held load, retry and empty-view bounds verified. |
| Tooltip and dialogs | N/A | N/A | No Maverick-specific dialog or custom tooltip frame; native thumbnail title and shared shell dialogs belong to their respective owners. |

Final standalone frame suite: 4 tests, 418 assertions. Latest linked-review retry composition with flows `7f5cbd5e8`: 5 tests, 427 assertions. All owned code and evidence committed; no outstanding teammate request or private server/database/media remains.

## Disposition

Evidence-limited, not a claimed 1:1 product match: without a comparable public Maverick capture, the frame follows the Blueprint conventions of the FMV chrome it shares (40 px bars, 32 px app bar, dark gray panels, bottom transport and strip). Every product pixel score remains N/A. Own port 8956, temporary imagery and the assigned database were cleared; database absence was confirmed after the shared checkpoint completed.

## Round 23 recheck

The merged frame was retested with `bun test --timeout 60000 server/test/gotham-maverick-frame.test.ts server/test/gotham-maverick-frame-geometry.test.ts server/test/gotham-maverick-frame-mounted.test.ts`: 10 tests, 467 assertions passed. These cover the native 1154 × 644 proxy viewport, compact and short windows, stage image fit, panel toolbars, popover boundaries, and loading/error/empty states. The initial pass reproduced no new defect; an independent short-height audit then found the populated desktop frame failure below.

Renewed exact-name web searches for a civilian Maverick detection review returned a search-service error. Four bounded public video queries for the product name, AIPCon, developer deskside, detection review and a walkthrough yielded no identified civilian image-review frame. The public Gotham Maverick overview URL returned a page-not-found body. The already examined G-Cloud 14 page 15 Video still and Europa FMV clip are different product surfaces, and cannot be substituted as pixel targets. Every frame row above remains **N/A before and N/A after**, including open menus and transient states. The 10 passing tests establish local containment, not a 1:1 visual match.

### Short desktop imagery fallback

At 561 × 168 usable app size (561 × 200 including the shell), the panel bars measured 30.73/30.73/24.41/27.69 px instead of 40/40/32/36 px, the canvas was 0 px tall, and the AI detections toggle was unreachable. A 1154 × 208 app area clipped the coordinate HUD above its 36 px canvas. The earlier short-window test opened menus but did not assert usable image space.

The populated desktop panel and stage now reserve 300 px minimum height with vertical scrolling on the frame, matching the compact layout's existing scroll fallback. This preserves a 128 px canvas and the nominal panel bars. The rule only applies when an image canvas exists, so the previously fixed empty review still fits its viewport without forcing a 300 px stage. The added regression failed before the CSS change and passes afterward at 561 × 168 and 1154 × 148/168/208. It also trial-clicks the legend toggle and Open dossier to prove scroll reachability. Final frame suites: **10 tests, 475 assertions**; Biome 2.3.6 passes both touched code files. Commit `5dbf229bd` contains the scoped fix and regression. This is a local containment correction; product pixel scores remain N/A → N/A. The detail owner composed this CSS with the component detail suite: 1 test, 72 assertions passed, with card, overlay and strip internals unaffected. Both the assigned database and the geometry test's disposable database were dropped; port 8956 and reference scratch are absent.

### Short empty-view recovery

The same 148–168 px desktop app areas also reduced the filtered-empty stage to 0 px after reserving 172 px for its toolbar, transport and strip. `Show all images` was inside that zero-height scroll region. The desktop frame now reserves 252 px even when empty, leaving 80 px for a scrollable recovery state. At 288 px and larger the empty view still fits the viewport; compact stacking is unchanged. The regression fails before this rule and passes afterward at 1154 × 148/168 and 561 × 168, including trial clicks of `Show all images`. Initial-load error `Retry` was separately verified reachable at 1154 × 100/160 and 320 × 80/120 without changing its styling. Commit `1806bb567`; mounted frame test passes 427 assertions, Biome clean. These are local reachability measurements, not public product pixel comparisons (N/A → N/A).

The states owner also composed `5dbf229bd` with menu-exit helper `a657d4f26`; frame-mounted and menu-exit tests passed together with 419 assertions before the extra empty/retry coverage, and pairwise merging was clean. The detail owner composed `1806bb567` with the component detail test: 1 test, 72 assertions passed.

Final temporary composition combined flows `83bd3d0aa` (including boundary navigation, stale reload, failure footer and filtered-queue advance) with states `a657d4f26` and the current frame CSS. The merge was clean; mounted/static frame tests passed 4 tests and 436 assertions. Temporary files were restored and removed. The mounted frame fixture also now launches Chromium with visible scrollbars instead of its default hidden-scrollbar flag; all 427 assertions still pass, including short-window reachability and popup boundaries (`bdb3cf827`). Three additional exact image queries for the detection panel and confirm/dismiss review still returned no results.

An authenticated real-server smoke on port 8956 verified the shell-adjusted measurements: 1154 × 644 retains a 440 px canvas and 40/40/32/36 px panel bars. At 1154 × 200 and 561 × 200, the bars retain those heights and the canvas is 128 px. The legend toggle and filtered-empty `Show all images` remain reachable through scrolling. The owned server was stopped by port, assigned database dropped and scratch script removed.

### Short open-menu frame

Extending Actions, Show and Classification checks to 320 × 120 and 1154 × 120 found a menu bottom at 140 px, outside the viewport. All three popovers now use a dedicated `gx-mv-menu` class; the menu scrolls within `100dvh - 10px`, and Popper may shift on its alternate axis with 5 px viewport padding. The height cap alone still failed at 140 px, so alternate-axis containment is required. The regression verifies all menu edges and trial-clicks the last command after scrolling it into view. The states owner approved the declaration-only changes; focus helpers are untouched. Commit `8c41761dc`, static/mounted frame suite **4 tests, 472 assertions**, Biome clean. With states `952143436` and flows `cf6c927d8` temporarily composed, the mounted frame test passed all 463 assertions, including short-menu bounds, last-command reachability and Escape focus return. The newer history-aware flows `1df9df0dc` (including the artifact hook guard and session helper) and backward-menu-exit states `0a5314101` also composed cleanly with the frame and passed the mounted test's 463 assertions; original files were restored afterward. The final standalone static, geometry and mounted frame suites passed 10 tests and 521 assertions. Public same-state menu images remain unavailable, so the product comparison is N/A → N/A.

The states owner subsequently composed states `1b4e785dc`, frame `fcaa371c5`, detail `86b8b03b1` and flows `c454fab3c` without conflicts. Seven mounted suites passed 619 assertions, including the newer held-key menu lifecycle. The later complete runtime composition (tree `79289428`) passed seven suites and 628 assertions, covering both held-Space paths and fresh reopening. This confirms local integration, not product parity.

### Independent source recheck

A second read-only source audit tried analyst validation, detection queue, bounding boxes and annotation terminology as well as exact Maverick detection-review image queries. Results identified Foundry Vertex media layers, Workshop Image Annotation and generic Gotham screenshot catalogs, but no image attributable to a civilian Maverick review. Exact detection-review image queries returned no results. The public docs overview resolves to `/docs/404` with a page-not-found body, and the docs sitemap supplies no Maverick URL. Some web queries failed at the search service; those failures are not counted as empty-result evidence. No proxy was relabeled as a Maverick capture.

## Round 24 source and regression recheck

Four bounded YouTube searches covered the exact product name, AI detections, the image strip, imagery review, developer deskside and AIPCon. They returned no candidate video. Exact public web search remained unavailable at the search gateway; independent image searches for `Maverick AI detections Gotham`, the documentation name and imagery review returned no matching same-app image. A broad image query returned generic Gotham screenshots and military Maven material, neither of which is a Maverick detection review and neither was used. The broad query's public software-catalog screenshot was inspected as a possible mislabeled source and proved to be a legacy map/network view; the official Gotham duplex hero was marketing chrome. Neither contains the detection-review frame. No video was downloaded.

The source disposition is unchanged. G-Cloud 14 page 15 is explicitly **Video**, and Europa shows FMV. They support only the already documented shared-chrome cues. They cannot establish Maverick's panel width, transport and strip heights, open menus, empty state or compact breakpoints. Accordingly every row in the final frame inventory remains **N/A before and N/A after**, not a 1:1 result.

The merged production frame still contains the previously measured corrections: a 260–330 px desktop panel, 40 px panel and stage bars, a 32 px context row, a 40 px transport, a 92 px strip, stacked layout at 560 px, reserved short-window canvas space and viewport-contained menus. A fresh source inspection found no evidence for another visual adjustment, so no speculative runtime change was made. Three slot-limited focused regression attempts were queued for 180, 120 and 180 seconds during host load above 450 and timed out before producing test output. The last completed merged verification remains the Round 23 result above: 10 tests and 521 assertions, plus the later four-owner mounted composition. No assertion was weakened and the timeout is not recorded as a passing run.

An independent mounted frame audit then found two local compact defects not dependent on product styling. At 561 × 320 and 320 × 540, the expanded legend covered the north compass; its maximum height now reserves 48 px instead of 24 px, keeping both overlays separate while retaining scroll access to every class. At 240 × 640, the Show button extended 12 px beyond the clipped panel bar; the select now flex-shrinks, and the redundant Show label hides only at 260 px and below. The mounted regression adds both viewports, checks compass separation at supported canvas widths and checks the compact Show button remains inside the bar. Before the fixes it failed both reproductions. Afterward it advanced through 390 assertions without a product assertion failure, then the saturated-host run exceeded its outer limit; the static frame suite passes 4 tests and 12 assertions. The separate geometry suite passes 6 tests and 49 assertions, covering the native reference viewport, narrow toolbar containment, popover bounds, long titles, image fit and legend collapse. Biome passes the two touched files. These are local containment fixes; public product scores remain N/A.

Strict product parity cannot be certified without a direct public same-surface frame. This is an evidence-limited handoff with explicit N/A pixel scores.

## Round 25 verification

Renewed exact public web queries for `Maverick detections Gotham`, developer deskside and civilian imagery at AIPCon returned unrelated desk products or excluded military material. The exact `Maverick detection review` image query returned no results. No candidate was downloaded. `yt-dlp` is absent from PATH; a bounded 60-second `uvx --from yt-dlp yt-dlp` title search produced no output before timeout, so it is a tooling limitation rather than evidence of absence. The existing page 15 Video and Europa FMV sources remain shared-chrome proxies only. Every frame surface in the inventory retains **N/A before → N/A after**; no unsupported width, height or palette change was made.

Fresh verification through the shared limiter passed `gotham-maverick-frame.test.ts` and `gotham-maverick-frame-mounted.test.ts`: **5 tests, 536 assertions**. The full mounted scenario completed, including the Round 24 compact legend/Show corrections, native and short frame geometry, all three open popovers, final-command reachability and loading/error/empty recovery. This supersedes the previous mounted timeout as a current local regression result, not as product parity.

An isolated real server ran on port 8956 with the assigned Round 25 database. Authentication succeeded, but the screenshot smoke timed out waiting for detection cards; authenticated API checks identified the concrete cause: `airports`, `trackedAssets` and `stores` each return `404 ObjectTypeNotFound` in the fresh database. Thus no new populated live capture or native geometry measurement is claimed. A second diagnostic run was host-limited before completion. The mounted production-component fixture supplies deterministic civilian objects and remains green; it is not represented as a live seeded-data capture. The temporary smoke test, server, database and reference scratch were removed. The initial evidence pass made no runtime change; the subsequent local containment fix is recorded below.

### Empty-state scroll origin

The existing short-view test checked that `Show all images` could be clicked, but did not check whether the leading icon and heading remained reachable. At 1154 × 168, Blueprint's centered 138 px empty content overflowed its 80 px scrollport: the first child started at y11, above the y40 scroll origin. Scrolling could not reveal those leading 29 px. Commit `469e1ed35` adds `justify-content: safe center` only to the stage's direct empty-state container. Overflow now starts at the scroll origin, while the 1154 × 644 view remains vertically centered. No panel dimensions or populated state changed.

The focused mounted regression failed before (`11 < 40`) and passed after with 1 test / 5 assertions, including tall centering and successful recovery. Biome checked the stylesheet and new test. A combined follow-up passed the focused and four static cases but the long mounted fixture timed out at 120 seconds after the run reached 435 assertions; its isolated retry reached 516 assertions before the same deadline. Those later runs are not full passes and no assertion or timeout was weakened. The earlier 5 / 536 baseline above predates this one-line fix. No corresponding public empty-state capture exists: product pixels remain N/A → N/A.

### Final scoped verification

Commit `de8b2221d` separates the long mounted test into five independently mounted cases: populated geometry, short imagery, popovers, empty view and loading/recovery. Every original viewport and assertion remains, each case retains the existing 120-second budget, and no runtime code changed. The full scoped run now passes **10 tests / 545 assertions** across the mounted, static and new empty-frame files. This includes the safe-centering fix and supersedes the post-fix timeouts above. Biome is clean. Pairwise merge-tree checks against the current detail, states and flows branches returned zero conflicts.

An independent read-only review confirmed the five split scenario bodies exactly preserve the original assertions and viewports, and the CSS affects only the stage's direct empty state. Adjacent detail, selected-hover, focus and linked-review retry checks pass 4 tests / 92 assertions. A separate state composition passed menu exit, history and retry focus; selection-state hit its existing 60-second deadline (3 passes, 1 timeout, 136 assertions across that run), not a product assertion failure. No state code changed.

A later final rerun passed populated, short, empty and loading/recovery scenarios, but the 24-open-popover case exceeded its unchanged 120-second budget (4 passes, 1 timeout, 476 assertions). The reported closed-page exception followed timeout cleanup during a click, not a failed boundary assertion. The complete 10 / 545 pass remains a prior successful run on the same code, not the result of this later attempt. The focused empty/static rerun separately passes 5 / 17; Biome and current sibling merge-trees remain clean.

An independent final source search used imagery annotation, review queue and civilian disaster-response object labeling. Two web queries failed at the provider; the image query returned no candidates. No media was downloaded. This adds no comparable source and does not prove that one cannot exist. All frame comparisons remain N/A.

## Round 26 frame revalidation

The direct public Maverick overview still redirects to `/docs/404` (HTTP 200). Exact civilian detection-review web search found no matching application; the AI detections image query returned nothing. Searches for the image strip and developer deskside returned unrelated products and other applications. A bounded `uvx --from yt-dlp yt-dlp` title search for civilian imagery detection review completed without a candidate. No video was downloaded. The public G-Cloud 14 PDF was downloaded again and page 15 image 107 was extracted: its page text and screenshot identify **Video**, not Maverick. The source remains a shared-chrome proxy, not a valid whole-frame pixelmatch target.

Fresh slot-limited verification passed **10 tests / 545 assertions** across `gotham-maverick-frame-mounted.test.ts`, `gotham-maverick-frame.test.ts` and `gotham-maverick-empty-frame.test.ts`. This includes all five independently mounted scenarios, the 24 popover openings, compact legend and toolbar containment, native bounds, short empty-state scroll origin and loading/recovery. A first bounded attempt expired waiting for a slot without test output; the complete subsequent run took 265.61 seconds and had no failures. No runtime change was justified by the available sources or these checks.

The assigned database did not exist initially and was created before running the isolated server on port 8956. Authenticated Chromium at **1154 × 644** successfully captured the live empty review: panel x0–323.109, y32–644; stage toolbar y32–72; transport y512–552; strip y552–644. The stage and panel have no horizontal overflow in this capture. There were zero available images, so this is an empty-review measurement, not a populated detections/legend comparison. The production-component fixture supplies civilian objects for populated regression checks. No screenshot or third-party asset is committed.

All nine rows in the final frame surface inventory above retain **N/A before → N/A after** product pixels: app bar, aside, stage, legend, transport/strip, popovers, selected/focus/hover, loading/error/empty and dialogs/tooltips. These are not 0% results or a 1:1 certificate. The live native geometry confirms local containment only. The detail owner confirmed its planned Actions trigger adjustment does not change toolbar geometry or frame lines. The server, assigned database and temporary source/capture files were removed after verification.

### Leading load-error content

A separate production-component audit extends the existing Retry reachability check to the leading error content, which could otherwise be clipped above an overflowing centered scrollport. At 1154 × 80 and 320 × 80 the first load-error content stays at or below the scroll origin, and Retry remains reachable. At 1154 × 644 the content remains vertically centered. The new `gotham-maverick-loading-frame.test.ts` passes 1 test / 5 assertions through the limiter with no CSS change. Pinned Biome passes the test. This is additional local frame coverage, not evidence of a public load-error match; product pixels stay N/A → N/A.

### Shared Actions composition and independent audit

A temporary composition with detail runtime `33f944b90` verified its compact Actions trigger against the frame suite. Ten cases passed in the batch, including populated, short, empty, loading/recovery and static frame checks. The 24-popover scenario exceeded its unchanged 120-second budget after the batch reached 544 assertions; the closed-page exception followed timeout cleanup, not a failed geometry assertion. That scenario then passed alone: 1 test / 109 assertions in 99 seconds. All eleven frame cases therefore passed across these runs, not in one combined green run. Original runtime files were restored afterward; no detail change is incorporated into this frame commit.

An independent read-only audit searched annotation, image review, imagery review and bounding-box review terminology. Its image query returned no candidate and three web queries failed at the provider, which is inconclusive rather than evidence that no source exists. The [public Workshop Image Annotation widget](https://www.palantir.com/docs/foundry/workshop-widgets/image-annotation) is not a Maverick review; the direct Maverick docs URL again redirected to the 404 page. No additional product pixel comparison is possible from that audit.

### Forced-color frame seams

The seven existing pane dividers were checked independently in Chromium's light and dark forced-color palettes: aside right edge; panel header, panel toolbar and image toolbar bottom edges; footer, transport and strip top edges. All retain their 1 px width and a computed border color distinct from the adjoining pane fill. `gotham-maverick-frame-contrast.test.ts` passes 1 test / 28 assertions with pinned Biome clean. No invisible boundary was reproduced, so no paint override was added. This CSS fixture is a local accessibility regression, not a source-backed pixel comparison.

### Complete owned batch

The final five-file run passes **12 tests / 578 assertions** together: mounted frame, static frame, empty scroll origin, leading load-error content and forced-color dividers. All five mounted cases completed, including the popover matrix at its unchanged 120-second deadline. Two further exact-label searches supplied no new source (one empty image query and one web-provider failure).

A separate temporary composition with states linked-Retry runtime `17949673d` was submitted through the limiter but expired after 900 seconds without Bun output. No assertion ran and no integration pass is claimed for it. The original TSX was explicitly restored after the timeout. The successful 12 / 578 batch is on the frame branch's own unchanged runtime. The later compact linked-review retry composition started, but its first attempt failed the existing five-second initial error-label wait before behavioural assertions. The unmodified isolated retry then passed **1 test / 9 assertions** with `17949673d`, covering the 260 px footer bounds, retry failure/success, blocked writes and linked URL identity. Original TSX was restored after both attempts; no timeout or assertion changed.

### Flow runtime containment

The final flow runtime `656f382e3` was temporarily composed with the frame branch and checked at the populated and short viewport matrices. Both mounted cases passed **2 tests / 383 assertions**, retaining panel/toolbars, legend/HUD separation, compact Show bounds and reachable imagery. Original TSX was restored afterward. Current pairwise merge-trees against detail, states and flows return zero conflicts. This verifies local containment across sibling changes, not a product pixel match.

## Round 27 recheck

Public sources were rechecked. `/docs/gotham/maverick/overview/` and `/docs/gotham/fmv/overview/` still redirect to `/docs/404`. The docs sitemap (987 KB) lists Gotham only for Security, third-party apps and the Gotham API (Target Workbench v2 resources); it has no Maverick or FMV page. Two web searches (`maverick detection review screenshot`, `AI detections imagery review panel confirm dismiss`) returned an unrelated language-model, press and forum results, none showing a civilian detection review. `yt-dlp` title searches printed nothing within the timeout. No video was downloaded. G-Cloud 14 page 15 and Europa remain Video proxies, so every frame surface keeps **N/A before and N/A after** product pixels, and strict 1:1 cannot be certified.

Local regression through the limiter: `gotham-maverick-frame`, `-frame-geometry`, `-empty-frame`, `-loading-frame` and `-frame-contrast` pass 13 tests / 99 assertions (the mounted popover and populated fixtures are covered by the earlier 12 / 578 batch and were not rerun). No runtime change was justified. The flows owner announced a TSX-only change to `go()` and the strip focus effect; it does not touch geometry or CSS.

A throwaway Chromium probe of the production fixture with the browser's standard and fixed font sizes set to 24 px (CDP `Page.setFontSizes`) measured panel head 40, bar 40, context 32, progress 44, footer 36, stage toolbar 40, transport 40 and strip 92 px at 1154 × 644, 1280 × 720 and 800 × 600, with no horizontal or vertical overflow on any of them. The frame uses px-sized Blueprint text, so this setting may not change much; it is a weak negative check, not a new test, and the probe was deleted.

Under the operator's closure rule, every Maverick frame surface has no public same-app frame at all, so each is closed evidence-limited and matched to the Blueprint conventions of its FMV and Workbench neighbours. No like-for-like crop exists to diff.

### Popover frame in forced colors

The Actions, Show and Classification popovers are the last frame boundary that depends on a shadow. In forced colors the popover shadow is dropped, `.bp6-popover-content` has no border, and it resolves to the same `Canvas` color as the page in both palettes, so an open menu had no visible frame at all and appeared to float without edges. The fix is scoped to our own `gx-mv-menu` portal class, which these three popovers already use for the viewport height cap, so no other app is affected: an inset 1 px `CanvasText` outline on `.bp6-popover-content`. Width and height are unchanged, which the regression asserts along with the normal-colors case. Legend, filter, slider, popover, frame-contrast, static frame and geometry suites pass 15 tests / 126 assertions together, Biome clean.

### Min confidence slider in forced colors

The stage toolbar's confidence `Slider` is also invisible in forced colors: in light, the track is transparent, the filled progress is white on the white toolbar, and the handle is white with no border; in dark, only the handle gets Chromium's default button-like border. `gotham-maverick-legend-frame-contrast.test.ts` reproduced this (track outline `none`, fill equal to the bar background) before the fix. The same convention as the existing `.gx-mv-progress-track` rule applies: an inset `CanvasText` outline on the track and handle, and `Highlight` with `forced-color-adjust: none` on the filled progress. Track and handle sizes are unchanged. Frame, geometry and legend/select/slider contrast suites pass 10 tests / 105 assertions together, Biome clean.

### Filter trigger edge in forced colors

`.gx-mv-select`, the Show/filter button in the panel bar, has the same shadow-only boundary. In the light forced-colors palette it also lost its border entirely and was indistinguishable from the panel bar (background equal to the bar, no outline, no border). The dark palette kept Chromium's default 1 px button border, which is unrelated to this fix. An inset 1 px `CanvasText` outline, offset -1 px so it adds no layout, fixes the light palette and is redundant but harmless in the dark one. The regression failed on the raw height comparison first because the dark-palette default border changes the box by 2 px even without any CSS of ours, so the test instead checks the outline declaration and width, not height. Fixed in the same commit as the legend edge; frame, geometry, empty, loading, contrast and legend/select-contrast suites pass 15 tests / 115 assertions together.

### Legend edge in forced colors

The AI detections legend is the one frame overlay whose only boundary against the image canvas is a `box-shadow`. Under Chromium forced colors, shadows are dropped and the translucent fill resolves to the canvas color, so the legend edge disappeared (computed shadow `none`, border 0, outline none, background equal to the canvas in both light and dark palettes). `gotham-maverick-legend-frame-contrast.test.ts` failed before the change. An inset 1 px `CanvasText` outline inside `@media (forced-colors: active)` fixes it without changing the legend width or height, which the test also asserts, and normal colors keep the shadow only. Frame-contrast, legend and mounted suites pass 7 tests / 565 assertions, Biome clean. This is a local accessibility fix; product pixels remain N/A.

### Populated live capture (round 27)

Earlier rounds saw only an empty review on port 8956 because `airports`, `tracked_assets` and `stores` returned 404 in a freshly seeded database. The missing piece is `FOSSANTIR_DEMO_DATA=1`: `FOSSANTIR_DEMO_SEED=1` alone registers the airline object types only. With `FOSSANTIR_DEMO_DATA=1 FOSSANTIR_DEMO_SEED=1 FOSSANTIR_PRODUCT=gotham` the three types resolve, and authenticated Chromium at **1154 × 644** rendered a populated review: panel head 40, bar 40, context 32, progress 44, footer 36 px; stage toolbar 40 px (bottom 72), image canvas 440 px (bottom 512), transport 40 px (bottom 552), strip 92 px (bottom 644) with 52 thumbnails; the AI detections legend at 180 × 122 px sat inside the canvas (right 1142, bottom 500). No horizontal document overflow, zero stubbed calls and no 4xx/5xx responses. This is our own app's live geometry, not a product-parity capture. The three round-27 forced-colors fixes were re-verified on this live render: in both the light and dark forced-color palettes the legend, filter trigger and slider track and handle all report a solid outline and the slider fill resolves away from the toolbar color. Temporary capture files were deleted and the database dropped.

### Round 27 negative probes

These were checked and found clean, so no change was made. They are recorded so a later round does not repeat them.

| Probe | Result |
| --- | --- |
| Browser standard and fixed font size forced to 24 px | All panel and stage bars keep 40/40/32/44/36/40/40/92 px with no overflow at 1154 × 644, 1280 × 720 and 800 × 600. |
| Device scale factor 1.5, 2, 2.5 and 3 | Bars keep their heights, no document or element overflow; the existing short-window reserve handles the reduced CSS viewport. |
| 2560 × 1440, 3440 × 1440 and 1154 × 1400 | Image stays 768 px capped and exactly centred in the canvas, legend inside the canvas at every size. |
| Long stage title (97 characters) | Title stays inside the 40 px toolbar and never reaches the confidence slider at 1920, 1154, 800, 600 and 320 px. |
| Long object title with the panel scrolling | Context, progress, cards and footer have no horizontal overflow and the context pill stays inside the panel at five sizes, down to a 47 px card list. |
| Stacking boundary at 558–562 and 640–641 px | Panel stacks above the stage at 560 px and sits beside it from 561 px with no legend escape and no transport overflow on either side. |
| HUD coordinates, north marker, transport clock and key hints in forced colors | Transparent backgrounds with system text colors, so they stay readable; no boundary to lose. |
| `@media print`, `prefers-contrast` and `prefers-reduced-transparency` | Not used by any Gotham app, so this is a house-wide choice rather than a Maverick frame defect. |

## Round 28: where the native crop starts

G-Cloud 14 page 15 embeds the same 1154 × 644 JPEG (xref 107, SHA-256 `1d4abd864ebaa72283f62ec9737c2b914fcecad0f8352f38794dc66b39c6348f`). The first 32 rows already contain the Tagging header on the left and the player title on the right. At x450 the title fill is RGB (24, 31, 39) at y31 and the picture begins at y32. Do not register y0 of this JPEG against y0 of our shell: compare the player header to the stage toolbar, not to the workspace app bar. The 72 px top band measured in Europa at 0:04 belongs to that recording, not this PDF crop.

The public Maverick and FMV documentation overview URLs both resolved to `/docs/404`. An exact image search for a civilian Maverick detection review returned no images; web results included unrelated software and a product description rather than a review screenshot. Three bounded video title searches returned no usable titles. The native PDF does not establish a Maverick panel width, legend position, transport height or strip height. No application dimensions changed; all Maverick frame surfaces in the inventory remain **N/A before / N/A after**, not 0% difference.

### Reviewing band in forced colors

The blue band below the panel toolbar lost its trailing edge in forced colors: every sampled pixel at its lower edge was the same color as the progress pane below it. `3c00fb119b` adds a 1 px system-text bottom border in forced colors only. A Chromium screenshot test at 1154 × 644 failed on the original pixels and passed after the change (1 test, 4 assertions across light and dark palettes), including an unchanged bounding box. The normal palette has no new border. This is a local accessibility fix, not a measurement from Maverick footage. The broader mounted frame suite timed out in all five cases under host contention; no fresh whole-frame verification is claimed.

The adjacent empty and loading-frame checks passed (2 tests / 10 assertions). In a combined palette run the legend, filter, slider, popover and pane-edge cases passed; the context case timed out, rather than failing a pixel assertion. The isolated pass above is its completed verification. A separate server-backed geometry run failed in setup before the server became ready. Two further image searches for commercial imagery review and forestry or disaster analysis found no Maverick screenshot.

## What it needs

An approved public capture of a civilian Maverick detection review at a known viewport. With one, the panel width, the bottom block height and the grays can be matched and scored.
