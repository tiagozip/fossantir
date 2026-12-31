# Gotham Video frame comparison

## Public references

- [pltcorp Gotham G-Cloud 14 service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), PDF page 15, “Tagging an observation flagged by an AI detection,” embedded JPEG object 107 at **1154 × 644**. This is the direct, front-on tagging comparator. It has an expanded observation, a 280 px Tagging panel, the video surface, playback controls and the detection histogram. It depicts original content, not our civilian airport fixture; no original labels or imagery were copied.
- [Official Europa FMV demonstration](https://videos.ctfassets.net/xrfr7uokpv1b/17GFdzbC1xNW6v2ul9nl6X/22fd8ea4259b7dba45a445fbd256555d/fmv.mp4), 1280 × 720, 00:00–00:10.68; sampled at one-second intervals. At 00:04 it shows Tagging, the moving video and timeline in a perspective camera move. It corroborates the general layout, not exact pixel registration at 1154 × 644. No additional video provides a comparable front-on full frame. Public search for FMV player demo, AIPCon and full-motion-video walkthrough returned product descriptions and unrelated subjects, not a second measurable interface.

The [2026 G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) describes Video but does not add a comparable FMV figure. The public Gotham FMV documentation path resolves to a not-found page, and a targeted image search for the FMV player returned no screenshots. No authenticated product instance or external stack was used. Frames and screenshots were held temporarily in `/tmp/ref-ref-gotham-video-look-frame/` only.

## Initial geometry comparison

The measurements in this section describe the first replay. The current regression expects the Tagging toolbar at y32–62, the context strip at y62–86 and transport at y521–549. See the fixed-crop follow-ups below for those changes.

At the JPEG's native 1154 × 644 viewport, the shared shell occupies y0–32. The Tagging side is x0–280 and the player stage is x280–1154. The Tagging title, Actions and source picker occupy the **same** toolbar row at y32–64, rather than the former two 40 px rows. The blue context strip occupies y64–88. Stage title/timestamp sits at y32–64; video occupies y64–528; transport occupies y528–549; zulu tick/marker/detection timeline occupies y549–644. The tick row is 27 px, marker rail 16 px, histogram 52 px. These bounds were checked with a Chromium screenshot and `boundingBox()` at the reference viewport. The dedicated `web/gotham/video-frame.css` applies the geometry without changing shared Gotham chrome. A Playwright geometry regression verifies the native viewport and 800 × 500 overflow.

The initial local screenshot used the already-seeded civilian apron camera at t=0; the reference frame shows an expanded AI observation and a different moving video. Pixelmatch compares raw native PNGs at threshold 0.1, with no forced content substitution. A mask or full-screen score cannot establish 1:1 parity while imagery and observations differ.

| Surface, native crop | Before | After | Result |
| --- | ---: | ---: | --- |
| Entire 1154 × 644 frame | 59.200% | 59.259% | Still dominated by different video content, shell content and observations; not claimed matched. |
| Left pane x0 y32 280 × 612 | 33.185% | 28.749% | 378 px sidebar reduced to native 280 px. Remaining cards/content differ. |
| Pane toolbar/context x0 y32 280 × 96 | 56.923% | 27.307% | Combined 32 px toolbar and 24 px blue context strip match measured y positions. Buttons and source titles differ. |
| Stage top x280 y32 874 × 32 | 69.730% | 71.178% | Different titles/timestamps and the native underlying video continue to differ. |
| Transport x280 y528 874 × 21 | 20.448% | 23.679% | First pass aligned the control row; the later transport comparison accounts for the backing above it. |
| Timeline x280 y549 874 × 95 | 28.433% | 28.120% | Correct y, height, ticks/rail/histogram allocation; synthetic histogram values, event times and markers differ. |

Before percentages were computed using the same native crop coordinates, so moving the local sidebar and transport into those crops changes their pixel mixture. A region's increased difference is not hidden as an improvement. The first pass changed geometry only. No reference exists for a front-on, civilian-populated local source, or for open Actions/source popovers, hover states, full screen, narrow-screen frame, loading/error dialog or separate tooltip; their before/after percentages are **N/A**, not 0. The companion detail, states and flows notes cover those owned surfaces independently. Strict under-2% visual parity for the directly measured frame is not established by this comparison. Under the operator's evidence-limited state rule, the unreferenced open/hover/loading/error/narrow states follow existing adjacent Blueprint Gotham conventions and count complete as **evidence-limited**, not as measured 1:1 matches. Measured native residuals above 2% remain separately disclosed.

## Round 22 revalidation

Renewed public video searches for the player, observation tagging, AIPCon and developer deskside did not identify a second comparable front-on window. The primary comparator remains p15 xref107. The native marker rail and histogram share a continuous `#303f4c` field across y591–592. The old one-pixel separator and different rail fill were removed without changing either region's dimensions. In a paired 1154 × 644 Chromium replay on port 8960 with the same civilian airport source loaded, pixelmatch at threshold 0.1 gave:

| Native crop | Before | After |
| --- | ---: | ---: |
| Marker rail x280 y576 874 × 16 | 5.134% | 5.099% |
| Timeline x280 y549 874 × 95 | 28.245% | 28.195% |
| Entire 1154 × 644 frame | 59.185% | 59.182% |
| Stage heading x280 y32 874 × 32 | 71.178% | 71.178% |

The native stage heading is backed by the picture rather than a solid bar. A transparent overlay trial gave 87.182% in that crop and 60.441% overall, and reduced title contrast over bright civilian tiles. It was reverted. Matching this surface needs a legible overlay on representative civilian footage; a static paint sample is not sufficient. Shared shell controls, original imagery, annotation contents and histogram data also remain different. The public source does not show either playback endpoint. Locally, the centered time label crossed the Tagging seam at the start and extended about 26 px beyond the viewport at the end. The label now shifts with playhead progress and stays fully inside the timeline at 1154 and 320 px, with marker actions unchanged. Endpoint pixel comparisons remain N/A.

A mounted long civilian source name wrapped the stage title to 69 px inside the 32 px header. The title now shrinks and ellipsizes without altering the native header bounds, verified at 1154 and 320 px. The source still displays in the picker; no equivalent long-title public image exists, so its before/after pixelmatch is N/A.

At 320 × 240 through 320 × 380, the fixed 160 px stacked Tagging panel collapsed the video picture to zero height. A short-mobile breakpoint now gives the panel only the available band above 180 px of stage chrome and makes its own content scroll. The player remains visible, the 95 px timeline stays intact and the document does not overflow at six heights from 240 through 381 px. The existing 320 × 568 and desktop geometry is unchanged. At 800 × 180 the desktop split also left a zero-height picture; windows at most 200 px tall now reduce the histogram height and omit its footer band to reserve player space, while keeping transport and tick/marker rows. No public short-mobile or short-desktop FMV image exists, so before/after pixelmatch is N/A.

The two focused frame files pass 2 Chromium tests and 273 assertions through the limiter, with Biome clean. The mounted endpoint test uses the actual Video component, production styles, a saved clip with a long civilian title and Home/End input. Its blue context strip stays within 24 px height and the native/narrow pane width; the simplified audit's suspected context overflow was not reproduced with production CSS. A sibling report of stage-heading overlap at 240 × 644 was also not reproduced with the integrated frame CSS: the heading remains below the panel and the expanded observation's object-link button opens the picker without interception. The regression now verifies that path; no speculative extra styling was added.

## Native histogram and Tagging paint follow-up

The native still has a dark 20 px footer below the histogram plot at y624–643. The histogram now reserves that band inside its existing 52 px allocation. Flat samples in the Tagging pane also supported distinct toolbar, pane and footer fills. A paired Chromium replay at 1154 × 644 held the civilian source and controls fixed and restored only the previous paint and histogram padding for the before image. Pixelmatch threshold: 0.1.

| Native crop | Before | After |
| --- | ---: | ---: |
| Tagging toolbar x0 y32 279 × 32 | 29.615% | 28.338% |
| Tagging pane x0 y32 280 × 612 | 28.165% | 25.983% |
| Histogram x280 y592 874 × 52 | 45.428% | 28.589% |
| Timeline x280 y549 874 × 95 | 28.177% | 18.959% |
| Entire 1154 × 644 frame | 59.132% | 57.599% |

The remaining differences include source imagery, controls, observations and histogram values. Trial ruler paint worsened its crop, so it was not retained. A long civilian title also pushed the source picker's caret outside its button under the production Blueprint cascade; the inner label now ellipsizes. At 751 and 800 px the zulu clock wrapped to 40 px inside the 21 px transport. The clock stays on one line, and the tablet row hides noninteractive status text rather than playback actions. Narrow rulers suppress intermediate labels to avoid overlap while retaining the final tick. With 180-, 240- and 300-second sources, the mounted test checks ruler labels for collisions at 750/751, 860/861, 900, 1120/1121 and 1154 px. It checks transport visibility and clock bounds at 499/500/501 and those tablet breakpoint edges. It also checks the 120-second source across the narrow breakpoints. These responsive and long-title surfaces have no public paired image, so their pixel scores are N/A. An actual Chromium full-screen regression verifies that the player fills the 1154 × 644 viewport and exiting restores its exact previous bounds; no comparable public full-screen still was found. One combined run sampled an intermediate position after the viewport sweep, so the full-screen check now runs at the initial native viewport before resizing. Two consecutive full scoped runs passed afterward: four tests, 282 assertions including comparator checks. Endpoint annotation markers at 0 and duration previously overhung the ruler by 6 px; their horizontal offset is now clamped inside the timeline, verified at 1154 and 320 px without changing marker click or keyboard handlers.

## Tagging toolbar boundary follow-up

The public still transitions from the toolbar to blue around y60–62 and from blue to the card area around y84–86. The 30 px toolbar places the unchanged 24 px context strip at y62–86. The stage heading remains 32 px. In the paired local Chromium sweep, the same civilian source, viewport and threshold were used for all three heights. The 28 px trial had a slightly lower full-frame score, but increased the mismatch in both crops that contain the boundary, so it was not retained.

| Fixed native crop | Before (32 px) | After (30 px) | Rejected (28 px) |
| --- | ---: | ---: | ---: |
| Tagging toolbar x0 y32 279 × 32 | 28.338% | 24.194% | 27.162% |
| Context boundary x0 y60 279 × 28 | 37.519% | 25.230% | 30.223% |
| Tagging pane x0 y32 280 × 612 | 25.983% | 25.138% | 24.967% |
| Entire 1154 × 644 frame | 57.599% | 57.404% | 57.365% |

The native frame regression pins the 30 px toolbar and y62 context strip. The full crop and directly referenced regions still do not establish 1:1 parity.

## Transport boundary follow-up

The still shows the transport backing by y521, above the control row previously measured from y528. A fixed-coordinate replay at 1154 × 644 compared the 21, 24 and 28 px transport allocations using the same civilian source. The 28 px bar now occupies y521–549; the timeline still begins at y549 and the playback controls are unchanged.

| Fixed native crop | Before (21 px) | Trial (24 px) | After (28 px) |
| --- | ---: | ---: | ---: |
| Transport x280 y521 874 × 28 | 42.007% | 32.037% | 14.224% |
| Earlier control crop x280 y528 874 × 21 | 23.641% | 19.342% | 17.980% |
| Entire 1154 × 644 frame | 57.404% | 57.199% | 56.689% |

The native geometry and comparator tests now use the y521 boundary. The focused suite passed four tests and 282 assertions. A disposable composition with the Video states branch also passed 122 assertions, including menu, speed popover, loading and narrow viewport checks. The directly referenced crops still exceed 2%; this is an improvement, not a parity claim. The 56.689% full-frame result represents at least 421,296 differing pixels after rounding. Only 343,758 pixels are outside the local 874 × 457 player rectangle, so at least 77,538 differences lie inside it in this capture. That is 10.43% of the full viewport, already more than the entire 2% budget. This is a bound on the recorded comparison, not a separate crop score or a claim about different footage. It explains why matching the chrome alone, while retaining the rendered picture, cannot certify this pair.

## Round 23 final source replay

The direct PDF image was reopened and extracted again as xref 107 at its native **1154 × 644** size. Three renewed public video searches for Gotham FMV tagging, observation tagging and video object tracking found no additional front-on player capture. The only result with an identifiable nearby screen was the previously reviewed public Maven demonstration; it does not provide a second comparable Video frame. The official Europa FMV sequence remains a perspective move over this same screen.

A fresh production-component Chromium replay at 1154 × 644 used a civilian airport camera, one expanded civilian vehicle observation and the current frame stylesheet. Pixelmatch used threshold 0.1 and the committed fixed crops. This replay intentionally did not substitute the reference imagery, text, observations or histogram values. It produced 65.640% full-frame difference, 25.596% for the Tagging panel, 25.000% for its toolbar, 15.213% for transport, 30.853% for the timeline, 9.340% for the ruler, 5.549% for the marker rail and 49.870% for the histogram. These are a current strict-source diagnostic, not a regression from the historical paired before/after trials, because the current civilian content and loaded satellite picture differ from those historical captures.

Native pixel sampling confirms the already-retained frame paints: the reference marker rail is predominantly `rgb(48, 63, 76)`, exactly matching the current rail, and the reference transport is predominantly `rgb(40, 54, 66)`, exactly matching the current transport. The context strip, toolbar boundary and histogram footer remain mixed regions affected by controls, text, data and compression. Painting them to one sampled pixel would overfit the JPEG and would undo the measured improvements documented above. No further outer-frame correction was supported by this replay.

The directly pictured frame and all of its recorded crops remain above the strict 2% target except isolated flat-color samples. They therefore cannot be certified as a 1:1 match. Unpictured open menus, full-screen, compact, loading and error frames remain explicitly N/A and evidence-limited rather than assigned fabricated pixel scores.

The final focused verification passed four tests and 282 assertions. The reopened source, replay screenshots and diff inputs were kept only in `/tmp/ref-ref-gotham-video-look-frame/` and removed after inspection.

## Short stacked frame follow-up

An independent mounted audit found a local frame defect below the previously tested 240 px height. At 320 × 180, the player had zero height and the timeline ended at y185, five pixels beyond the stage. Document scroll-height checks missed it because the root clips overflow. Applying the existing short-window histogram compression at mobile widths restores a 25 px picture in the standalone component. A frame with a 32 px shell needs additional compression: through 218 px the timeline keeps its ruler and marker rail and removes histogram footer padding, while at 187 px and below the histogram is omitted. The stage, transport and marker actions stay reachable, and ordinary native geometry is unchanged. A boundary sweep at 180, 186, 187, 200 and 201 px found the intermediate shell-height gap and now prevents it from returning.

The regression first failed with a zero-height picture, then passed for both the mounted component and the 32 px shell frame. The three-file focused suite passes four tests and 294 assertions; Biome passes all three touched code files. No public equivalent short-mobile frame exists, so the public before/after pixel comparison is N/A, not a parity claim.

## Compact source-toolbar boundary

A sibling detail audit found the source picker caret beyond its button at a 200 px viewport: its right edge was x212 while the button ended at x195. The mounted frame regression reproduced the failure before editing. At widths up to 220 px, the Tagging heading icon is hidden and its grid column narrows from 92 to 60 px, restoring 32 px to the Actions/source row without changing desktop or standard mobile geometry. The picker caret now remains within its button at 200, 240, 320 and native 1154 px. A follow-up 160 px audit found that even the 60 px heading column left the caret outside the source button and allowed the centered stage title to wrap. At widths up to 180 px the Tagging heading column collapses, and the nonessential full-screen/feed edge icons hide while the centered source title remains visible. The detail-owned fixed 24 px feed badge exposed one intermediate 200 px title wrap; at widths up to 220 px the topbar gap and inset now tighten while preserving both edge controls. A cross-product sweep of widths 160, 180, 181, 220, 221 and 320 px with heights 180, 186, 187, 200, 201, 218 and 219 px confirms a positive player height, timeline containment and no horizontal document overflow at every breakpoint edge. The full frame suite passes four tests and 454 assertions, with Biome clean. No native 200 px screenshot exists; public before/after pixels are N/A.

## Round 24 frame replay

Replayed the G-Cloud 14 p. 15 JPEG at 1154 × 644 and sampled the existing Europa clip at 00:00, 00:03, 00:06 and 00:09. The clip still shows a perspective view, not a second registered frame. Public image search returned neighboring Map and Vertex timeline interfaces, not a front-on FMV screenshot. The YouTube CLI was unavailable on this checkout's PATH. The local server started on port 8960 against the task database, but the live route was gated by sign-in, so the pixel replay used a mounted production Video component in Chromium with a 32 px placeholder shell, an expanded civilian observation and external imagery blocked. It is not a full-server screenshot.

The native first scanline of the 28 px transport is closer to `#202a33` than the old `#111418` divider. The correction retains its 1 px width and does not move any controls. At threshold 0.1, the isolated 874 × 1 scanline (x280, y521) moved from 21/874 to 0/874 differing pixels (2.403% → 0%). Removing the divider altogether worsened the 28 px crop to 15.377%. Ruler fill trials and narrower Tagging toolbar trials were also rejected: the former worsened the full ruler crop and the latter worsened the registered context boundary.

| Fixed native crop | Before | After |
| --- | ---: | ---: |
| Transport | 15.217% | 15.132% |
| Full frame | 62.530% | 62.527% |
| Stage heading | 71.128% | Unchanged |
| Tagging pane | 22.702% | 22.702% |
| Tagging toolbar | 25.011% | 25.011% |
| Context boundary | 38.134% | 38.134% |
| Timeline | 30.868% | 30.868% |

The stage heading value is from the initial mounted replay; the paired divider trial changes no paint there. The isolated divider is not evidence of full-frame parity. Comparing the video picture, shell contents, observation data and actual detection series would require comparable public civilian content and a local player rendering equivalent source data. No open or alternate compact frame was found.

A separate local regression found the split player reached zero height at 800 × 150 even after histogram compression. The existing ruler-only layout is now used at split widths through 157 px viewport height. The regression checks 140, 150, 157, 158 and 180 px with a 32 px shell; the picture stays visible and the timeline ends at the viewport boundary. When a save status or error message appears in the Tagging footer at 800 × 140, the Tagging panel also exceeded the shell height without scrolling; split panels through 180 px height now scroll vertically so footer status stays reachable without displacing `.gx-main`. The native-height screenshot is unaffected. Public compact before/after comparison is N/A.

Keyboard focus rings on Tagging toolbar buttons and the timeline slider previously drew outside their clipping ancestors (`.gx-vd-panel-bar` clipped the left edge of `Actions`, and `.gx-main` clipped the bottom and right edges of `.gx-vd-timeline`). Setting `outline-offset: -2px` on `:focus-visible` keeps both focus indicators unclipped with zero change at rest; the focused Chromium regression failed before the fix and passed afterward. The same inset keeps the Close clip focus ring inside the saved-clip pill, which previously clipped its top and bottom edges. The focused test failed on those edges before the fix and passed all three focus cases afterward. No public focus-state reference exists (N/A).

In read-only public-link views without a status message, `.gx-vd-panel-foot` rendered as an empty 17 px strip at the bottom of the Tagging panel. Hiding `.gx-vd-panel-foot:empty` reclaims that space for the observation list (558 px at 1154 × 644) while still showing the footer whenever a status or error message appears; editable mode is unaffected. The regression failed before (height 17 px) and passes afterward. There is no public read-only Video frame to compare (N/A). The frame and comparator suites pass eight tests and 199 assertions; Biome checks all touched code files cleanly. Splitting the mounted playhead suite into three focused tests while keeping all assertions intact and aborting off-origin tile requests resolves the earlier 60-second timeout under shared-host load; it passes three tests and 280 assertions (eleven tests and 479 assertions total across the three Video frame suites).

At 320 × 180, the mounted source error view put Retry below the visible shell content, with no scrollbar. The loading and error frame now scrolls when its content exceeds the available height and still centers content when it fits. A focused Chromium regression with the production shell styles and actual `.bp6-non-ideal-state` markup checks at 320 × 100 that the error visual begins at or below the loading frame's scroll origin and that tabbing to Retry scrolls the error view rather than displacing the shell's main area. At 1154 × 644, the view fills the 612 px below the shell and centers its contents. The regression failed before the sizing fix and passed afterward. There is no public compact error frame to compare (N/A).

Chromium forced colors flattened the Tagging context, the timeline separator and the marker rail into the same fill. System-color borders preserve those separators in forced colors only. The focused regression failed before the fix and passed afterward. The detail stylesheet owns the separate playhead and clip-range treatment; the frame stylesheet no longer duplicates it. The frame and comparator run passed six tests and 190 assertions before that ownership split, and the focused separator regression passed after it. No public forced-colors reference exists (N/A).

A final production-shell CSS probe at widths 501, 550, 600 and 750 px confirmed that the stage ends at the viewport boundary and that the full-screen/feed header edges and Play control remain contained. This corrects an earlier diagnostic made with a flex-root fixture rather than the production block `.gx-main`; that fixture's min-content expansion was not a product defect. No responsive change was made from that diagnostic. A renewed full-server verification attempt on port 8960 did not reach a listening server within the bounded startup waits on the saturated host, so no new authenticated screenshot or persistence result is claimed. The temporary database was dropped and the port and worktree cleaned afterward.

At 160 px, the saved-clip context strip combined with Mark out extended 2 px beyond its panel; the Close clip button was clipped by the pill at 160 and 180 px. The compact rule reduces spacing and the Mark out footprint, and drops the decorative film icon without hiding either action. The focused regression passed 18 containment assertions across 160, 180, 181, 200, 320 and 1154 px. Two combined attempts timed out during Chromium setup when the host load exceeded 650. Once the load eased, the complete frame/comparator run passed nine tests and 217 assertions (including the native-geometry case and compact context), and the mounted playhead suite passed three tests and 280 assertions. All three owned frame suites therefore pass 12 tests and 497 assertions together, without weakening a check. There is no public compact comparator (N/A); the native pixel comparison is unchanged.

An independent read-only review of the frame stylesheet, both geometry tests and the four Video evidence notes found no additional justified frame correction. The direct reference supports the retained sidebar, toolbar/context, transport and timeline boundaries. Local compact, focus and forced-colors fixes do not satisfy the native pixel gate. A shared-browser test setup trial was rejected and reverted after one host-timeout closed the browser and cascaded into later cases; the committed tests retain independent browser lifetimes. Pinned Biome checks all four owned code files without findings.

In short viewports (`320 × 180` and `800 × 140`), the retired-source empty stage (`No source selected` with its source-picker hint) extended past the clipped stage without scrolling. `.gx-vd-stage` now sets `min-height: 0` and its direct `.bp6-non-ideal-state` child uses `min-height: 0; padding: 8px; overflow-y: auto; justify-content: safe center;` so the hint scrolls cleanly inside the stage without moving `.gx-main`, while remaining centered at `1154 × 644`. The regression failed before (`overflowY: visible`, text bottom `186`) and passed 6 assertions afterward; there is no public retired-source frame (N/A).

At `6c1ce7322`, all ten frame and comparator tests passed in a single slot run (224 assertions), alongside the 3-test/280-assertion mounted playhead suite (13 tests and 504 assertions total). Pinned Biome checks all four owned code files cleanly.

## Verification

- `bun scripts/footage/video-frame-compare.ts reference.png actual.png` compares native 1154 × 644 PNGs at threshold 0.1 using the fixed crops in the tables above. It rejects mismatched sizes or incomplete RGBA input; no footage is included in the repository. The separate `picture` diagnostic reports the local x280 y64 874 × 457 player rectangle alongside, never instead of, the full-frame result. No picture-only measurement is claimed for the deleted historical captures. `server/test/gotham-video-frame-compare.test.ts` verifies all crop edge counts, malformed input, CLI usage and missing-package reporting.
- `bun test --timeout 60000 server/test/gotham-video-frame.test.ts`: **1 pass, 25 assertions**. A 320 × 568 polish regression found the fixed 280 px Tagging sidebar left a 40 px video strip. At widths ≤500 px, the pane now occupies a 160 px band above a full-width player and timeline; viewport scrollWidth stays 320 and scrollHeight stays within 568. Native desktop measurements are unchanged. No public 320 px frame exists, so before/after public pixelmatch for this layout is **N/A**, counted evidence-limited under the operator's state rule. A short 800 × 180 viewport with four observation cards scrolls only the Tagging card list and keeps the document from vertically overflowing; no same-size public screenshot exists, so native-state pixel values for this case are **N/A**. The test includes real Blueprint CSS and a long civilian camera title; before the toolbar fix its 187 px Actions/source row had 448 px scroll width, and now it stays within 187 px. This containment is local: its public same-title before/after pixel comparison is **N/A**. A follow-up narrow-width check confirmed the transport previously overflowed by 241 px at 500 × 420; at widths ≤750 px it now keeps the clock and Play/Pause visible and hides the other transport buttons rather than scrolling the stage. No public narrow FMV screenshot exists, so its before/after reference pixels are **N/A**. This local containment fix is not claimed as screenshot fidelity.
- `bunx biome check --write web/gotham/video-frame.css web/gotham/video.tsx server/test/gotham-video-frame.test.ts` passed.
- Live isolated server on port 8960 used an isolated PostgreSQL database; native viewport Chromium measured panel x0 y32 w280 h612, stage x280 y32 w874 h612, stage toolbar h32, transport y528 h21 and timeline y549 h95.

## Round 25 frame revalidation

Re-read the four Video evidence notes and reopened the source inventory. G-Cloud 14 p. 15 xref 107 remains the only registered front-on player frame. The Europa clip remains a perspective move over the same closed player and supplies no alternate app bar, open toolbar, side-panel, compact, loading or error frame. Three renewed bounded YouTube searches could not run because `yt-dlp` is absent from this worktree; the previous round recorded the same tool absence after completing web and image searches. Six additional exact public web searches for Gotham FMV tagging, Linked observations, the ZULU tagging clock, Mark in/Mark out and the detection histogram returned the known G-Cloud service definition, unrelated video products or no results. No new public source appeared on the Video board.

The current registered comparison therefore remains unchanged: full frame **62.527%**, Tagging pane **22.702%**, Tagging toolbar **25.011%**, context boundary **38.134%**, stage heading **71.128%**, transport **15.132%** and timeline **30.868%** at pixelmatch threshold 0.1. The isolated transport top divider remains the one directly matching frame boundary, improved from **2.403% to 0.000%**. Unlike video imagery, shell content, observation metadata and generated histogram values dominate the complete crops. These are disclosed residuals, not evidence that those surfaces match 1:1.

A fresh independent read-only audit found no additional source-backed native-frame correction. The native 280 px panel, 30 px toolbar, 24 px context strip, 32 px stage header, 28 px transport and 95 px timeline remain pinned by the geometry regression.

A later local compact audit extended below the previous 160 px floor and reproduced a real containment defect at 80–159 px: the saved-clip pill, Close clip and Mark out row was 134 px wide in an 80 px panel. At those extreme widths the context caption and clip title now yield to the two actions, with tighter gaps and button padding. Both actions remain visible and the context no longer scrolls horizontally. The existing 160 px and wider layout and all native geometry are unchanged. The regression covers 80, 100, 120, 140 and 159 px in addition to the prior boundaries and failed before the fix. No public equivalent compact frame exists, so before/after product pixels are N/A.

A second 80 px audit found keyboard focus brought the Retry button 0.109 px beyond the clipped loading frame because of fractional Blueprint layout. A 1 px bottom inset gives the loading scrollport a real focus margin. The production test now uses the 80 × 100 extreme viewport and requires the button below y99.5; ordinary 1154 × 644 centering remains covered. Public loading/error pixels are N/A.

The complete 80 px stacked frame also exposed four pixels of horizontal transport overflow after the context-only fix. Under 160 px the clock, gaps and Play button now contract; under 100 px their type drops to 8 px. The cards inset also contracts from 8 px to 4 px. The viewport matrix now extends the picture/timeline/document containment checks through 80, 100, 120, 140 and 159 px and passes 270 assertions in its native-frame case. Standard mobile and native paint are outside these media queries.

An independent height audit then extended the split layout below the previous 140 px floor. From 80 through 135 px, the 32 px top bar plus 28 px transport and 43 px ruler left zero picture height. At those extreme heights only, transport and timeline are hidden so the picture remains visible; at 136 px both rows return and the picture, timeline and viewport boundary remain contained. The regression covers 80, 91, 92, 120, 135, 136, 140, 150, 157, 158 and 180 px.

The same audit found stacked mobile frames through 164 px still had zero picture height and a 165 px document. They now hide transport and timeline through 164 px, and below 95 px also hide the stage title so the player receives height after the compact Tagging band. A cross-product regression covers 80, 120 and 320 px widths at 80, 100, 120, 140 and 164 px heights, requiring a positive picture, exact document width and no vertical document overflow. Public ultra-short frames do not exist, so their pixel comparison is N/A.

Focus, forced-colors, read-only and retired-source frames also have no public same-state image and remain N/A rather than fabricated matches. Before the two ultra-short follow-ups, the complete frame and comparator run passed **10 tests with 344 assertions** through the slot limiter. On the final tree, the comparator and first seven frame cases passed before the shared 500-second outer deadline interrupted the last case; that short-split case then passed alone with **30 assertions**. The mounted playhead and responsive frame suite passes **3 tests with 280 assertions**. Biome 2.3.6 checks the two changed code files cleanly.

## Round 26 public FMV capture

`yt-dlp` is not on `PATH` in these worktrees, but `uvx yt-dlp` works. That unblocked the video search that earlier rounds recorded as impossible.

- Source: [Pentagon CTO demonstrates Maven](https://www.youtube.com/watch?v=Q5uVckUvGcQ), 1:52, downloaded at 1920 × 1080. Sampled at 00:16 to 00:28. Its content is military, so only layout, labels and geometry were taken. No frame was kept.
- 00:26 and 00:28 show the FMV player full-screen, front-on and unrotated. 00:20 shows the same player with its Tag popover open (map overlay actions, not observation tagging).
- Five more searches (FMV tagging, AIPCon video intelligence, ISR video, Maven FMV player, video analytics) found no further player. [NGA at AIPCon 5](https://www.youtube.com/watch?v=XzKnUt6NAbw) was OCR-scanned every 6 s and has no FMV surface.
- [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) was checked end to end by an edge scan and OCR every 5 s. 00:40 to 00:58 is an interviewee, not an FMV player, and the product segments are a situation workspace with no transport, zulu clock or timeline. An earlier board post that called it FMV was wrong, and was corrected on the board.

### What the player shows (1920 × 1080, 00:26)

- A 26 px app bar ends at a 1 px edge at y26. A 46 px row (y27 to y73) holds the menu (File, View, Help), an "Archived video" label, close and help icons, a Tag button, a centered zulu clock (`03 FEB 2025 15:55:07Z`) and an "AI Feedback" button at the right.
- A 384 px left pane, x0 to x383, with a 10 px seam at x374 to x383. In this app it is a Telemetry pane (Source, PLATFORM, SENSOR rows, a "Use modified telemetry" toggle), not an observation list.
- The picture runs y74 to y931.
- Transport row, y951 to y985: date, zulu time, 1x, 15 s skip, Pause, 15 s skip, 1x, Archived, and an "AI detections" legend with class counts at the right.
- The tick row below it carries day-scale labels (`18:00`, `Feb 04 00:00`, `06:00`, `12:00`).
- A detection band y1009 to y1071, filled `#2e3f49`, with 1 px bars. A separator at y1071, then an 8 px map status strip.

The detection band fill (`#2e3f49`) independently matches the `#303f4c` rail and histogram field already pinned from the G-Cloud 14 still. The transport fill is `#252b2f` here and `#283642` in the still, because the two builds differ. The frame stylesheet keeps the still's values since it is the Gotham build that the Tagging panel belongs to.

### Replay

Our mounted `Video` component was rendered at 1920 × 1080 with a 27 px stand-in app bar, then compared with the native 00:26 frame at pixelmatch threshold 0.1. Frame to frame, the same crops move 0.27% (toolbar), 0.43% (transport) and 8.3% (left pane) between 00:26 and 00:28, so the player's own chrome is stable and the remainder is content.

| Crop (1920 × 1080) | Ours vs 00:26 |
| --- | ---: |
| Entire frame | 64.887% |
| App bar and toolbar y27 to y73 | 15.701% |
| Left pane x0 to x383 | 30.067% |
| Pane and picture seam x376 to x391 | 53.515% |
| Picture | 90.130% |
| Transport y931 to y975 | 21.360% |
| Timeline y976 to y1071 | 6.028% |

These are not a defect count. The Maven build is a different product surface: its left pane is 384 px and shows Telemetry, its top row is a menu and toolbar, the picture is a live aircraft view and the detection band is 62 px. Making ours match would undo the measured native G-Cloud 14 geometry (280 px Tagging pane, 30 px toolbar, 28 px transport, 95 px timeline), which that still pins to 15 to 30% crops. No geometry change was made.

### Gaps recorded, none fixed here

- Telemetry pane (Platform and Sensor properties, "Use modified telemetry"). Our model has no telemetry fields. Needs a per-source telemetry store plus a pane variant. Not a frame task.
- Top menu row (File, View, Help, Archived video label, centered zulu clock, AI Feedback). The still has the clock in the transport instead, so this is a different layout. The AI Feedback button is the long-listed missing item.
- AI detections legend with per-class counts at the right of the transport. Maverick already has an equivalent legend, so this is a detail or flows candidate.
- Day-scale ticks. Ours label the source range (two minutes of a clip), so there is no comparable view.
- Tag popover at 00:20: map overlay actions (Open map, Remove overlay, Choose existing map, Nearby maps, Create new). Our Tag action writes an observation, so the two are different features. Not implemented.

### Large viewport check

A mounted audit at 1920 × 1080, 2560 × 1440, 3840 × 2160, 2560 × 1080 and 1920 × 600 found no document overflow, no panel growth beyond 280 px, the picture filling the remaining height, the transport and timeline staying 28 and 95 px, and a ruler of nine ticks kept inside the stage at every size. The two clipped elements that showed up (`.bp6-button-text` in the source picker and the context strip) are the intended ellipsis and overflow-hidden clips. No change was needed.

The large viewport check is now a regression (`large video viewports keep the native side panel and fixed chrome`, 30 assertions). With the comparator, the frame suite passes 11 tests and 436 assertions through the limiter.

Frames, videos and screenshots were kept in `/tmp/ref-ref-gotham-video-look-frame/` only and removed afterwards.

## Round 26 Pause button footprint

Both public players show the blue Pause button as a compact control. In G-Cloud 14 p. 15 xref107 its blue fill spans x686 to x741 and y528 to y543, so 56 × 16 px. In the Maven demo at 00:26 it measures 78 × 22 px at the video's 1.5 scale, so about 52 × 15 CSS px. Ours came from `video.css` at 76 × 20, which pushed the whole control cluster out to x506 to x922 where the still has it at x553 to x882.

`video-frame.css` now gives `.gx-vd-play` a 56 × 16 footprint, a 12 px icon and a 4 px gap. The label fits without growing, and the same size holds for Play and Pause. The compact media rules below it still win, so 80 to 159 px widths are unchanged. `video.css` is untouched.

Paired replay at 1154 × 644, same civilian source, state showing "Pause", threshold 0.1:

| Native crop | Before | After |
| --- | ---: | ---: |
| Transport x280 y521 874 × 28 | 17.624% | 15.610% |
| Entire frame | 62.442% | 62.372% |

A first attempt placed the rule after the compact media queries and broke the 80 px width containment (document scroll width 120), so the rule sits ahead of them. A 16 px icon in the same 56 px button measured 16.026%, so the smaller icon is retained. `server/test/gotham-video-frame.test.ts` pins the 56 × 16 size for both labels (red before, green after). The frame file passes 10 tests and 437 assertions, and the tooltip, playhead and comparator files pass 13 tests with 386 assertions. The residual transport difference is the other buttons, glyphs and text.

I also tried compacting the icon gaps on all the transport buttons, to pull the 396 px local cluster (x516 to x912) toward the still's 330 px (x553 to x882). It worsened the transport crop from 15.610% to 15.757% and was reverted. The remaining cluster width comes from the individual skip and speed labels, which the still renders differently.

## Round 26 transport ends

The zulu clock's text in xref107 runs x293 to x340, 9 px tall. Ours started at x283 against the 3 px transport padding. With the button reading Pause, as in the still, I swept left insets on the paired transport crop:

| Inset | Transport crop |
| --- | ---: |
| 0 px (before) | 15.602% |
| 2 px | 15.508% |
| 4 px | 15.409% |
| 6 px (kept) | 15.275% |
| 8 px | 15.389% |
| 10 px | 15.414% |
| 10 px with a 12 px clock | 15.377% |
| 12 px | 15.393% |

The 6 px inset is kept for desktop widths above 750 px, so the tablet, mobile and compact transport rules are untouched. Full frame 62.374% → 62.362%. The 10 px value that matches the ink start scores worse than 6 px because our clock glyphs are wider than the still's; the clock's own typography belongs to detail. The new frame test pins x289 at 1154 px and x283 at 750 px, and the clock stays inside 320 px. It failed before the change (x283) and passes after. The frame file passes 11 tests and 440 assertions.

The right end of the still's transport is not a playback counter. It shows two 12 px icon glyphs at x1102 to x1113 (three vertical bars) and x1125 to x1136 (a round icon), with no text. Their function cannot be identified from the still, and the Maven build ends its transport with the AI detections legend instead. Our `00:00 / 02:00` counter is therefore kept; no controls were invented. This inventory difference is part of the remaining transport residual.

## Round 26 rejected paint trials

Three more paint candidates from xref107 were replayed at 1154 × 644 with the button reading Pause. None was retained.

| Trial | Crop | Before | After |
| --- | --- | ---: | ---: |
| Tagging footer padding 10/10/9 px, to start the band at the still's y593 | Tagging pane | 26.392% | 26.392% |
| Ruler fill `#1f2c35`, the still's dominant ruler colour | Ruler | 9.408% | 10.620% |
| Ruler fill `#222c35` | Ruler | 9.408% | 10.225% |
| 2 px `#161f26` strip inside the panel's right edge (still x277–278) | Seam x272 y86 12 × 434 | 21.217% | 21.217% |
| 3 px strip of the same colour | Tagging pane | 26.392% | 26.396% |

The still's darker ruler average comes from JPEG bleed off the dark picture above it, so painting it lowers the match. The panel edge strip matches the sampled pixels at y300, but the seam crop is dominated by the neighbouring picture: x282 is bright in the still and dark in our civilian tile. Its 0.004 pp full-frame change is below noise, so nothing was kept. The rail and histogram field is already `#303f4c` against the still's `#30404d`. Row-band diffs show the remaining timeline residual is in the histogram bars (y609 to y621, up to 68%) and the ruler labels, which are data and text.

## Round 26 Tagging type sizes

The blue context strip's colour already matched xref107 exactly (`rgb(19, 124, 189)` sampled against our `#147bbc`) and its y62 to y86 bounds were right, but its caption was 12 px from `video.css`. The still's "Tagging to" ink is 6 px tall (y70 to y75) and starts at x9. Paired replay at 1154 × 644 with the button reading Pause, threshold 0.1:

| Caption size | Context strip x0 y62 279 × 24 | Context boundary x0 y60 279 × 28 |
| --- | ---: | ---: |
| 12 px (before) | 25.896% | 26.434% |
| 11 px | 21.625% | 22.773% |
| 10 px | 18.160% | 19.803% |
| 9 px (kept) | 17.130% | 18.920% |
| 8 px | 18.369% | 19.982% |
| 7 px | 19.146% | 20.648% |

At 9 px our ink is y70 to y75, exactly the still's. A 10 px caption with 10 px side padding scored worse than 8 px padding, so the strip's padding stays at 8 px.

The "Tagging" heading is 14 px in `video.css`; the still's ink there is 9 px tall (y41 to y49). The same sweep on the heading crop (x0 y32 92 × 30):

| Heading size | Heading crop | Tagging toolbar x0 y32 279 × 32 |
| --- | ---: | ---: |
| 14 px (before) | 22.899% | 26.154% |
| 12 px | 19.928% | 25.235% |
| 10 px | 17.210% | 24.395% |
| 9 px (kept) | 15.616% | 23.902% |
| 8 px | 15.181% | 23.768% |

9 px was kept over 8 px because its rendered ink height (9 px at y42 to y50) matches the still's 9 px, while 8 px renders 7 px tall. A 400 weight scored 15.000% but the glyph strokes in the still are bold, so it was not applied. Resizing the heading icon had no effect on the score.

Final frame numbers at 1154 × 644: Tagging pane 26.392% → 25.930%, toolbar 26.154% → 23.902%, context boundary 26.434% → 18.920%, transport 15.295%, timeline 17.508%, full frame 62.257%. `server/test/gotham-video-frame.test.ts` pins both type sizes (red before, green after). The frame and comparator files pass 14 tests and 452 assertions. The stage heading (73.423%) and picture (92.232%) remain dominated by imagery, as in earlier rounds.

## Round 26 ruler labels

The still's ruler labels are dim and 6 px tall (y553 to y558). Ours were 11 px type from `video.css`, rendering 8 px tall at y554 to y561. Same paired replay:

| Ruler label size | Ruler x280 y549 874 × 27 | Timeline | Ink height |
| --- | ---: | ---: | ---: |
| 11 px (before) | 9.408% | 17.514% | 8 px |
| 10 px | 8.831% | 17.348% | |
| 9 px (kept) | 7.920% | 17.094% | 6 px, y553 to y558 |
| 8 px | 7.513% | 16.952% | 5 px |
| 7 px | 7.327% | 16.929% | 5 px |

9 px is the only size whose ink reproduces the still's position and height exactly. Smaller sizes score lower only by removing ink. Full frame 62.258% → 62.210%. The type test now pins 9 px on the ruler too. The frame, comparator and playhead files pass 17 tests and 733 assertions, including the ruler label collision checks at 750 to 1154 px.

The stage heading in the still carries almost no bright ink (under 8 bright pixels per row across x500 to x940), because its title is a dim overlay over the picture. Earlier rounds rejected a transparent header (71.178% → 87.182%), so no type change is applied there.

## Round 26 transport glyph trial

The still's transport label ink is 7 to 8 px tall (y531 to y538) for the text buttons, and our 11 px labels render the same 8 px (y532 to y539), so no label size change is supported. The two bigger glyphs after the clock (y530 to y540, 11 px) are icon shapes our row draws as 8 px chevrons. Trial: sizing our transport icons to 14 or 12 px moved the paused transport crop only 15.242% → 15.156% and 15.160%, and the rendered ink height stayed 8 px, so there is no ink evidence for it and it was not applied.

## Round 26 Tagging toolbar inventory

The still's Tagging toolbar (x92 to x279, y40 to y49) holds a text label with no leading icon, a small caret at x201 to x206 and two icon buttons at x236 to x247 and x256 to x266, an image icon and a list icon. Ours holds Actions with a check-circle icon and a caret, then the source picker. The two icon buttons have no counterpart in our app and their function cannot be identified from the still.

| Trial | Tagging toolbar crop | Label ink (still: 6 px) |
| --- | ---: | ---: |
| Current, 11 px labels | 23.902% | 8 px |
| 10 px labels | 23.970% | 8 px |
| 9 px labels | 24.070% | 7 px |
| 8 px labels | 24.261% | 5 px |
| Actions icon 12 px | 23.678% | |
| Actions icon 10 px | 23.555% | |
| Actions icon hidden | 23.902% | |

Every smaller label size scored worse and none reproduced the still's 6 px ink. Shrinking the Actions icon scores slightly better, but the still has no icon in that position, so it would tune the number without matching anything pictured. None of these was applied. The remaining toolbar residual is control inventory.

## Round 26 four-branch composition

The round's frame commits were composed in a detached worktree with the current Video detail, states and flows branches (`git merge-tree`, zero conflicts, then real merge commits). Results on the merged tree:

| Suite | Result |
| --- | --- |
| Frame, comparator, playhead | 17 pass, 733 assertions |
| Detail | 15 pass, 74 assertions |
| Marker detail | 3 pass, 32 assertions |
| Tooltips | 8 pass, 117 assertions |
| Composition states, density retry | 5 pass, 144 assertions |

The first combined run reported seven failures in the detail files. They reproduced identically on the detail branch alone and came from the detached worktree lacking `bundles/frontend`: the marker test loads Blueprint fonts from there, and its first failure closed the shared browser for later cases. With the bundles linked, every file passed. The 9 px type, Pause footprint and clock inset in `video-frame.css` therefore compose with detail's `video.css` rules and with the states and flows behaviour changes.

## Round 26 cross-check against the Maven frame

The round's type and transport changes were tuned against G-Cloud 14 xref107, so they were replayed against the independent Maven 00:26 frame (1920 × 1080, Pause showing, 27 px stand-in bar) to make sure no source was improved at the other's expense. The before state is `web/gotham/video-frame.css` at `6693040ed`, the last commit before this round's frame CSS changes.

| Maven crop | Round start | Round head |
| --- | ---: | ---: |
| Entire frame | 64.894% | 64.874% |
| App bar and toolbar | 15.698% | 15.611% |
| Left pane | 30.051% | 30.056% |
| Transport | 21.558% | 21.295% |
| Timeline | 6.117% | 6.007% |

Every crop improves except the left pane, which moves 0.005 pp, within capture noise. The Pause footprint, ruler type and clock inset therefore agree with both public players, not only the one they were measured from.

## Round 26 final source search

Five new queries (Gotham 2024 FMV tagging, AIP for defense video feed, AI feedback detections, FMV player archived zulu, drone feed object detection) returned no new pltcorp FMV capture. The two plausible candidates, `arbQF8P_208` and `cwggpCxiHZ4`, were sampled every 8 s (85 and 17 frames) and OCR-scanned; neither contains zulu, Archived, Tagging, FMV, observation, telemetry or Pause text. Further YouTube downloads now require a sign-in, which is out of bounds, so the search ends here. G-Cloud 14 xref107 and Maven `Q5uVckUvGcQ` 00:26 remain the only two front-on public player frames, and both are recorded above with their residuals. Those residuals stay blocked, not passed.

## Round 26 picture area note

In every paired replay in this note the picture area is a near-black canvas (`#0e1013`): the mounted fixture aborts all requests outside `video.test`, so no map tiles load. The picture crop (92.232% against xref107, 90.130% against Maven) therefore compares an empty canvas with real footage. It says nothing about the frame and was never a target. The stage seam positions agree: xref107's strongest vertical edge is at x282 to x283, the panel boundary the frame test pins at x280, and its horizontal transport edge is at y514 to y515 where the video ends and the dark transport band starts (ours y521 after the 28 px transport).

## Round 26 source-card alert in the Tagging footer

The flows branch (`c42612417`) added a `role="alert"` message, "Save changes before opening the source.", to the shared Tagging footer message. The footer is frame-owned, so the alert was probed on a detached merge of this branch and the flows branch, with the production stylesheets and the real footer markup (input group plus `.gx-vd-saved`):

| Viewport | Footer scroll width | Alert right edge | Footer right edge | Document |
| --- | ---: | ---: | ---: | --- |
| 1154 × 644 | 279 | 269 | 279 | 1154 × 644 |
| 800 × 500 | 279 | 269 | 279 | 800 × 500 |
| 320 × 568 | 320 | 310 | 320 | 320 × 568 |
| 220 × 568 | 220 | 210 | 220 | 220 × 568 |
| 160 × 568 | 160 | 150 | 160 | 160 × 568 |
| 800 × 180 | 279 | 269 | 279 | 800 × 180 |
| 800 × 140 | 279 | 269 | 279 | 800 × 140 |
| 800 × 120 | 279 | 269 | 279 | 800 × 120 |

The alert wraps inside the footer with no horizontal overflow at any width. At 800 × 140 and 800 × 120 the Tagging panel scrolls, as the earlier ultra-short rules require, and the alert is fully inside the panel once scrolled to it. No frame CSS change was needed. Public pixels for this message are N/A.

## Round 26 composition recheck with flows 65da608f8

The flows branch at `65da608f8` changes feedback, history and race logic only. In this app the only markup change is the alert role on the existing `.gx-vd-saved` footer message. On a detached merge of this branch and flows, `server/test/gotham-video-frame.test.ts` passes 12 tests with 444 assertions, so the frame is unchanged.

## Round 27 like-for-like frame replay

The direct reference was fetched again from the public G-Cloud 14 service definition (PDF SHA-256 `23533b13280139049bc87ed9897ebd137119ba4e1e6ebfee375992120b3013b3`) and extracted as xref 107 at its native **1154 × 644** size (PNG SHA-256 `7de9e2393a16cc7c5ba1d13a1501d4bd4c237a206a329837b406603e3b698be9`). The official Europa FMV clip was also reopened at 00:04. Renewed bounded YouTube searches for FMV tagging, Maven video analytics and developer deskside returned the known Maven `Q5uVckUvGcQ` player at 00:26, the known defense-decision video without this player, or unrelated Foundry material. No new same-state frame was found.

A production-mounted civilian fixture was captured with external imagery blocked. It measured the expected panel `0,32 280×612`, topbar `280,32 874×32`, picture `280,64 874×457`, transport `280,521 874×28` and timeline `280,549 874×95`. The fixed whole crops remain dominated by different footage, labels, observations and detection data: full **64.4682%**, panel **25.8940%**, toolbar **23.5999%**, context boundary **18.9196%**, stage heading **73.4911%**, picture **92.2309%**, transport **13.5338%**, timeline **17.0155%**, ruler **7.9202%**, markers **5.0987%** and histogram **25.4291%**. They do not support a whole-frame parity claim.

Following the operator's like-for-like crop rule, equivalent chrome and empty paint were compared separately at pixelmatch threshold 0.1:

| Like-for-like crop | Before | After |
| --- | ---: | ---: |
| Toolbar fill, x70 y34 19×25 | 1.053% | 1.053% |
| Blue context interior, x182 y65 25×17 | 0.000% | 0.000% |
| Empty panel interior, x113 y474 120×90 | 0.000% | 0.000% |
| Panel divider, x279 y330 1×170 | 0.000% | 0.000% |
| Transport top edge, x280 y521 874×1 | 0.000% | 0.000% |
| Transport empty fill, x395 y526 85×19 | 0.000% | 0.000% |
| Marker-lane fill, x460 y578 54×12 | 0.000% | 0.000% |
| Open histogram lane, x300 y594 150×10 | 0.667% | 0.667% |
| Histogram footer, x360 y627 160×14 | 0.000% | 0.000% |

The broad lower-panel diagnostic included JPEG variation and reference glyphs at its edges. Its dominant reference paint is `rgb(35,48,57)` while the local frame used `rgb(35,46,57)`. `b7bc30373b` changes only the frame-owned panel backing to that sampled paint. The broad x8 y460 260×110 diagnostic improves **3.259% → 3.049%**, panel **25.8940% → 25.4021%**, and full frame **64.4682% → 64.3547%**; its uncontaminated 120×90 interior remains **0.000%**. The reference toolbar, context, transport, marker lane and histogram footer like-for-like crops are all under 2%, so no further backing or boundary change is justified.

The reference ruler is JPEG-contaminated by the moving picture above it: sampled rows vary rather than representing a stable flat fill. Trials already recorded in round 26 worsened the whole ruler. The pictured Tagging controls, annotations, source imagery, timeline labels, markers and histogram bars are not like-for-like data; they remain disclosed above rather than treated as chrome defects. Unpictured compact, open-menu, loading, error, full-screen and focus surfaces remain N/A and evidence-limited, following neighbouring Blueprint conventions.

The ruler deserves an explicit exception to the passing fill crops: x460 y561 54×13 still differs by **23/702 pixels (3.276%)**; x350 y565 100×10 differs by **40/1000 (4.000%)**. Those are same-region diagnostics above 2%, not a passing certificate. A fresh `#202a33` fill trial worsened the first crop to **5.413%** and the full ruler from **7.920% to 9.310%**, so it was rejected. The current fill was retained, and strict ruler parity remains unresolved; JPEG bleed is a possible contributor, not proof of completion. A solid-colour sweep did not find a source-supported replacement that met 2%. No fabricated gradient or JPEG texture was added.

The isolated server on port 8960 responded with the local login redirect for `/workspace/fmv-player`; no authenticated server-backed screenshot or persistence verification is claimed. The comparisons above use the production-mounted fixture, not that server. An independent read-only frame audit found no new reproducible layout defect beyond the existing breakpoint coverage.

The frame, comparator and mounted playhead suites pass **17 tests with 733 assertions** through the limiter. Pinned Biome 2.3.6 reports no findings on the two changed files. The same-region ruler residual remains above the operator's gate, so this round does not certify all measured frame surfaces as matched.

### Round 27 ruler subdivision investigation

Reopening the native reference at high magnification identified small ruler marks beneath the labels, not a uniform field: y565–567 has repeated peaks around x465,472,479,486,493,500,507,514, with larger marks near x493,630,767. The approximately 6.85px spacing represents about 20 subdivisions between pictured major ticks. The local ruler has only major labels and their short left borders. Thus the earlier broad fill diagnostics include missing marks and should not be explained away as JPEG variation alone.

A candidate generated the minor marks from the source duration and `tickEvery / 20`, with a 3px band at ruler-local y16. The new mounted regression first failed on the absent gradient, then passed duration-dependent spacing after implementation. However, its paired image worsened the full ruler from **7.9202% to 9.8186%**, timeline **17.0155% to 17.5551%** and full frame **64.3547% to 64.4150%**. Dimming the ticks improved the trial to **8.9372%** ruler, still worse than baseline. Our 120-second source produces 5.46px marks against the reference's approximately 6.85px, so these are not equivalent recording ranges. The candidate and its test were reverted completely; no speculative subdivision rule was shipped.

The remaining ruler gap needs a calibrated time-axis model, including the reference recording range, major/minor interval selection, tick origin and absolute zulu label placement. A 20-way subdivision guessed from one still is not sufficient to establish that model. This is a concrete unresolved frame feature and remains above the measured gate, not evidence-limited completion of the pictured ruler. The earlier passing blank-fill crops continue to establish only their named backing and boundary surfaces.

### Alternate public still and reproducible crops

The pltcorp Secure Collaboration brochure, page 3, xref 19 (PDF SHA-256 `c0f6da22bb71de05f924c48ebc906460b56146f3268a5228003d6a3a3c12b4f1`), supplies a 446 × 281 video illustration. The left pane and dark controls below the picture are visible, but neither the frame registration nor an equivalent Tagging or ruler state could be established. Its before/after score is N/A. No styles were taken from it.

`bun scripts/footage/video-frame-compare.ts --chrome reference.png actual.png` reports the nine fixed backdrop and boundary crops above plus the unresolved x460 y561 ruler diagnostic. Without `--chrome`, the comparator still reports the full registered regions. Both modes require native 1154 × 644 inputs.

A detached composition with the current detail, states and flows branches passed 29 tests and 893 assertions across frame, comparator, playhead, tooltips and marker detail. The branches were merged sequentially in the disposable worktree; no sibling branch was modified.

### Reproducible disconnected capture

Set `VIDEO_FRAME_CAPTURE_DIR` to a private temporary directory and run the owned playhead fixture through the limiter:

```sh
VIDEO_FRAME_CAPTURE_DIR=/tmp/video-frame \
  bun test --timeout 60000 \
  server/test/gotham-video-playhead-frame.test.ts -t 'capture the disconnected'
bun scripts/footage/video-frame-compare.ts --chrome reference.png /tmp/video-frame/video-frame.png
```

This opt-in case saves `video-frame.png` (unsaved civilian source, used by the like-for-like table) and `video-frame-clip.png` (saved clip with Start check expanded). It renders the actual production component with all off-origin requests aborted and a deliberately plain 32px shell stand-in, not the shared app bar. It reproduces the final full **64.3547%**, panel **25.4021%**, ruler **7.9202%**, all nine passing backdrop crops and the **3.2764%** ruler residual exactly. The saved-clip frame contains a blue clip-range overlay across the histogram; do not use its footer as the equivalent empty-footer crop.

The opt-in capture, existing playhead/responsive cases and comparator pass together: **7 tests, 301 assertions**. With the environment variable unset, the new capture case is explicitly skipped; ordinary geometry checks remain active. No footage assets are committed.

### Authenticated local production-shell geometry

An isolated local server on port 8960 used the assigned PostgreSQL database, `FOSSANTIR_PRODUCT=gotham`, demo civilian data and a local administrator created for this verification. After password login, `/workspace/fmv-player` opened in Chromium without page errors. The Amsterdam apron camera appeared as an unsaved New clip with zero observations. The production shell measured Tagging panel `0,32 280×612`, stage header `280,32 874×32`, picture `280,64 874×457`, transport `280,521 874×28` and timeline `280,549 874×95`. These boxes match the disconnected fixture and the native xref 107 split.

This verified authentication, demo source loading and production-shell geometry only. No server-backed observation write or reload persistence result is claimed from this run. The server was stopped by port, the task database was dropped, and the local screenshot and log were deleted.

Two independent read-only audits also found no new supported frame correction: one reviewed the native source geometry and ruler evidence; the other inspected the production component across normal, read-only, loading and error states. A temporary root CSS zoom probe was discarded because it does not model browser zoom; it is not counted as evidence of a defect.

### Compact toolbar popups

At a 160px viewport, the open Actions menu extended to x180 because Blueprint sets a 180px menu minimum. The source picker had the same overflow. `be45d490ce` bounds Video menu widths at viewports of 180px or less. The mounted Chromium regression failed at 160px before the fix, then passed 40 assertions across widths from 120 to 1154px. Both popups remain inside the viewport, and above 180px they retain their ordinary minimum width. No public frame shows these compact menus, so their pixel comparison is N/A; the change does not affect the native desktop frame.

The final complete frame, comparator and mounted-playhead run passes **19 tests, 783 assertions**, with one opt-in capture case skipped. All five touched code files pass pinned Biome. Latest pairwise merge checks against the three Video sibling branches are clean.

### Final evidence limit

Three more bounded video searches for the tagging/zulu timeline, archived detection histogram and Maven player returned no new comparable front-on ruler. Image searches returned Workshop widgets, existing Maven reposts and a perspective Gotham laptop illustration, not a registered time-axis contract. Reopening xref107 again confirms structured minor marks below the labels; they cannot be removed from the comparison as unrelated content. Masking away those marks would conceal the missing feature rather than demonstrate a match.

The stop checklist therefore remains unsatisfied for the pictured ruler. Nine backing/boundary crops are below 2%, but the **3.2764%** ruler diagnostic and missing minor subdivisions remain explicitly blocked pending a supported calibrated time-range/interval model. No all-surfaces 1:1 confirmation was submitted.

### Round 28

No new public source for the Video frame surfaced: the board shows the sibling Video agents and every other Gotham app reaching the same evidence limit. The native xref 107 split, the nine backing and boundary crops under 2% and the 3.2764% ruler residual are unchanged. The ruler still lacks a calibrated recording-range model, so its minor subdivisions are not drawn. Host load stayed near 268 throughout, with Chromium launches timing out, so no new capture was taken. There are no runtime changes in this round and no fresh pass or 1:1 claim. No port, database or scratch directory is left from this task.

A round 28 rerun of `server/test/gotham-video-playhead-frame.test.ts` through the limiter took 530 s and ended 0 pass, 4 fail, 1 skip, with 48 assertions reached. Every failure was `Target page, context or browser has been closed` at page creation, after Chromium was lost under host load around 250, not a geometry assertion. The prior 19-test, 783-assertion pass stays the latest valid result.

The comparator suite `server/test/gotham-video-frame-compare.test.ts` still passes 3 tests and 19 assertions through the limiter in round 28.

A second round 28 playhead rerun with a 200 s per-test timeout ended 0 pass, 4 fail, 1 error after 698 s at load near 250, again from lost browser targets rather than geometry assertions.

Round 28 search refresh: web queries for the FMV tagging panel and the Maven player returned the already-audited Gotham AI-Enabled Operations white paper, Maven overview pages and unrelated game guides. The white paper was already checked by the detail note and shows no registered front-on FMV frame. xref107 remains the only registered source.

Round 28 final replay: with a 300 s per-test timeout, `server/test/gotham-video-playhead-frame.test.ts` passed 4 tests and 320 assertions through the limiter in 287 s at load near 207, with the opt-in capture case skipped. This supersedes the two earlier lost-browser reruns and confirms that the current frame geometry still holds. Native residuals are unchanged: ruler 3.2764%, panel 25.4021%, full 64.3547%.

Round 28 ruler re-read: xref107 re-extracted at 1154 × 644 and scanned by luma. Beneath the time labels at y552–559, the native ruler has a row of faint tick marks at y564–568, about 7 px apart with a slightly longer mark roughly every 42 px, at a luma only 55 to 90 over the track. At this contrast, JPEG noise and unknown recording-range scale make any drawn tick set a guess. The earlier trial that drew ticks worsened the ruler crop, so the ruler stays at 3.2764% and no ticks were added. Extraction scratch was deleted.

### Round 28 chrome-masked scores

`bun scripts/footage/video-frame-chrome-mask.ts reference.png actual.png` applies the Inbox method (sample the background at the region's own corner, mask every pixel within 2 px of anything over 10 luma away from it in either image, then pixelmatch the rest) to the eleven registered regions. It requires native 1154 × 644 inputs. `server/test/gotham-video-chrome-mask.test.ts` covers masked ink, a flat fill difference and the size guard (2 tests, 6 assertions).

Run on xref107 against the disconnected capture, with the share of each region that survives the mask:

| Region | Kept | Diff of kept |
| --- | --- | --- |
| transport | 42.0% | 0% |
| timeline | 7.8% | 0% |
| ruler | 27.3% | 0% |
| markers | 81.6% | 0% |
| panel-toolbar | 0.5% | 0% |
| panel | 0.5% | 1.0905% |
| stage-heading | 5.3% | 1.4755% |
| picture | 3.0% | 43.3691% |
| full | 3.0% | 97.2912% |
| context-boundary, histogram | 0% | n/a |

This confirms that the transport, timeline and marker backdrops carry no fill or border error. It does not clear the ruler: the tick row sits 55 to 90 luma above the track, so the mask treats the ticks as ink and drops them, which is the same content that makes the unmasked ruler 3.2764%. The full and picture rows are unreliable because the corner sample falls on picture or histogram content rather than flat fill. They are not a parity claim.

Round 28 ruler track check: in the disconnected capture, our ticks row paints a uniform `#253642`-equivalent 37,49,59 fill with major tick marks only, about 138 px apart. The native track varies irregularly between roughly 26,36,45 and 48,64,77 (JPEG noise over a dark fill, not a flat color) and carries a dense minor-tick row at about 7 px pitch with a slightly longer mark every 42 px, which our ruler does not draw at all. Both reflect the same unresolved recording-range gap already recorded: without a known duration/interval to calibrate against, filling in 7 px minor ticks is a guess, and a prior guess measurably worsened the crop. No change made.

Round 28 syndicated article check: the 2023 Secure Collaboration article syndicated at roboticcontent.com (found by the Dossier states agent) embeds one Video still, `1*cUlY9ej7Hi9bI7lLhNsIYA.jpeg` (1024 × 562), captioned "Layer multiple intelligence sources and AI detections over video streams in real-time". It is the augmented-reality overlay view of Video: a dark window with a roughly 300 px left region, then a large picture area. Unlike xref107 it is not the Tagging panel with a ruler and histogram. Its size does not match any registered native frame, and the scale of the web copy is unknown. It adds a source for the pictured map overlay (Q5 00:20 Tag), which stays unimplemented because the stores have no association between videos, detections and georeferenced media. No frame geometry or paint was taken from it, and no diff was run. Downloaded copies were deleted.

Round 28 compact picker follow-up: the Video states agent saw the object picker at y+height 172 in a 140 px viewport once, after a 150 ms resize wait. Their settled probe measured y8 and bottom 132 at both 150 ms and 2 s, and the earlier 172 did not reproduce. It was the Popper reposition still settling, not a persistent overflow, so no height cap was added to `video-frame.css`.
