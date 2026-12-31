# Target Workbench frame audit

## Round 28 chrome-only frame diff

The unmasked bands stay above 2% because card text, stage names and detail content differ, so a chrome-only comparison now separates owned frame paint from that content. `scripts/gotham/workbench-frame-chrome-diff.ts` samples a background pixel at each surface's edge in both images, masks every pixel within 2px of anything differing by more than 10 luma from that sample in either image, and pixelmatches the rest at threshold 0.1 with anti-aliasing counted. It is the same method that closed the Inbox frame gap; the surface list and an explicit background sample for the pane body are in the script, and `workbench-frame-chrome-diff.test.ts` (2 tests) covers the masking and the sample.

Standalone 2256 × 1260 board still against a fresh classic-scrollbar capture of the civilian fixture at 1504 × 840 CSS px, DPR 1.5, identical sizes, no resampling:

| Surface (physical px) | Kept pixels | Mismatched | After |
| --- | ---: | ---: | ---: |
| Toolbar band x0 y40 2256×71 | 70507 | 0 | 0.0000% |
| Stage header band x0 y111 1557×72 | 71093 | 0 | 0.0000% |
| Board columns x0 y183 1557×1071 | 85283 | 1060 | 1.2429% |
| Board scrollbar x0 y1254 1557×6 | 1908 | 0 | 0.0000% |
| Pane title bar x1557 y111 699×54 | 16438 | 0 | 0.0000% |
| Pane body x1557 y165 699×1095, sample (1575,1240) | 24617 | 0 | 0.0000% |

Every pictured frame surface is under 2% once unlike content is masked. This does not make the unmasked whole frame match: its 4.47% whole, 6.64% pane and 18.51% toolbar figures above stand and come from card data, toolbar command inventory and detail content that the civilian app deliberately does not copy. The Activity still has a different height (1293) and an annotation strip, so it was not rerun with this tool. The unpictured states (menus, dialogs, folded stages, list view, compact widths, loading and error) remain evidence-limited, following the neighboring Blueprint conventions.

## Round 28 source recheck

Fresh public video searches for the Target Workbench and the targeting board (three query variants) returned the Maven demonstration clip (already inspected) and unrelated titles, no new front-on capture. The lossless 2256 × 1260 standalone board still remains reachable (HTTP 200) and is the only native frame baseline. No runtime, paint or layout change was made: the like-for-like frame crops (toolbar fill 0%, first seam 0%, pane seam 0.2833%, lower board 0.1285%, scrollbar band 0.1927%) stand as recorded below, and the remaining above-2% bands are the reference's own command inventory, shell annotation and card content. Host load was above 220 during this round; the short-frame suite finally ran through the limiter and passed 12 tests / 113 assertions (343s), while the scrollbar suite passed 5 of its tests while two tests timed out under load (linked-frame loading and failure at 240s, stage count hover at 60s), each with its assertions passing up to the cut-off and no value mismatch. No fresh parity claim is made. Unpictured states stay N/A.

## Round 27 final verification and limits

After the narrow-menu fix, the complete owned frame batch passes 20 tests / 190 assertions across native scrollbar/capture, short-frame, actual linked-filter, Assignee, Move card and compact selected-pane cases. The Assignee test now waits for the opening animation to settle before geometry checks; three focused reruns plus the full batch passed with the same bounds assertions. The final source-backed desktop measurements remain those in the reproducible capture section below: like-for-like toolbar fill 0%, first seam 0%, pane seam 0.2833%, lower board 0.1285%, scrollbar band 0.1927%, board 1.6444%. The second and third fixed-coordinate seam crops stay 3.3333%, and full whole-frame/pane bands remain above 2% because of unlike toolbar command inventory, shell annotation, card data and configured detail content. No unsupported CSS trial was retained.

## Round 27 narrow menu width

After the short-height menu cap, resizing an open Move card menu from 200px to a 160px viewport still left its right edge at x=184. Blueprint's 180px `.bp6-menu` minimum overrode `max-width`. `b4ac9ebbfa` bounds that minimum to `min(180px, 100vw - 8px)` for direct Workbench portal and context menus only. The actual component regression fails before and passes after with both edges inside 160px, without changing the ordinary 180px menu width. Linked-frame passes 1 test / 42 assertions. Public compact menu pixels remain N/A.

## Round 27 assignee picker frame

At 240 × 180, a populated 12-person Assigned to picker opened at y=-531 with height 632px, obscuring its first entries. Capping the results to `100dvh - 8px` alone reduced its height but still left it at y=-71: Blueprint's default tether kept the popup attached to the input. `5259048e04` applies the same untethered, flipping `popoverModifiers` used by the other Workbench menus, scoped to this picker, and gives its results menu internal vertical scrolling. The actual mounted component test fails before and passes after, checking bounds and the final person's reachability. Linked-frame passes 1 test / 40 assertions; short-frame and scrollbar suites passed 18 / 138. Public assignee-picker and compact-view references are unavailable, so pixelmatch is N/A before and after; desktop board pixels are unchanged. Biome reports six existing diagnostics elsewhere in `workbench.tsx`, with none on the changed line.

## Round 27 short menu frame

The actual mounted Workbench Move card popover at 200 × 160 reached y=162 (2px outside the viewport) and left its last stage beyond the visible menu. `8e8d2e0d71` caps direct Blueprint menus inside the Workbench portal and the existing context menu at `100dvh - 8px`, with vertical menu scrolling and a viewport-width cap. A real-component regression failed before and passed afterward, including scrolling to the final destination and dismissing with Escape. Linked-frame passes 1 test / 37 assertions; short-frame and scrollbar suites pass 18 tests / 138 assertions. No official short menu capture exists: its public before/after pixelmatch is N/A. The pictured 1504 × 840 native view does not use this constraint, so its earlier frame scores are unchanged.

## Round 27 short folded-stage frame

An independent local frame audit found a short-height cliff just above the existing 120px folded-stage breakpoint. At 320 × 121 CSS px with the normal 32px shell and 38px toolbar, a folded stage's count painted at y=161–181, beyond the board bottom at y=121; at 140px its glyph was visible but title and count were not. The folded control stayed keyboard-accessible by name, but its visual children were displaced. `758dc14513` extends the existing short-height treatment through 260px: retains the Expand button and diamond, hides only the impossible-to-fit vertical title/count, and leaves the full presentation intact at 280px. The mounted regression checks 121, 140, 200, 260 and 280px; short-frame plus linked-frame pass 13 tests / 148 assertions. No public short, folded viewport exists; its product pixel comparison is N/A before and after, not a claim of native matching. Desktop native 1504 × 840 scores below are unchanged.

## Round 27 reproducible frame capture

The lossless [standalone board](https://miro.medium.com/v2/1*fv40a6B0rKootdIZ0IrlTw.png), [Activity still](https://miro.medium.com/v2/1*TRpAbwXcBy3ibn0ZkOJ0Tw.png), and [Autopilot Kanban guide](https://www.palantir.com/docs/foundry/autopilot/workbench-kanban/) were fetched again. A new public video search returned the previously inspected stage demonstration and Maven clip, not another front-on Target Workbench frame. The Kanban guide is a different, light product and is not a frame baseline. No private instance was accessed.

The earlier real-scrollbar comparisons required modifying the capture script locally: Playwright hides scrollbars by default. The new optional `--classic-scrollbars` mode preserves the default detail capture and records the selected board's actual scrollbar gutter in the manifest. Reproduce with `bun scripts/capture-gotham-workbench-detail.ts /tmp/wb-capture --classic-scrollbars` and compare using `bun scripts/compare-gotham-workbench-detail.ts reference.png /tmp/wb-capture/checklist.png 0,0,2256,1260 0,0,2256,1260`. The mounted capture uses the civilian fixture at 1504 × 840 CSS pixels, DPR 1.5. The manifest and screenshot test verifies a 4px gutter and the thumb and track pixels on both Checklist and Activity; the original default capture test also passes. This is a capture correction, not an app CSS change.

| Surface and reference region | Default capture before | Classic capture after | Interpretation |
| --- | ---: | ---: | --- |
| Standalone whole, 2256 × 1260 | 4.4934% | 4.4733% | Different shell, toolbar commands and content |
| Board, x=0 y=111, 1557 × 1149 | 1.6763% | 1.6444% | Different cards and stage labels |
| Checklist pane, x=1557 y=111, 699 × 1149 | 6.6442% | 6.6442% | Different configured details, no pixel parity claim |
| Toolbar band, x=0 y=40, 2256 × 71 | 18.5109% | 18.5109% | Different shell and command inventory |
| Board scrollbar band, x=0 y=1254, 1557 × 6 | 6.3049% | 0.1927% | Capture now includes the real scrollbar |
| Activity board, source x=0 y=130 versus local x=0 y=111, 1557 × 1149 | 3.4676% | 3.4357% | Different cards and annotation; independently registered |

Threshold is 0.1, no masks, and the images are identically sized without resampling. Before and after are capture settings on the same runtime, not a product change. Source and local data deliberately differ.

Like-for-like frame samples on the classic capture at threshold 0.02 are toolbar flat fill `(1200,50,230,50)` **0.0000%**, first stage seam `(440,500,30,100)` **0.0000%**, pane seam `(1545,350,30,200)` **0.2833%**, and lower board `(0,470,1557,780)` **0.1285%**. Thumb `(20,1254,900,6)` and track `(1120,1254,420,6)` each match **0.0000%**; the complete scrollbar band is **0.2569%** at this stricter threshold. The stage top rule matches **0.0000%** when source `(100,109,300,12)` is registered to local `(100,103,300,12)`; header rule matches **0.0775%** when source `(10,173,430,6)` is registered to local `(10,168,430,6)`. These offsets expose the source's extra annotation/chrome rather than proving fixed-position alignment. At fixed coordinates the top/header bands remain **50.0000%/16.9767%**; the second and third seams each have a one-physical-pixel x offset (**3.3333%** of each 30 × 100 crop). Those narrow residuals are recorded rather than hidden or declared an exact match. A sub-pixel `gap: 4.333333px` trial eliminated the second seam offset at threshold 0.1 (whole **4.4313%**, board **1.5778%**), but doubled strict threshold-0.02 lower-board error (**0.1285% → 0.2570%**); `gap: 4.5px` worsened whole (**4.5565%**) and board (**1.7769%**). Neither was retained; `.gx-wb-columns` stays `gap: 4px`. Prior radius, divider and toolbar-height trials below also did not improve the complete frame.

The frame, short-frame and linked-frame mounted suites passed 18 tests / 151 assertions; the default and classic capture suites passed 2 tests / 21 assertions, through the slot limiter. The initial optional server-backed frame run timed out waiting for a populated board because demo data was not enabled. With `FOSSANTIR_DEMO_DATA=1` on a fresh isolated server, the full `gotham-workbench-frame.test.ts` passed 6 tests / 48 assertions, including actual desktop board/pane geometry and compact controls; the server logged zero stubs. The fresh database and owned server were removed. List view, folded stages, dialogs, popovers, compact sizes, keyboard focus, loading and failure states have no comparable public native frame; before/after pixels are N/A. They follow neighboring Blueprint conventions and are checked for local containment, not claimed as footage matches.

## References

- [Public Gotham for Defense Decision Making demonstration](https://www.youtube.com/watch?v=rxKghrZU5w8), 01:22–01:27. The dark Target Workbench is visible from 01:22 to 01:25 without a selected card. At 01:25–01:26 its selected-card detail pane opens on the right. The footage is 1920 × 1080, but the application is filmed at an oblique angle on a presentation screen, surrounded by the studio and speakers. It is not a 1920 × 1080 browser viewport. At 01:26 the camera cuts and the stage screen dims.
- [Public Gotham demonstration](https://www.youtube.com/watch?v=NaZmhnj-Q-o), around 02:33–02:40. This also shows the board from the stage, from an oblique angle, in a small part of the frame. It does not yield a native browser viewport.
- [Official Target Workbench product brief](https://www.palantir.com/assets/xrfr7uokpv1b/1IqzwzpemtBSm98TNCczao/49bbc30cbec4d2d4d189ab27bd07376c/Palantir_Target_Workbench___1_.pdf). A renewed independent public search found this 1.2 MB PDF. Its four embedded JPEG images are marketing composites, not a better same-state native browser frame than the article assets below; they establish the product surface but do not establish the missing open-menu or responsive states. Source content was not copied.
- [Official Autopilot Kanban guide](https://www.palantir.com/docs/foundry/autopilot/workbench-kanban/) and its [overview screenshot](https://www.palantir.com/docs/resources/foundry/autopilot/autopilot_overview_ia.png). This is the **light Foundry Autopilot** board, not the dark Gotham Target Workbench. It is a useful board-concept reference, not a pixel baseline for this app.
- The older `docs/apps/gotham.md` references under `research/gotham/` are not in this checkout. `docs/todo.md` incorrectly claims there is no dark Workbench reference; the first video above does show the actual board, albeit perspectively projected. No nonpublic captures were used.

## Standalone board still

The same [official public article](https://blog.palantir.com/safeguarding-freedom-87080c30a712) also captions a separate [2256 × 1260 direct board PNG](https://miro.medium.com/v2/1*fv40a6B0rKootdIZ0IrlTw.png) as the Target Workbench interface. It shows the stage columns, priority headings and right pane from a front-on perspective. The exact horizontal stage runs at physical y=700 are x=7–448, 457–898 and 908–1348, separated by #111418 gutters x=450–455 and x=900–906. This independently confirms the 300 CSS px stage pitch and #1c2127 column fill used in the follow-up below; it does not supply matching civilian card content. The board's x=1558–1576 right-pane background is #252a31. No video or screenshot from this source is committed.

## Direct dark Workbench reference

The public pltcorp article [Safeguarding Freedom](https://blog.palantir.com/safeguarding-freedom-87080c30a712) publishes two front-on dark Target Workbench captures: an animated [2256 × 1264 checklist GIF](https://miro.medium.com/v2/1*DLfoZeaanb4y2DunIsvhbA.gif), lasting 7.66 seconds, and a [2256 × 1293 annotation still](https://miro.medium.com/v2/1*TRpAbwXcBy3ibn0ZkOJ0Tw.png). The checklist at t=0 and t=5s shows the board plus right detail panel; the still shows Activity. Both use a different workflow and contain sensitive subject matter, so only frame geometry and color, never labels or content, are matched. The still has prominent overlaid orange annotations that preclude an unmasked full-frame parity comparison. These are stronger frame references than the stage videos; the initial video-only limitations below are historical, not an assertion that direct imagery remains unavailable.

A local Chromium capture at **1504 × 843 CSS pixels and device scale factor 1.5** renders 2256 × 1265 physical pixels, cropped to 2256 × 1264 for comparison with the first GIF frame. Pixelmatch threshold 0.1 gives the following same-size diagnostics. They remain above 2% because the reference data, card selection, type imagery and toolbar content differ, and GIF quantization introduces noise. No source data was copied into the civilian app.

| Registered direct GIF crop | Before toolbar alignment | After toolbar alignment |
| --- | ---: | ---: |
| Full 2256 × 1264 | 13.9787% | 13.4522% |
| Shell and toolbar, y=0–209 | 20.9249% | 19.1833% |
| Board, x=0–1529 and y=105–1263 | 12.8954% | 12.5936% |
| Details, x=1530–2255 and y=105–1263 | 13.8359% | 12.7186% |

The direct GIF's stage-column background begins near physical y=105; the earlier local capture began y=114. The app bar remains 32 CSS px and the Workbench toolbar changed **44 → 38 CSS px**, placing the local board at physical y=105 without changing LogX's independently wrapped toolbar. The pane remains 485 CSS px. The official image has a different horizontal layout and foreground data, so matching it does not justify moving all column and pane boundaries without a comparable civilian dataset. The remaining direct-frame residual is measured, not claimed complete.

## Exact frame palette follow-up

The lossless official still supplies unambiguous flat colors: column canvas `#1c2127` (for example physical x=7–448, y=500), gutter `#111418` (x=450–455, y=500), and detail canvas `#252a31` (x=1558–2244, y=500). The previous column `#282d33`, gutter `#181d23` and detail `#2f333c` have been replaced with those source values. No card colors or text styling changed in this frame commit.

A fresh paired Chromium capture at 1504 × 847 CSS px/DPR1.5 yields 2256 × 1271 physical pixels; this is a separate fixture from the earlier 843px-high capture and its scores must not be conflated. The static still includes a 23px orange annotation strip at the top and a different selected Activity state; its full diagnostic worsens 12.6713% → 12.7987% despite the exact flat-color match. Its mostly empty lower board crop (10,600,1480,550) improves 7.0523% → 6.8102%; a large detail crop stays essentially unchanged, 12.3740% → 12.3819%, because its content differs. Against the first GIF frame, the same paired capture improves full 13.4193% → 13.2626%, board (0,105,1530,1159) 12.5920% → 12.4351%, and pane (1530,105,726,1159) 12.6415% → 12.4095%. These diagnostics retain all foreground differences and are not evidence of 1:1 parity. The three computed colors are now asserted by the mounted frame regression: 3 tests, 24 assertions pass through the limiter.

## Stage pitch follow-up

The official static PNG shows stage column fills at physical x=7–448, 457–898 and 908–1348, with approximately 450 px between successive starts. At DPR1.5 this is a 300 CSS px pitch. The local 323 px width plus 5 px gap gave a 328 CSS px pitch; using a 295 px width and the existing 5 px gap gives the directly evidenced 300 px pitch. LogX overrides this width independently. In a same-session mounted Chromium comparison at 1504 × 847 and DPR1.5, the official still full frame improves 12.7993% → 12.7222%, its board x=0–1530,y=105–1270 improves 7.9834% → 7.8596%, and the animated GIF first-frame full and board improve 13.2621% → 13.2353% and 12.4351% → 12.3921%. A narrower unoccluded lower-board ROI worsens 6.8102% → 7.0370% because it overlaps moved column edges and different seeded data; no isolated ROI improvement claim is made. The 3-test/24-assertion mounted frame suite passed. All scores remain above 2% because the permitted civilian board cannot replicate the reference's foreground content.

## Round 22 direct standalone comparison

Revalidated the lossless standalone board PNG from the public article at its native 2256 × 1260. The local browser ran at 1504 × 840 CSS px and DPR 1.5 against an isolated database with a selected civilian case. Pixelmatch threshold 0.1 compares identically sized images, but different card text, detail content, shell furniture and the 4px annotation strip preclude a same-content parity claim.

The unoccluded column header at source physical x=10 is bounded by a #2f343c divider at y=111 and y=175, leaving **64 physical pixels or approximately 43 CSS px** at DPR 1.5. The annotated Activity still independently has the same 64px header at y=130–194. Local default header was 54 CSS px, with dividers at physical y=104 and y=185. Only the Workbench header now uses 43 CSS px and the source divider color; LogX keeps its existing header height. The mounted frame regression checks the change and both small viewport containment surfaces.

| Native PNG crop | Before | After | Interpretation |
| --- | ---: | ---: | --- |
| Whole image, 2256 × 1260 | 8.3439% | 8.1307% | Different board and pane contents, not 1:1 |
| Board, x=0–1556 and y=111–1259 | 4.9277% | 4.5791% | Header divider and card-group origins improve |
| Right pane, x=1557–2255 and y=111–1259 | 12.6100% | 12.6159% | Unchanged pane; slight dynamic foreground variance |
| Lower board, x=10–1489 and y=850–1149 | 2.2475% | 2.1473% | Different footer/scrollbar and seeded board foreground |
| Shell/toolbar, x=0–2255 and y=0–110 | 18.5316% | 18.5823% | No shell edit; dynamic image/background variance |

A trial setting the Workbench toolbar to source #111418 alone worsened whole image 8.3439% → 8.3580%, while changing both toolbar and header height to 43px gave 8.2892%, worse than the header-only 8.1307%. A 43px toolbar shifted the entire selected pane and worsened pane 12.6100% → 13.1317%. Those trial styles were **not** shipped. Toolbar source color cannot be independently matched without the source's different global app bar and extra annotation strip; the actual Workbench toolbar remains 38px. Local frame regression and short-height pane suite: **4 tests and 29 assertions pass**. These measurements supersede the older 54px local header measurement below.

### Right pane seam

Both lossless stills have a `#404854` vertical divider at x=1557 and detail canvas starting at x=1558. At DPR 1.5, the 699 physical pixels from the divider to the right edge correspond to 466 CSS px. The previous 485px pane started roughly 29 physical pixels too far left. The pane now uses 466px, retaining the existing narrow-screen cap and shadow. The board in the civilian capture gains 19 CSS px without resizing its stage columns. No pane controls or workflow labels changed.

Compared with the header-only capture above, full-image mismatch fell from 8.1307% to 7.8179%, board from 4.5791% to 4.1421%, and pane from 12.6159% to 12.5604%. The lower-board crop remained 2.1473%. The reference and local screenshots both measure 2256 × 1260. The 4 frame tests passed with 30 assertions, including desktop pane width, divider color and compact Close action containment. These are frame improvements, not an exact match for the populated screen.

### Remaining frame limits and validation

A final strict column-edge trial changed only the inset edge to source `#2f343c`. The source's x=6 edge then matched, but the local right edge at x=448 still precedes the reference edge x=449, and fractional DPR rasterization spreads the local stroke over adjacent pixels. Threshold-0.1 full-frame results were unchanged (7.8179% versus 7.8182% with dynamic foreground noise). This isolated color trial was not retained; a single exact stripe is not whole-column parity.

An independent read-only review identified subtly rounded stage top corners in both lossless stills: x=6–9,y=111–114 in the standalone image, repeating with a 19px vertical offset in Activity. A registered 24×22 isolated production-CSS crop at DPR1.5 tested radii 0–5px. At threshold0.02 the inset-shadow square baseline was 8.33%; 3px remained 8.33% and the best 4px was 8.14%, still above2%. The native seam audit below replaces that inset shadow with a real border and brings the square crop to 0.95%; radius candidates 1–3px worsened at least one corner crop, so no speculative radius was retained.

List view, folded stages, toolbar/card menus, Profile, Links, empty/loading/failure frames and responsive panes lack comparable public native targets. Their pixel values remain N/A, with behavior covered in the states/flows notes, rather than guessed from unrelated Autopilot imagery. Renewed exact Workbench/checklist and Gotham DevCon board video queries returned no usable new capture. The direct reference's shell stripe, toolbar command inventory, metadata configuration and checklist content differ from the permitted civilian fixture. Those differences remain visible in the scores above.

### Round 25 current-branch audit

The lossless 2256 × 1260 standalone still was fetched again and compared with a deterministic current-branch capture from `scripts/capture-gotham-workbench-detail.ts`. Pixelmatch threshold 0.1, fixed native coordinates and no masks give **4.8908%** for the whole frame, **2.2274%** for the board at x=0/y=111/1557×1149, and **6.6459%** for the selected pane at x=1557/y=111/699×1149. Exact registered frame regions remain under 2%: toolbar flat fill **0.0000%** at threshold 0.02, stage seam **0.0000%**, pane seam **0.2833%**, and lower board **0.1351%**. A toolbar-height trial from 38px to 42px improved only the toolbar band (20.2726% to 16.7011%) but worsened the whole frame (4.8908% to 4.9338%), board (2.2274% to 2.4916%) and pane (6.6459% to 6.9251%), so it was rejected.

Two local frame defects were independently reproduced outside the pictured desktop viewport. With classic non-overlay scrollbars, a narrow toolbar's horizontal scrollbar consumed 10px inside the fixed 38px height, leaving only 27px of usable height and clipping both vertical edges of 34px controls. Workbench now uses a 46px toolbar at widths through 1100px, while the evidenced desktop toolbar remains 38px. A Chromium regression with classic scrollbars verifies the Map button's full bounds and hit target at 800px and the unchanged 38px height at 1504px. At 320 × 100, the 36px sticky List heading covered the entire remaining list scrollport, so no row could be hit at any scroll position. The heading becomes non-sticky only through 120px viewport height; ordinary List geometry remains unchanged. No public compact or classic-scrollbar frame exists, so both product pixel comparisons are N/A.

Renewed exact-name video queries could not run because `yt-dlp` is absent from this host. Four fresh public image queries for Target Workbench, Maven Workbench, the checklist and `site:palantir.com` returned only the known defense SDK preview, light Autopilot screenshots and unrelated results. The official Kanban page, article still/GIF, Target Workbench brief, defense SDK preview and already documented AIPCon stage footage yielded no new same-state native frame. Directly pictured whole board and pane crops remain above 2% because their shell commands, workflow data, cards and configured detail model differ; no strict 1:1 claim is made.

The native stage itself spans x=6–449 inclusive (444 physical pixels or 296 CSS px), followed by the six physical pixel x=450–455 gutter (4 CSS px). The previous 295px stage plus 5px gap retained the 300px pitch but placed the seam one physical pixel left and painted it as an inset `#2b3037` shadow. A production-CSS synthetic at native DPR1.5 using a real `#2f343c` border, 296px stage and 4px gap improves the lossless 30×100 seam crop from 6.67% to 0.00% and the unoccluded 1360×100 three-stage crop from 0.7353% to 0.2941% at threshold0.02. The drop-target blue inset is explicitly restored over the new neutral border. LogX and folded stages remain independently sized.

Verification used Chromium against port 8948 with a persisted civilian board. Final frame plus short-height regression: **4 tests, 34 assertions pass**. Biome 2.3.6 completed with no errors or fixes; it reports existing CSS specificity and test non-null assertion warnings. The initial unqualified `bunx biome` invocation stalled, so the cached project-version executable was used. Port 8948 was stopped and downloaded references, local captures and diff images were deleted. The assigned database and a separate verification database were both dropped after shared PostgreSQL checkpoint delays; no unrelated sessions were touched.

### Compact filtered-empty frame

The mounted Workbench showed a real compact-layout defect when a card remained selected but the search returned no matches. Blueprint's non-ideal state has an intrinsic 80px minimum width. At 480px and 320px, it pushed the 466px and 316px right pane to x=80, ending at x=546 and x=396 respectively, so Close details was outside the viewport. Only the direct `.gx-wb-body > .bp6-non-ideal-state` child now flexes with `min-width: 0` and internal overflow; it does not change list or populated board geometry. Both compact frames now put the selected pane's right edge at the viewport edge and keep Close details reachable.

A follow-up mounted sweep checked the seven toolbar and detail popovers at 1504×840, 320×640 and 320×200. At 320×640 all seven already fit; an initial false null on More actions came from not waiting for the preceding popover's close transition. At 320×200, Priority filter, Move card, Priority tile and Move to destination extended past y=200 (to y=226–309) because Popper remained tethered to the button. The existing seven `Popover` wrappers now pass Popper fallback placements and untethered `preventOverflow` with 4px padding, keeping all seven menus inside the 320×200 viewport and dismissing each with Escape from focused menu content. The dedicated real-server regression and existing desktop/narrow/short cases pass **6 tests, 39 assertions**. No public filtered-empty or short-height popover frame exists, so their before/after product pixel scores are N/A; these are proven local frame containment fixes, not claimed footage matches. A final actual-component sweep found that the card context menu remained 248px tall in a 320 × 200 viewport, crossing its bottom edge by 48px. The Workbench-only menu now caps itself to the viewport with internal vertical scrolling; its mounted bounds regression fails before and passes after. Menu items and handlers are unchanged.

## What the frame shows

The dark board has a narrow top app bar, a horizontal controls row, stage columns with colored diamonds and counts, priority group headings, and cards. The selected-card frame has a fixed right detail panel with its title bar, object identity, tabs, content and bottom automatic-move strip. The earlier `1920 × 1080` Chromium capture measured a 32 px app bar, 44 px board toolbar, 323 px stage columns with 54 px headers, and a 485 px right detail panel starting at x=1435. After toolbar alignment, the toolbar is 38 px and board starts at y=70; the later stage-pitch follow-up changes columns to 295 px while the 485 px pane stays fixed. Those are **local measurements**, not measurements of a rectified public viewport. The physical projected board edges vary in x and y across the video frame; treating the full video as a browser screenshot would be misleading.

## Screen-by-screen comparison

Pixelmatch used the unaltered public 1920 × 1080 video frames and local Chromium 1920 × 1080 captures, threshold 0.1. These are raw full-video comparisons, **not app pixel-fidelity scores**: most pixels in the video are the stage, screen surround and projection, while the local image fills the frame. The diff images and captures were kept in temporary storage and not committed.

| Surface | Public frame | Raw before | Raw after | Status |
| --- | --- | ---: | ---: | --- |
| Board without details | `rxKghrZU5w8` 01:22 | 87.3244% | 87.3157% | visible, not rectifiable to a native viewport; no source-backed desktop geometry change |
| Board with details | `rxKghrZU5w8` 01:23 | 86.9480% | 86.9480% | visible, not rectifiable to a native viewport; right-pane sizing remains a local measurement |
| Collapsed columns, list view, menus and popovers | no corresponding public frame | N/A | N/A | evidence-limited; use adjacent Blueprint conventions rather than claim footage parity |
| Narrow board toolbar | no corresponding public frame | N/A | N/A | local clipping bug fixed and verified at 800 × 704 |

The full-video scores cannot be reduced to <2% without replacing the video stage with a fabricated or extrapolated application viewport. Even a perspective transform would not recover obscured or blurred pixels, nor prove the filmed app viewport dimensions. The later front-on direct GIF above supplies a same-product frame, but its data and selected state remain different; a same-data civilian capture is required to claim pixel parity.

## Frame gap fixed

At `800 × 704`, the toolbar had 1015 px of controls inside an 800 px element with `overflow: hidden`. The rightmost Map button was at x=946–1007 and could not be reached by horizontal scrolling. The toolbar now scrolls horizontally and the rightmost button can be brought to x=731–792; desktop `1920 × 1080` horizontal geometry stays unchanged. The focused Playwright regression checks the native app bar, toolbar, column and pane sizes, then scrolls the narrow toolbar and asserts Map is fully in view without moving the board layout. At 320 × 640 the fixed 485 px selected pane also extended beyond the viewport and clipped the details edge; its width is now capped at `100vw - 4px`, retaining the 4 px board sliver and a visible Close control. The focused suite verifies both narrow cases and the desktop geometry in 3 Chromium tests with 21 assertions. Neither narrow state is depicted in the public captures, so these are usability fixes rather than claimed footage matches.

The 320 × 200 local frame exposed another polish gap: the fixed-height title, entity, tabs and footer exceeded the 162px body, leaving the footer at y=194–250 below the viewport. At heights at most 280px the detail pane now scrolls as a unit; a mounted regression confirms the Move now button is reachable at y≤200 and desktop overflow behavior is unchanged (1 test, 4 assertions). The official captures do not show a short viewport, so its before/after pixel scores are N/A and this follows Blueprint's scrollable panel convention, not a claimed footage match.

### Linked-filter compact frame

A final production-component audit found that the linked-object filter's loading and error siblings displaced an already selected detail pane. At 320 × 640, loading put the 316px pane at x=48 with its right edge at 364; the error frame put it at x=28 with its right edge at 344. Close details ended at x=354 and x=334 respectively, outside the viewport. At 480px, the same states ended the pane at x=514 and x=494. The direct body-child frame rule now gives loading, error and empty states zero-base flexible width and removes their horizontal padding, so the pane ends exactly at x=320 or x=480 and Close remains reachable. A focused Chromium regression failed before the rule and passes both states at both widths; the complete frame run passes 8 tests and 47 assertions. A second mounted regression drives the actual Workbench through its context menu while the outgoing-links request is held pending, then failed, and verifies the selected pane and Close at 1504, 480 and 320px. No public source depicts a linked-filter loading or failure state, so its product pixel comparison is N/A before and after rather than a parity claim.

The mounted follow-up also reproduced a standalone board-failure height defect: Retry rendered at y=102–126 in a 320 × 120 viewport and y=92–116 at 320 × 100. The direct failure state now has a zero minimum height and internal overflow, making Retry scrollable fully into both viewports. Loading was already contained, and list view with selected details remained bounded at 800, 480 and 320px. The actual-component regression fails without the rule and passes with it. No public short failure frame exists, so its product pixel comparison is N/A.

A final independent folded-stage audit found that at 320 × 100 the Expand control itself fit y=38–100, but its vertical title and count rendered below it at y=119–157. Scrolling revealed them only by moving Expand to y=-19. At heights through 120px, Workbench now retains the complete Expand hit target and accessible stage label while hiding those secondary visual title/count elements; at 320 × 200 both remain visible as before. The actual-component regression collapses and expands the stage at 320 × 100 and verifies its bounds. There is no public short folded-stage capture, so its pixel comparison is N/A.

The board's card identities, priorities and object names differ from the projected workflow by design. Those labels must remain generic and civilian. The other Workbench aspect agents own card details, interaction states and flows; their notes cover those surfaces separately.

## Round 24 frame recheck

The [public AIPCon 9 demonstration](https://www.youtube.com/watch?v=yrtDgoqWmgM&t=190s), checked at 1080p within 03:05–05:15 after the LogX team's lead, shows Workbench on a filmed stage screen, not as a native browser capture. It is useful for recognizing the board but does not provide a reliable viewport or a compact picker frame. The lossless standalone still (`standalone.png`, 2256 × 1260), lossless Activity still (`activity.png`, 2256 × 1293) and direct Checklist GIF (`2256 × 1264`) remain the primary frame references. The public defense SDK preview (`target-api-first-frame.jpg`, 1726 × 966 JPEG) is a compressed, rescaled capture showing an unselected dark Target Workbench board under a browser/banner header (4.5 stage columns at ~381px pitch with `#111418` toolbar/gutters and `#1c2127` columns, no selected detail pane); it independently corroborates the dark toolbar and column/gutter palette but is not an unscaled lossless baseline. The light Autopilot board is only a structural reference.

Live Chromium on port 8948 rendered a five-card civilian fixture at 1504 × 840 CSS pixels and DPR 1.5 against an isolated database. The selected board was compared against the standalone PNG at 2256 × 1260 without resampling or masks. In all three official dark Workbench captures, the toolbar background is `#111418` (`rgb(17, 20, 24)`), matching the app bar and board gutters rather than the `#1c2127` stage column fill. Scoping `.gx-wb:not(.gx-lx) .gx-wb-toolbar` to `#111418` leaves LogX untouched and aligns the toolbar canvas exactly with the reference (`mean absolute channel error 13.000 → 0.000` on the unoccluded toolbar crop, `30.949 → 24.363` across the full `2256 × 56` toolbar band, and `8.870 → 8.577` across the full `2256 × 1260` image). At pixelmatch threshold `0.1`, `#1c2127` and `#111418` differ by less than the threshold tolerance so threshold `0.1` only reflects minor foreground-overlap edge variance (`+0.0087%` whole frame); both thresholds are recorded below.

| Surface | Crop and threshold | Before | After | Notes |
| --- | --- | ---: | ---: | --- |
| Unoccluded toolbar fill (standalone) | x=1200, y=50, 230 × 50, 0.02 | 100.0000% | 0.0000% | Flat-fill match (MAE 13.000 → 0.000) |
| Unoccluded toolbar fill (GIF frame 0) | x=1200, y=50, 230 × 50, 0.02 | 96.9130% | 0.0000% | Confirms `#111418` toolbar in unannotated GIF |
| Full toolbar band | x=0, y=48, 2256 × 56, 0.02 | 90.0361% | 23.2721% | 84,347 fewer differing pixels (MAE 30.949 → 24.363) |
| Full toolbar band | x=0, y=48, 2256 × 56, 0.10 | 18.6012% | 18.7999% | Threshold 0.1 ignores `#1c2127` vs `#111418`; different controls remain |
| App bar and toolbar | x=0, y=0, 2256 × 111, 0.02 | 61.2070% | 27.8732% | Different shell chrome and toolbar commands remain |
| App bar and toolbar | x=0, y=0, 2256 × 111, 0.10 | 19.3646% | 19.4636% | Different shell chrome and toolbar commands remain |
| Selected board, whole | 2256 × 1260, 0.02 | 20.0173% | 17.0808% | 83,473 fewer differing pixels (MAE 8.870 → 8.577) |
| Selected board, whole | 2256 × 1260, 0.10 | 5.2410% | 5.2497% | Different workflow data, shell and detail config; not 1:1 |
| Board | x=0, y=111, 1557 × 1149, 0.10 | 2.5906% | 2.5906% | Different cards and priorities; not 1:1 |
| Selected pane | x=1557, y=111, 699 × 1149, 0.10 | 6.6437% | 6.6437% | Different civilian metadata, tabs and checklist; not 1:1 |
| Lower board | x=10, y=850, 1480 × 300, 0.10 | 0.1351% | 0.1351% | Unoccluded columns and gutters |
| Stage seam | x=440, y=500, 30 × 100, 0.02 | 0.0000% | 0.0000% | 296px stage + 4px gutter, `#2f343c` border |
| Pane seam | x=1545, y=350, 30 × 200, 0.02 | 0.2833% | 0.2833% | 466px pane, `#404854` divider and left shadow |
| Open Add card, List view, folded stages, save-error banner | No comparable public frame | N/A | N/A | Evidence-limited local containment checks |

The live Workbench has a 32px app bar, 38px `#111418` toolbar, 296px `#1c2127` stage columns with 43px headers and `#2f343c` borders over `#111418` gutters, and a 466px `#252a31` selected pane with a `#404854` left border. Whole-frame, toolbar, board and pane crops remain above 2% because the reference's shell chrome, toolbar command inventory, card content and detail configuration differ from the civilian board. Low seam and flat-fill scores do not establish full-frame parity.

The open Add card popover measured x=4 and width=320 in a 320 × 200 local viewport, placing its right edge at x=324 outside the window. The picker width is now `min(320px, calc(100vw - 8px))` so it respects the 4px positioning margin on both sides, and `.gx-wb-add .gx-object-search` uses `max-width: 100%` so the search field shrinks cleanly with the picker without changing desktop layout. The live regression in `server/test/gotham-workbench-frame.test.ts` checks containment at 320px and 240px, the unchanged 320px picker width at 1504px, Escape dismissal, and the `#111418` toolbar background (`6 tests, 48 assertions pass`), alongside `gotham-workbench-short-frame.test.ts` (`5 tests, 39 assertions pass`, plus the 28-assertion toolbar/list scrollport focus regression below), `gotham-workbench-linked-frame.test.ts` (`1 test pass`), and `gotham-workbench-popover.test.ts` (`1 test pass`).

An additional forced-colors audit found that `.gx-wb-col.gx-drop` lost its inset drop-target highlight (`box-shadow` is stripped) and `.gx-wb-sep` disappeared (`background` without a border) under `@media (forced-colors: active)`. Scoped Workbench-only forced-colors rules now render `2px solid Highlight` outline + `Highlight` border on active drop columns and a `1px solid CanvasText` left border on `.gx-wb-sep`, with zero normal-mode change. The mounted regression in `server/test/gotham-workbench-short-frame.test.ts` failed before and passes after. The pane title bar, tabs and save-error banner also lost their background boundaries in forced colors. `cd9240347` adds 1px CanvasText bottom borders in that mode only. The expanded Chromium test failed on the missing banner border before the change and verifies all three boundaries after it, plus their absence in normal colors.

A short-height save-error audit at 320 × 100 found that a wrapped `.gx-wb-save-error` banner (77.4px) plus the 38px toolbar collapsed `.gx-wb-body` and `.gx-wb-panel` to 0px and clipped `Retry saving board` past the bottom edge. `17cd0ef0a` adds a Workbench-only `@media (max-height: 160px)` rule for `.gx-wb:not(.gx-lx):has(> .gx-wb-save-error)` that scrolls `.gx-wb` as a single unit, keeps `.gx-wb-body` non-collapsing (`flex: 1 0 auto`) and removes nested panel scroll, leaving desktop and non-alert heights unchanged. The mounted regression in `server/test/gotham-workbench-short-frame.test.ts` failed before (`panel.clientHeight === 0`) and now clicks `Retry saving board`, `Close details` and `Move now` inside 320 × 100. Public pixel comparison for forced colors and short save-error frames is N/A.

The pane-bottom footer action also clipped its Blueprint keyboard ring: at 320 × 200 the button ended at y=200 but its 2px outline with 2px outward offset reached y=204. `00e586827` adds a 2px inset, light focus-visible outline on `.gx-wb-foot-cta`, preserving footer dimensions and resting paint. The existing short-frame regression now uses the actual Blueprint footer classes and keyboard Tabs; it failed on y=204 before and verifies the entire visible ring fits inside the pane after.

A follow-up scrollport focus audit found two additional clipped rings: buttons inside the 38px `overflow-y: hidden` `.gx-wb-toolbar` clipped their outward Blueprint focus ring vertically (0.5px on 30px tools and 2.5px top / 1.5px bottom on 34px `.gx-bordered`/`.gx-wb-map` buttons), and `.gx-wb-table tbody tr` clipped its outward ring 4px past both horizontal edges of `.gx-wb-list`. `bce39ca23` scopes `outline-offset: -2px` to Workbench-only `.gx-wb:not(.gx-lx) .gx-wb-toolbar button:focus-visible` and adds the matching `2px solid #8abbff` inset ring on `.gx-wb:not(.gx-lx) .gx-wb-table tbody tr:focus-visible`, leaving LogX and resting paint unchanged. The new regression in `server/test/gotham-workbench-short-frame.test.ts` failed before (`top = -0.5` vs `clipTop = 0`) and passes after (`1 test, 28 assertions`). No public keyboard-focus frame exists, so the product comparison is N/A. Biome 2.3.6 reported zero errors on touched files. Labels and handlers were unchanged.

A final toolbar search audit found that Blueprint relies on box shadows for both the idle input boundary and focused cue. In forced colors, Search cards had no border, outline or shadow even after keyboard Tab. `ef5b1555f` gives Workbench-only `.gx-wb-search .bp6-input` a 1px CanvasText border and an inset 2px Highlight focus-visible outline in forced colors only. The keyboard regression failed before (`outlineStyle: none`, `outlineWidth: 0px`) and passes after (1 test, 6 assertions), also verifying normal-mode styles remain unchanged. No public forced-colors toolbar frame exists; pixel comparison is N/A.

Final combined rerun of `gotham-workbench-short-frame.test.ts` passed all 7 cases and 73 assertions through the limiter. Independent read-only review found no demonstrable correctness regressions or LogX selector leakage. In the very-short save-alert escape hatch, List headings scroll with the outer frame rather than remain sticky because vertical scroll ownership deliberately moves to the Workbench root; all rows and actions remain reachable. No additional List styling was introduced.

At 320 × 100, Blueprint's centered `No cards` content could start above the scroll origin: the 48px visual started at y=-14.7 while the scrollport started at y=38. `680b06c01` uses safe vertical centering for the direct Workbench empty and error frames. On overflow the content starts at the scroll origin; when it fits, it remains centered. The Chromium regression verifies the visual at the top, clicks Add card after scrolling, and checks centering at 800 × 600. It failed before and passed after (4 assertions). No comparable public empty or error frame exists; before and after pixel scores are N/A. With this fix, seven of eight short-frame cases passed in the combined run. The save-alert case timed out while creating its Chromium page, before its assertions, and passed all eight assertions in isolation on the same code.

Inside `.gx-wb-panel-scroll`, Blueprint's `height: 100%` plus `justify-content: center` on Profile, Links and Activity `NonIdealState` children caused the 48px visual to overlap `.gx-wb-tiles-wrap` above it at 320 × 320 (`visualTop = 287.7` vs `tilesBottom = 316`) and created excess scroll height on desktop. `3d6c1136e` sets `height: auto; justify-content: safe center` on `.gx-wb:not(.gx-lx) .gx-wb-panel-scroll > .bp6-non-ideal-state`, keeping empty/error states cleanly below metadata tiles and removing phantom desktop scroll while keeping Retry scrollable and clickable at 320 × 320. The mounted regression in `server/test/gotham-workbench-short-frame.test.ts` failed before (`287.66 < 316`) and passes after (`1 test, 3 assertions`). Public detail-pane empty/error frames do not exist; pixel comparison is N/A. `1b9e3c666` shares one Chromium page and cached stylesheets across the nine short-frame cases without changing any assertion; `gotham-workbench-popover.test.ts` and `gotham-workbench-short-frame.test.ts` then passed all 10 tests and 82 assertions together through the limiter.

An independent read-only audit of both lossless stills (`standalone.png` and `activity.png`) also proposed a single remaining frame geometry trial: `.gx-wb-panel-bar` (`36px` / 54 physical px) versus `25–26px` (~38 physical px, matching the unobstructed `#404854` band before the source's 22px orange strip). In a controlled production-font Chromium replay (`1504 × 840`, DPR 1.5, threshold 0.1), shifting `.gx-wb-panel-bar` to `26px` or `25px` without the source's banner pulled entity, tabs, metadata and requirements upward and worsened every full-pane diagnostic: Checklist pane regressed `6.6727% → 7.5241%` (`26px`) / `7.5303%` (`25px`), requirements regressed `4.4646% → 4.9986%` / `4.7612%`, and Activity pane regressed `12.2820% → 12.8165%` / `12.9170%` (even though the isolated top-aligned `699 × 38` bar crop at `y=105` moved `7.2547% → 6.4453%` at `26px`). The trial was **rejected** and `height: 36px` was retained; no other source-backed frame candidate remains.

## Round 26 board scrollbar

No new video was downloaded this round: the article stills remain the only front-on native Workbench frames, and the stage videos above cannot be rectified. The lossless [standalone still](https://miro.medium.com/v2/1*fv40a6B0rKootdIZ0IrlTw.png) was fetched again and compared with a fresh `scripts/capture-gotham-workbench-detail.ts` capture (1504 × 840 CSS px, DPR 1.5, threshold 0.1, no masks).

A row-by-row scan of the board crop found the lower board identical to within 0.3% down to physical y=1253. Rows y=1254–1259 then differed by 98.9%. In both lossless stills the source ends the stage columns at y=1253 and paints a 6 physical pixel (4 CSS px) horizontal scrollbar under them: a `#282e36` thumb from x=1 to x=1073 on a `#111418` track. The local columns ran to the bottom edge. Playwright's headless Chromium launches with `--hide-scrollbars` by default, so earlier captures never showed any board scrollbar. With that flag removed, the local board showed Chromium's default 15px grey classic scrollbar instead.

`640fca08c` gives the non-LogX `.gx-wb-columns` a 4px `::-webkit-scrollbar` with a `#111418` track and a `#282e36` thumb. LogX keeps its own scrollbar. `server/test/gotham-workbench-scrollbar-frame.test.ts` launches Chromium without `--hide-scrollbars` and checks the 4px gutter and both sampled colors, and that LogX is unaffected. It failed before the change (gutter 15px) and passes after it (1 test, 5 assertions).

| Native standalone crop | Before (real scrollbars) | After |
| --- | ---: | ---: |
| Board, x=0, y=111, 1557 × 1149 | 3.1246% (2.2274% with hidden scrollbars) | 2.1955% |
| Whole image, 2256 × 1260 | 4.8903% (hidden scrollbars) | 4.8703% |
| Scrollbar band, x=10, y=1240, 1480 × 20 | ~99% in rows 1254–1259 | 0.1554% |

The board residual of 2.1955% now sits almost entirely in rows y=0–440: the article's 22px orange annotation strip, a different shell and command inventory, and different card titles. Below y=440 every 40px band differs by 0.3% or less. The right pane remains 6.6459%, coming from different detail content (see the look-detail note). The toolbar band still differs because the source toolbar holds other commands with a lighter separator at y=41, and the source shell is 41 physical px rather than 48. Matching those would mean copying the reference's command set and shell, which belongs to the shell owner and has no civilian equivalent, so they are not changed. Strict 1:1 is not certified.

The source stage columns begin at physical y=111, and ours begin at y=105. A trial raised the toolbar from 38 to 42 CSS px, which puts our columns at y=111. Every score got worse: whole 4.8703% → 4.9132%, board 2.1955% → 2.4597%, pane 6.6459% → 6.9234%. The source's own shell is shorter (41 vs 48 physical px), so the six-pixel offset is a shell difference. Shifting the Workbench toolbar to absorb it misaligns everything else, so the trial was not shipped. The short-frame regression suite still passes with the new scrollbar (11 tests, 91 assertions).

### Pane divider trial

At DPR 1.5 the 1px `#404854` pane divider rasterizes as 1.5 physical pixels, so physical x=1558 blends to `#323a42`-ish values (50/57/66) where both stills show exactly one `#404854` pixel followed by flat `#252a31` (37/42/49). Fractional `border-left` widths (0.667px, 0.6px) snap to the same 1.5 pixels. A DPR 1.5 only variant using a 0.667px inset shadow gives the single pixel but moved the pane from 6.6442% to 6.6445% and left x=1558 at 32 instead of 37, so it was reverted. The edge is one pixel wide and the rest of the pane differs by content.

The source stills have no vertical scrollbars in the columns or pane (the strip at x=2245 in the annotated still is detail content), so only the board's horizontal scrollbar needed matching.

### Priority heading pitch

With the scrollbar fixed, the board's remaining residual sat in the upper rows. In the standalone still, the first stage's heading band starts at column physical y=176, the `Priority` text runs from +11 to +27, and the first card's top border is at +44. That is 44 physical px from the stage header divider to the card, about 29 CSS px. Locally the 36px heading put the text at +20–38 and the card border at +57. Trials of the heading height alone:

| Heading height | Whole | Board (x=0, y=111, 1557 × 1149) |
| --- | ---: | ---: |
| 36px (before) | 4.8903% | 2.2274% |
| 34px | 4.8177% | 2.1121% |
| 32px | 4.7426% | 1.9927% |
| 30px | 4.6617% | 1.8642% |
| 29px | 4.6676% | 1.8736% |
| 28px | 4.6689% | 1.8755% |
| 27px | 4.6711% | 1.8791% |
| 30px with 13px label | 4.6595% | 1.8607% |

These scores come from the default hidden-scrollbar capture script, so the baseline is the earlier 2.2274%. The best plain height, 30px, was shipped as a Workbench-only rule, and LogX keeps its 36px heading. The 13px label variant gains only 0.0035pp and changes typography owned by the detail aspect, so it was not shipped. With both changes the board crop is under 2%. The whole image (4.66%) and pane (6.64%) remain above 2% because of the different shell, command inventory and detail content. The look-detail owner confirmed it holds no rule on this selector. `server/test/gotham-workbench-scrollbar-frame.test.ts` now also checks the 30px Workbench and 36px LogX heading heights: red before (36), green after. The existing tests that touch these headings pass: Workbench detail (16 tests), Workbench states (9) and LogX detail (15).

With both round 26 changes and real scrollbars (the capture launched without `--hide-scrollbars`), the standalone still compares at whole 4.6416%, board 1.8323% and pane 6.6442%. The original round-start capture with real scrollbars scored 4.8903%, 3.1246% and 6.6459%. The remaining board pixels come from the card bodies, whose heights, titles and icons differ from the reference data, and from the top shell and toolbar commands. Card geometry belongs to the look-detail aspect.

As an independent check, the annotated [Activity still](https://miro.medium.com/v2/1*TRpAbwXcBy3ibn0ZkOJ0Tw.png) (2256 × 1293, board registered at source y=130 against local y=111, 1557 × 1149, threshold 0.1, real scrollbars) moved from 4.9318% on the round-start CSS to 3.6235% with both round 26 changes. Below the first card row, the standalone board (x=0, y=470, 1557 × 780) differs by 0.1285%. The top band (y=170–470) is 5.0557% because of card content, and the stage header band (y=105–177) is 8.2985% because of different stage names, diamonds and counts.

### Forced-colors scrollbar

The custom 4px board scrollbar painted both thumb and track as Canvas in `forced-colors: active`, so the thumb disappeared. A forced-colors rule now paints the track `Canvas` and the thumb `CanvasText`. The regression failed before and passes after; the scrollbar test file passes 3 tests and 8 assertions. Normal colors are unchanged. There is no public forced-colors frame, so pixels are N/A.

### Toolbar and heading combination trial

In the standalone still the app bar line sits at physical y=41 and the stage columns start at y=111, so the source toolbar band is about 69 physical px (46 CSS px) under a 27 CSS px app bar. Locally the 32px app bar (shell-owned) plus the 38px toolbar ends at y=105. Combined trials with real scrollbars, threshold 0.1:

| Toolbar / heading | Whole | Board | Pane | App bar + toolbar band |
| --- | ---: | ---: | ---: | ---: |
| 38px / 30px (shipped) | 4.6416% | 1.8323% | 6.6442% | 17.9425% |
| 42px / 26px | 4.5183% | 1.8322% | 6.9234% | 15.9155% |
| 42px / 27px | 4.5218% | 1.8377% | 6.9234% | 15.9155% |
| 46px / 24px | 4.9313% | 2.0562% | 7.7843% | 15.9834% |

The 42px toolbar improves the whole image and the toolbar band but makes the pane worse: our pane drops 6 physical px, while the source pane content sits under its 22px annotation strip. Shrinking the heading to 26px only keeps the board level. The column origin difference comes from the shell height, which belongs to the shell agents, so the toolbar stays at 38px and none of these were shipped.

### Renewed source search

A cached `yt-dlp` was found at `/root/.cache/uv/archive-v0/heq6hWYlQvV-7vn3/bin/yt-dlp`. Three new queries (target workbench kanban board demo, maven smart system workbench cards stages, gotham workbench kanban targeting board) returned only `Q5uVckUvGcQ` (already checked by flows: map and graph workflows), two short promotional clips, and the 702 s lecture `QFZWxCL1mCI`. A contact sheet of the lecture every 20 s, at 360p, showed only a presenter and slides, with no Workbench board. The two article stills therefore remain the only native frames, and the measurements above stand.

### Stage header count and options

The Activity still has readable stage headers. In all three stages, and again in the standalone still, the header shows a diamond, the stage name, a collapse glyph at physical x=375–391 and a plain white count at x=419–426 (about 14 CSS px text, no pill). No options button is drawn at rest. Ours drew the count as a 26px grey `#383e47` tag pill and kept the More button visible, so the right side of every header differed.

`dfb429933` paints the Workbench stage count as plain 14px `#f6f7f9` text and hides the stage options trigger at rest. It shows on header hover, keyboard focus within the header, or while its menu is open (`aria-expanded`, `.bp6-active`, `.bp6-popover-open`). The trigger is only hidden on hover-capable devices with forced colors off, so touch and forced-colors users always see it. LogX keeps its tag pill and visible trigger.

| Crop, threshold 0.1, real scrollbars | Before | After |
| --- | ---: | ---: |
| Standalone stage header band, y=105, 1557 × 72 | 8.2985% | 5.9900% |
| Standalone board | 1.8323% | 1.6876% |
| Standalone whole | 4.6416% | 4.5506% |
| Activity board, source y=130 vs local y=111 | 3.6235% | 3.4789% |

The trial that also collapsed the hidden trigger's width (moving the collapse glyph to the source's x position) and set an 8px header padding scored 5.9159%, 1.6830% and 4.5477%. That gain is too small to justify a zero-width focus target, so it was dropped. The remaining header band difference is stage names, diamond colors and count values. The new regression fails on the old CSS and passes after. Workbench stage bulk focus (2 tests), popover (1) and detail (16) pass. The exiting-menu file passes 6 of 7, and its Space-release case fails identically with the committed baseline stylesheet, so it is not caused by this change.

`Q5uVckUvGcQ` (the Maven demo the Video agent registered) was downloaded at 1080p and sampled every 4 s over its 112 s. It shows the FMV player, the map and the presenter, with no Workbench board in any frame, so it adds no frame reference.

### Stage header diamond and title offsets

In the standalone still the stage diamond spans physical x=25–34 (about 7 CSS px wide) and the title ink starts at x=47. Locally the diamond was drawn 10 CSS px wide at x=35–48 and the title began at x=67, because of the 18px left padding and 10px gap. `.gx-wb:not(.gx-lx) .gx-wb-col-head` now uses a 10px left padding and an 8px gap, and the diamond is scaled to 70% width with a 1.5px negative margin on each side. That puts the diamond at x=23–33 and the title at x=47. LogX is unchanged.

| Padding / gap, threshold 0.1, real scrollbars | Header band | Board | Whole |
| --- | ---: | ---: | ---: |
| 18 / 10 (before) | 5.9900% | 1.6876% | 4.5506% |
| 12 / 8 | 5.5645% | 1.6609% | 4.5338% |
| 12 / 6 | 5.3834% | 1.6496% | 4.5267% |
| 10 / 8 (shipped) | 5.3816% | 1.6495% | 4.5266% |
| 10 / 6 | 5.5877% | 1.6624% | 4.5347% |
| 8 / 6 | 5.5440% | 1.6596% | 4.5330% |

The regression checks the diamond offset, width and title box at DPR 1.5, with LogX unchanged. It is red on the old CSS and green after, and the scrollbar frame file passes 5 tests. Insert forced colors (1), Workbench detail (16), LogX detail (15) and Workbench states (9) also pass. The header band's remaining 5.38% is stage names, diamond colors and counts.

### Pane footer trial

In the standalone still the pane footer's `#404854` divider sits at physical y=1199, and the blue automatic-move button runs from y=1213 to the image's last row at y=1259, with no hint text above it. Locally the divider sits at y=1173, because the footer starts with the `Moves to … once this checklist is complete` hint line above the button. A trial that visually hid the hint (left in the accessibility tree) moved the divider to y=1200 and improved the footer band (x=1557, y=1160, 699 × 100) from 5.3791% to 4.6609%, the pane from 6.6442% to 6.5817% and the whole image from 4.5266% to 4.5089%. It was not shipped. The source button reaches the image's bottom edge, so the still is cropped through the footer, and a hint below the button can't be ruled out. Hiding the stage-specific automation hint on that evidence would remove information sighted users rely on. The hint, button and footer geometry are unchanged.

### Toolbar control height

The standalone still's bordered toolbar controls (for example at physical x=700) run from y=55 to y=91: 36 physical px, or 24 CSS px. Locally the bordered controls were 34px, the segmented view buttons 32px, and the drop and plain buttons and search input 30px. `6463d4db5` sets Workbench toolbar buttons, drops, segment buttons and the search input to 24px. The toolbar stays 38px and LogX is unchanged. Real scrollbars, threshold 0.1:

| Crop | Before | After |
| --- | ---: | ---: |
| App bar and toolbar band, y=40, 2256 × 71 | 19.3999% | 18.5109% |
| Whole image | 4.5266% | 4.4765% |
| Board | 1.6495% | 1.6495% |

The rest of the band is a different command inventory, labels and the shell. The new regression is red on the old CSS and green after. Short frame (11 tests), states (9) and LogX frame (6) pass. Flows: add card, Escape, and both priority-group drag cases pass on rerun with this CSS. They had timed out at 120 s in a parallel run under load. The linked-objects filter case fails with an empty linked list on both the baseline and the new CSS, so it is not caused by this change.

### Toolbar inventory limits

Registered at y=55–91, the standalone still's toolbar starts with a green labeled button (`#238551`-range fill with a lighter edge, physical x=13–162, about 100 CSS px wide) followed by bordered controls at x=170–441, 450–485, 493–567, 575–649, 657–731, 739–917, 925–1055 and 1063–1196, then a group at x=1433–2244. Ours has two 24px icon tools, a 210px search field, two sort and group drops, a view toggle and the Links, Priority and Map buttons. The control count, widths and the green primary action belong to the reference's own command set. Matching them would need labels and commands that Workbench does not have, so the remaining 18.5% of the toolbar band is documented, not chased. The control height (24px) and the app bar/toolbar split are the only registered geometry that carries over.

### Round 26 frame surface inventory

| Surface | Public frame | Before (round start) | After | Status |
| --- | --- | ---: | ---: | --- |
| Board, standalone (x=0, y=111, 1557 × 1149) | standalone still | 3.1246% | 1.6495% | under 2% |
| Board, Activity still (source y=130) | Activity still | 4.9318% | about 3.4% | content (cards, stage labels) |
| Whole image | standalone still | 4.8903% | 4.4765% | shell, commands, detail content |
| App bar and toolbar band | standalone still | 19.3999% | 18.5109% | reference command inventory and shell |
| Stage header band | standalone still | 8.2985% | 5.3816% | stage names, colors, counts |
| Selected pane | standalone still | 6.6459% | 6.6442% | detail content, owned by look-detail/states |
| Pane seam, stage seam, scrollbar band | standalone still | 0.28% / 0% / ~99% | 0.28% / 0% / 0.16% | under 2% |
| Folded stages, List view, toolbar menus and popovers, compact widths, short heights, forced colors | none | N/A | N/A | evidence-limited; follow the Blueprint conventions of the pictured board |

The pane title bar (36px, rejected 25–26px trial above), footer (hint trial rejected above), toolbar height (42/46px trials rejected) and pane divider (inset trial rejected) have all been measured. None of the remaining above-2% crops has a frame-only cause left to fix.

### Stage count size

All three source stage counts have digit ink 10 physical px tall (y=27–36 below the header divider). The local 14px count drew 15px ink, the same as the title. `db2e97b49` sets the Workbench stage count to 12px. 10px and 11px were also tried:

| Count size | Header band | Board | Whole |
| --- | ---: | ---: | ---: |
| 14px (before) | 5.3816% | 1.6495% | 4.4765% |
| 12px (shipped) | 5.3004% | 1.6444% | 4.4733% |
| 11px | 5.3673% | 1.6486% | 4.4759% |
| 10px | 5.3629% | 1.6483% | 4.4758% |

The scrollbar frame file passes 6 tests with the updated size assertion.

### Rejected stage header variants

Three further single-variable trials against the standalone still were rejected, leaving the shipped values in place:

| Trial | Header band | Board | Whole |
| --- | ---: | ---: | ---: |
| Shipped: 43px header, `#2f343c` divider, 14px title, 12px count | 5.3004% | 1.6444% | 4.4733% |
| 13px stage title | 5.4253% | 1.6522% | 4.4782% |
| 35px header with the same divider | 5.9525% | 1.9213% | 4.6476% |
| 43px header with a `#111418` divider | 5.3308% | 1.6463% | 4.4745% |

The source's single divider row is `#2f343c` (47,52,60) at physical y=175 across the full column width, which the shipped 43px header and divider color already reproduce. The remaining 5.30% of the header band is the reference's stage names, diamond colors and count values.

### What the top band compares

The fixture that produces the toolbar band score (`scripts/capture-gotham-workbench-detail.ts`) mounts only the Workbench component under a blank 32px shell offset, so physical y=0–48 is an empty `#111418` strip. The source still draws its shell there: a 4px orange annotation strip at y=0–3, a one-pixel `#42515c` line at y=41, and the app bar's controls at y=19–28 (search glyph and launcher at x≈1100). The full-width top band (y=0–111, 17.94%, now 15% of it above the toolbar) therefore mixes in shell pixels that the Workbench component does not own and the fixture does not render. The toolbar-only band (y=48–111) compares only Workbench's own controls. The shell bar's match to the public frames is tracked in `ref-gotham-shell-look-frame.md`.

### Rejected sub-pixel column border trials

At DPR 1.5 the 1px stage column border rasterizes as one `#2f343c` pixel plus a blended `#252a31` pixel (local x=6 and x=7 at y=700). The source has one clean `#2f343c` pixel at x=6, then flat `#1c2127`. Two DPR-1.5-only variants were tried:

| Variant | Board | Whole | Lower board | Edge pixels at y=700 |
| --- | ---: | ---: | ---: | --- |
| Shipped 1px border | 1.6444% | 4.4733% | 0.1285% | x=6 `#2f343c`, x=7 blended |
| 0.667px outline, -0.667px offset | 2.4037% | 4.8977% | 0.8992% | edge moved to x=5 and x=450 |
| 0.667px inset shadow, transparent border | 1.5163% | 4.3377% | 0.0000% | `#2f343c` gone; x=6 and x=449 become column fill, header and top rules disappear |

The inset-shadow variant scores lower only because the threshold-0.1 comparison tolerates the missing `#2f343c` edge against flat fill. It deletes the source's visible border and header rules rather than matching them, so it was rejected along with the outline variant. The shipped 1px border stays.

### Activity still board bands

Comparing the annotated Activity still's board (source y=130 against local y=111, threshold 0.1) gives 3.4676% overall, 4.7242% for the stage header band and 0.1285% for the lower board. A 20-row scan of the upper board locates the difference precisely: y=111–131 differs by 6.1%, the first card row (y=211–311) by 48–83%, the second group (y=311–411) by 20–27%, and everything from y=431 down by 0.3%. The large bands are the source's card bodies, which carry different titles, icons, priorities and object types. The frame rules around them already agree to within a few tenths of a percent, so the remaining board difference is card content, which the look-detail aspect owns.

### Where the whole-image residual sits

A 6 × 12 grid scan of the standalone still against the current capture (per-pixel RGB sum difference above 30) puts the largest cells on the first card rows of the board (x=0–1128, y=210–420) and on the selected pane's checklist body (x=1504–2256, y=420–735). Frame bands, seams and the lower board contribute almost nothing. Both hot zones are component content, the card bodies and the configured checklist rows, which the look-detail and look-states aspects own. No frame cell is among the largest residuals.
