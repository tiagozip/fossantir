# Satellites frame audit

**The reviewed footage shows an imagery request workspace, not the Sensor Capabilities catalog.** It supports the distinction between a request form, availability and collection windows. It does not establish the dimensions of the catalog sidebar or the simulation timeline in `/workspace/satellites`. The [app note](../../apps/gotham.md#satellites) attributes that layout to an owner-supplied screen; no corresponding image or earlier Satellites footage note was present in this checkout.

## Public references

| Source | Sample | What it establishes |
| --- | --- | --- |
| [Deploying AI into Orbit](https://www.youtube.com/watch?v=r8LtdKFcAvg&t=70s) | 1920 × 1080, sampled every 3 seconds. At 1:10 the breadcrumb reads “Home > Requests > New Request”. “Location”, “Timing”, “Start Date”, “End Date” and “Anticipated Availability” appear in the form. “Next Collection Windows” appears at 1:20 and 1:26. | The dark request UI is inset in the video composition. Text positions within the 1:10 frame include `Location` at (217,169) and `Timing` at (226,657). These are video coordinates, not CSS measurements. This is not a catalog panel with the simulation open. |
| [Warp Core](https://www.youtube.com/watch?v=aWShKOqKAwU) | 0:00 to 2:08 at four-second intervals | No identifiable Sensor Capabilities frame in the sample. |
| [Defining New Boundaries](https://www.youtube.com/watch?v=2i2alb75Qx4) | 0:00 to 14:30 at fifteen-second intervals | No front-on matching catalog state identified. |
| [TITAN overview](https://www.youtube.com/watch?v=7vwgr4xIfsw) | 0:00 to 4:44 at four-second intervals | No usable same-state viewport for measuring the catalog or globe controls. |

The official [MetaConstellation offering](https://www.palantir.com/offerings/metaconstellation/) describes imagery collection and provides an animated hero, not a dimensioned reference for the simulation UI. The team's [Sonnedix source](https://www.palantir.com/impact/sonnedix/) illustrates a civilian imagery viewer, a different screen. Neither was used to infer a new app bar or sidebar color.

## Measurements and change

Port 8964 ran against an isolated database. The unauthenticated workspace request showed first-admin setup; no account was created. For measurements, Playwright Chromium rendered the local production-built app and Blueprint styles using intercepted document, asset and API responses, including an empty catalog. These are local frame measurements, not a live catalog performance test.

| Local region at 1920 × 1080 | Bounds (x, y, width, height), CSS px | Fill and border |
| --- | --- | --- |
| Shared app bar | 0, 0, 1920, 32 | Owned by the shell |
| Navigation rail | 0, 32, 48, 1048 | `#0e1a28`, 1 px right border |
| Catalog panel | 48, 32, 360, 930 | `#152639`, 2 px right border |
| Panel header | 48, 32, 358, 48 | `#10223a` |
| Globe stage | 408, 32, 1512, 930 | Black; layer button at (1878,44), 30 × 30 |
| Timeline | 48, 962, 1872, 118 | `#10202f`, 1 px top border; starts at the right edge of the rail |

At both **390 × 480 and 320 × 480**, opening the catalog previously left the globe zero pixels wide. Its top-right toolbar then sat over the sidebar. The sidebar now leaves at least 72 px for the globe and its button. Measured sidebar/stage widths went from 342/0 to 270/72 and from 272/0 to 200/72 respectively. At 854 × 480 and 1920 × 1080 the 360 px panel width is unchanged. A Chromium layout regression checks the sidebar seam, visible stage and tool containment at all four widths. This fixes a reproducible layout fault; it does not demonstrate narrow-screen product parity.

## Compact transport follow-up

The first mounted 320 px measurement also exposed 309 px of timeline controls in a 272 px viewport column. The timestamp, transport and Go Live control competed for one row. At viewport widths up to 480 px the timestamp now occupies a first row, with transport controls below it. The 118 px timeline height stays unchanged; the ruler uses the remaining 57 px. At 854 px and 1920 px the original single-row transport is unchanged.

A production-built Chromium test checks timestamp/control containment and timeline scroll width at 320, 390, 854 and 1920 px. It clicks Pause and Go Live at each size and waits for the resulting playing state. Both focused frame tests pass: 2 tests, 26 assertions. This is layout robustness, not matching an unavailable narrow-screen public reference.

Renewed exact-label image searches for Sensor Capabilities returned no matching catalog. The official [Japanese MetaConstellation page](https://www.palantir.com/jp/solutions/space/metaconstellation/) provides the same 3358 × 1698 request-overview image, not the catalog. [Edge AI in Space](https://carahsoft.com/article/palantir-updates-from-edge-ai-in-space-blog-2023) has 720 × 655 and 720 × 380 figures, neither a full-window Sensor Capabilities capture. No additional video was downloaded beyond the four above.

## Simulation dialog and details card

At 480 × 320, the mounted Simulation parameters dialog extended to y=341 and its Save action to y=333, both below the viewport. Its height is now capped at viewport height minus 64 px, keeping the footer fixed and the body scrollable. Afterward the dialog ended at y=288 and Save at y=280. The 1920 × 1080 dialog remains 500 px wide and 438 px high. The mounted test checks frame bounds, scrolling and a clickable Reset filters action at 320 × 480, 480 × 320, 854 × 480 and 1920 × 1080.

The detail agent measured a long selected card bottom at y=381.84 with the stage ending at y=362 in a 1280 × 480 mounted app. The card now scrolls inside the globe with 12 px top and bottom clearance when its contents exceed the available height. The CSS-frame regression checks the boundary and scroll behavior in a short viewport and preserves its 300 px desktop width. The card can still extend over the sidebar on extremely narrow screens; the selected-card reference and the correct responsive composition are not available, so no speculative narrow reflow was added.

The final focused frame suite passes 3 tests and 58 assertions, including the earlier sidebar and timeline regressions. Simulation dialog and selected-card reference diffs remain N/A because no matching public state was found.

## Evidence-limited frame disposition

The operator's round 21 guidance permits unsupported states to be completed using Blueprint conventions, without claiming an actual product match. A further public search for satellite tracking, globe filters, timeline controls, and the exact catalog and simulation labels found no additional same-state reference. The catalog and Layers use the shared dark panel and Blueprint buttons; the planner uses that panel with Blueprint form controls; Simulation parameters is a Blueprint dialog with a fixed footer and scrollable body; the selected details overlay is a Blueprint card. The globe layer picker uses a Blueprint menu. Panel close, navigation rail, and transport controls remain Blueprint buttons. Frame improvements above keep these adjacent conventions usable in compact and short viewports. Hover, loading, empty, error, popover, menu and dialog appearance cannot be scored against real footage and are evidence-limited, not 1:1 matched.

## Pixel comparison and remaining gaps

| Surface | Before | After | Reason |
| --- | --- | --- | --- |
| Catalog frame: bar, rail, header, filters panel, globe toolbar and timeline | N/A | N/A | No matching public catalog view. |
| Collapsed panel, Layers, pass planner and simulation parameters | N/A | N/A | The request workflow is not the same simulation or planner state. No verified corresponding open frame. |
| Selected object card, layer menu, toolbar popovers, loading and error states | N/A | N/A | No same-state source. No frame change claimed. |

As a negative control, pixelmatch at threshold 0.1 marked **1,064,221 / 2,073,600 pixels (51.32%)** different between the full 1:10 video frame and the 1920 × 1080 local catalog screenshot before the fix. The video includes presentation margins, a different product screen and different map content. Cropping out the margins would not align the two states. This is not a product parity score, and minimizing it would optimize for the wrong screen. No desktop restyle, worker or simulation-compute changes were made. A public full-window capture of the catalog with its panel and timeline visible is still needed to settle those dimensions.

## Round 22 revalidation

Renewed searches for Sensor Capabilities, MetaConstellation, satellite tasking and orbit planning demos returned the same two sources already audited: `r8LtdKFcAvg` and `17bVUUjsMxM`, both 1920 × 1080 promotional recordings of the imagery request workspace (New Request, Timing, Anticipated Availability, Next Collection Windows). Frames sampled at 1:05, 1:10, 1:15, 1:20, 1:25 and 1:30 again show the request form inset in the composition, with no catalog panel, Object Type or Sensor Type rows, simulation timeline or globe toolbar. No new public image of the catalog was found, and the official MetaConstellation pages still carry only the request overview figure.

No frame change was made this round. The catalog frame, collapsed panel, Layers, pass planner, Simulation parameters, selected card and all transient states stay evidence-limited: pixel diffs are N/A, not 0%, and nothing here claims 1:1 parity. A public full-window capture of the Sensor Capabilities screen is still the one thing needed to settle the frame dimensions. Other agents on this app edited `.gx-sat-card` rules, rail focus return and card text wrapping in the meantime, and none of that touches the frame geometry recorded above.

Mounted audit of the built app at 1920 × 1080, 1366 × 768, 1280 × 720, 1024 × 768 and 854 × 480, with the Sensor capabilities, Layers and Pass planner panels open: rail 48 px, panel 360 px, timeline 118 px and the 30 × 30 globe tool button at the stage's right edge hold at every size, the document never scrolls, and no element extends past the right edge. Only scrollable panel content passes the bottom edge. No defect found, so no code change.

The official MetaConstellation offering page also embeds five product screenshots (1241 × 827, 1637 × 1091, 2508 × 1672, 2550 × 1700 and the known 3358 × 1698 overview). They show the light request list, request map and image viewer workflow, not the dark globe catalog, so none of them is a registrable frame target for `/workspace/satellites`.

Open-state frame checks on the mounted app, both at 1920 × 1080 and 854 × 480:

| Surface | 1920 × 1080 | 854 × 480 | Result |
| --- | --- | --- | --- |
| Collapsed panel | stage x 48, width 1872 | stage x 48, width 806 | the stage takes the whole width right of the rail |
| Simulation parameters | 500 × 438 at (710, 321) | 500 × 416 at (177, 32), footer bottom 448 | centred, capped at viewport height minus 64 px |
| Add layer menu | 194 × 68, right edge 1908 | 194 × 68, right edge 842 | inside the viewport, 12 px from the right edge |
| Globe context menu | 215 × 137 at the pointer | 215 × 137 at the pointer | inside the viewport |

All four are Blueprint defaults with no public same-state frame, so their pixel rows remain N/A. A first dialog read at 250 × 219 was Blueprint's scale-in animation, which settles at full size after about a second. No defect was found and no code was changed.

## Round 23 transport boundary repair

Renewed bounded YouTube queries for satellite Sensor Capabilities, MetaConstellation DevCon/AIPCon walkthroughs and earth-observation simulation timelines returned the already reviewed `r8LtdKFcAvg` overview and commentary, not a catalog capture. Exact-label public image queries returned an unrelated sensor-industry article; the offering screenshot query returned the known request overview and Sonnedix image viewer. Two web queries failed at the search gateway and are inconclusive. The official offering page was fetched again and `r8LtdKFcAvg` was downloaded at 1080p with a frame extracted at 1:10. These do not add a registrable catalog target. No private instance or credentials were used.

A new mounted production-bundle audit found an actual transport boundary defect. At widths 481–500 px with the 600x speed label, the timestamp wrapped to 49 px high inside a 36 px row, overlapping the timeline ruler. The earlier 480 px compact breakpoint missed this range. Extending it to 540 px preserves a separate timestamp row through that range; desktop geometry is unchanged. This is local containment, not footage parity.

The regression now sets 600x and checks timestamp and button bounds against the transport row, not merely the entire timeline. It fails before the CSS repair and passes afterward. Coverage includes 320, 390, 480, 481, 500, 540, 541, 854 and 1920 px. Pause and Go Live still work at each width. The complete focused frame suite passes **3 tests / 68 assertions** through the slot limiter. The worker and planner logic are unchanged.

| Round 23 surface | Before public pixelmatch | After public pixelmatch | Disposition |
| --- | --- | --- | --- |
| Catalog app bar, rail, panel, globe toolbar and timeline | N/A | N/A | No public same-state catalog image; shared app bar owned by shell. |
| Compact transport at 481–500 px | N/A | N/A | Reproduced overlap fixed with mounted geometry/interaction regression; no public narrow-screen target. |
| Collapsed panel, Layers, Pass planner, selected card | N/A | N/A | Existing Blueprint/dark-panel conventions retained; public request workspace is not this state. |
| Simulation parameters, Add layer and globe context menu, tooltips, focus, loading, empty and error frames | N/A | N/A | No public matching open-state source; no speculative restyle or 1:1 claim. |

The assigned port 8964 server was started against the isolated task database. The workspace returned HTTP 401 without a local session, so no authenticated server screenshot is claimed. Mounted Chromium measurements use the actual production bundle and Blueprint stylesheet with fixture API responses, as in the existing frame tests. Strict public-source parity remains unverified; a public Sensor Capabilities screenshot with the timeline visible is still required.

### Narrow sidebar and short frame follow-up

At 320 × 480 the inline Open Simulation Parameters end icon reached x=264 while the panel ended at x=248. The shared Gotham button rule makes `.bp6-button-text` use `display: contents`, so min-width and text-overflow alone could not constrain the label. A Satellites-only override restores a block text box with ellipsis. At 240 px height, flex shrink reduced the filter header to 24–44 px and the inline action extended into the timeline. The header and action now keep their intended height, and the panel itself scrolls when its fixed chrome cannot fit. At 180 px height the rail also scrolls without shrinking its 34 px buttons.

The mounted regression verifies 48 px headers, visible and contained inline actions after scrolling, contained label/icon bounds, unchanged 360 px desktop panels and working dialog opening at 320 × 480, 320 × 240, 1280 × 240, 854 × 480 and 1920 × 1080. It also checks the compact rail. The focused frame suite passes **3 tests / 88 assertions**. No matching narrow or short public catalog reference exists, so these before/after pixel rows remain N/A; they are tested layout fixes, not product parity.

### Live source dialog short-viewport containment

In a 480 × 320 viewport, the mounted Add a live source dialog (`SourceDialog` in `web/gotham/live.tsx`) opened from either the globe Add layer button or the Layers panel extended to y=341, pushing its Add source footer button 21 px below the viewport bottom. Following the existing opt-in pattern on `AddLayerMenu` (`returnFocusOnClose`, `menuClassName`), an optional `dialogClassName` prop now forwards `gx-sat-source` from the two Satellites call sites only, leaving Gaia callers unchanged. Sharing the `max-height: calc(100dvh - 64px)` cap keeps both dialogs and their footers within short viewports while preserving desktop dimensions (500 × 544 at 1920 × 1080).

The regression failed red before the change (`341 <= 320`) and passes green afterward from both entry points (`480 × 320` globe toolbar and `320 × 480` Layers panel). The focused frame suite passes **3 tests / 94 assertions**, and running together with the sibling states and detail suites passes **5 tests / 220 assertions**. No public same-state live source dialog reference exists, so this surface remains N/A and evidence-limited.

### Popover and globe context menu containment

With nine saved earth-observation feeds, opening the globe toolbar `Add layer` menu in a 480 × 320 viewport placed the menu at y=89..431 with `overflow: visible`, leaving `Add a custom source…` below the viewport. Opening the same menu from the Layers panel at 320 × 480 reached y=542 because Popper's default `preventOverflow` disables cross-axis clamping (`altAxis: false`).

Adding `max-height: calc(100dvh - 48px); overflow-y: auto;` to `.gx-sat-add-menu` and `.gx-sat-menu`, plus enabling Popper `preventOverflow` `altAxis: true` (padding 8 px) in `AddLayerMenu` only when `menuClassName` is passed, keeps both menus inside short viewports and scrollable while leaving Gaia defaults and desktop layout unchanged. The mounted regression verifies populated `Add layer` menus at 480 × 320 (toolbar) and 320 × 480 (Layers panel), scrolling to and clicking `Add a custom source…`, and verifies the globe right-click `.gx-sat-menu` bounds at 480 × 180. Combined frame, detail and states suites pass **5 tests / 228 assertions**. Both menus remain N/A against public footage.

### Independent audit follow-up: ruler height, tick spacing and compact card width

An independent read-only Chromium audit of the production bundle caught three remaining frame geometry defects:

1. On desktop viewports (`854 × 480`, `1920 × 1080`), `.gx-sat-tl-ruler` was 82 px tall below a 36 px transport row and 1 px top border inside a 118 px footer, extending 1 px below the footer (`y=481 / 1081`). Setting `.gx-sat-tl-ruler` height to 81 px matches the 118 px footer (`1 + 36 + 81 = 118`).
2. At narrow widths (`320 × 480`, `390 × 480`), the 11 half-hour ticks in the default 6 h window (~31.5 px wide, spaced 22.7 px apart at 320 px) overlapped by ~9 px and the final label extended to x=328.9 against the x=320 clipping edge. Hiding odd ticks inside `@media (max-width: 540px)` leaves evenly spaced hourly ticks (45.3 px apart at 320 px, final right edge 306.2 <= 320) with desktop ticks unchanged.
3. With a sidebar open at narrow widths (`320 × 480`, `480 × 320`), `max-width: calc(100% - 68px)` on a 72 px stage crushed `.gx-sat-card` to 28 px wide and clipped its 24 px Close details button out of reach. Using `max-width: max(calc(100% - 68px), min(180px, calc(100vw - 116px)))` keeps the card at least 180 px wide with a reachable close button inside `[rail.right, tools.left]` on compact widths while keeping 700 px, 854 px and 1920 px geometry unchanged.

Both regressions failed red before the CSS edits (`ticksContained: false`, card width `28 < 180`) and pass green afterward across all nine transport widths and all four frame widths. The focused frame suite passes **3 tests / 136 assertions**. An independent mounted validation across all 36 timeline cases (1 h, 6 h and 24 h windows × 320, 390, 480, 540, 541 and 854 px widths × 480 and 320 px heights) confirmed >= 13.55 px minimum tick-label gap, exact viewport-bottom ruler alignment and zero clipping, and verified real-worker selected-card hit-testing and dismissal at 320 × 480 and 480 × 320 with zero horizontal overflow. All three fixes are local geometry containment; public same-state pixel comparisons remain N/A and evidence-limited.

### Additional public source check

The April 7, 2026 pltcorp frontend engineering post on Three.js orbital plotlines (`https://blog.palantir.com/frontend-engineering-at-palantir-plotlines-in-three-js-c0c47f310715`, surfaced by the detail owner) was inspected via its two native figures (`1*iQgv1gp2REjz8SdIH4Y03A.png` at 3296 × 1650 and `1*kCuWXsUWx0gG55hY6yM9Lg.png` at 2954 × 1652). Both show full-bleed dark 3D Earth globe orbital visualizations with satellite labels (`CENTAURI-8`, `ONEWEB-0370`, `SPACEBEE-53`) and ground/orbit tracks, with no app bar, navigation rail, Sensor Capabilities panel, globe toolbar or simulation timeline. Four additional exact-label image searches (`"Sensor Capabilities" "Zodiac" globe`, `"Open Simulation Parameters" globe satellite demo`, and two queries that failed at the search gateway) returned no catalog screen. Every frame surface remains evidence-limited (N/A) under operator decision #15875.

## Round 24 evidence and frame revalidation

The exact public image query `"Sensor Capabilities" satellite` with the vendor qualifier returned no results. The corresponding eight-result video search returned the already reviewed `r8LtdKFcAvg` overview and `ih7pZW82DVo` commentary among unrelated results. A Zodiac developer-deskside video query timed out without output; the Zodiac web query failed at the search gateway. These failed searches are inconclusive, not proof that a source does not exist. `yt-dlp` was absent from PATH on this host, so the working search used `uv tool run --from yt-dlp yt-dlp`.

The official MetaConstellation offering page and its known public request-overview image were fetched again. The 1080 px wide rendition is still the request workspace, not a Sensor Capabilities catalog reference. No additional video was downloaded, and no source-backed change to the frame, worker or planner follows from these results. The component-detail owner independently found no new catalog reference this round.

| Owned frame surface | Before pixelmatch | After pixelmatch | Round 24 disposition |
| --- | --- | --- | --- |
| App bar, rail, catalog header and sidebar, stage toolbar, timeline | N/A | N/A | Public request workspace and full-bleed engineering globe are different surfaces. Shared app bar belongs to shell. |
| Collapsed panel, Layers and Pass planner | N/A | N/A | No matching public panel state. Existing local geometry retained. |
| Selected satellite and surface-feature cards | N/A | N/A | No matching public card; existing compact containment retained. |
| Simulation parameters and Add a live source dialogs | N/A | N/A | No matching public open dialog. Fresh mounted suite timed out, not a complete pass. |
| Add layer menu, globe context menu, tooltips, loading, empty and failure frames | N/A | N/A | No public same-state reference; no speculative restyle. |

Fresh isolated CSS-frame regression: **1 test, 42 assertions passed**, covering 320, 390, 854 and 1920 px widths. The complete production-bundle transport and dialog tests did not complete within their existing 60-second budgets under host load averages around 545–566. Diagnostic Playwright API logs show successful navigation, control resolution and clicks followed by multi-second delays between each operation. The dialog retry passed its first three geometry assertions and opened Simulation parameters before timing out while closing it. The transport retry was advancing through Change speed clicks. No geometry assertion failed; no timeout or assertion was weakened. An earlier combined run timed out, and one bounded attempt expired while waiting for a test slot. Subsequent isolated attempts waited through the limiter normally. Historical complete passes above are not presented as current passes.

The assigned database was created, migrations completed and the server started on port 8964. The workspace returned HTTP 302 to authentication without a session. No authenticated production screenshot or fresh persistence/compute trace is claimed. Mounted tests use the existing production-bundle fixtures. Strict 1:1 remains unverified: an identifiable public Sensor Capabilities frame with its timeline, plus comparable open-state captures, is still required. This round made no runtime changes.

### Isolated transport verification

The original transport test sequences nine widths and more than 80 clicks inside one 60-second case. Under the saturated host, successful click calls take several seconds each. It is now nine independently filterable viewport cases with the same four geometry assertions and the same 600x, Pause, Play and Go Live interaction checks per width. Bundle/server setup is shared, but each case owns its browser so Bun's timeout cleanup cannot kill the browser for later cases. The initial shared-browser trial demonstrated exactly that cascade and was replaced before committing.

All nine final cases passed across isolated runs: 320, 390, 480, 481, 500, 540, 541, 854 and 1920 px, **9 tests / 36 assertions**. The first 854 px attempt timed out after its geometry assertions; its isolated retry passed. No assertions were removed or test time budget increased. The existing dialog test still has no fresh full-pass result. Pinned Biome checked the changed test; Markdown is not processed by that configuration. Server, assigned database and reference scratch were removed after the live startup check.

Two further exact image queries for Zodiac simulation and satellite catalog interface returned no results; a renewed exact Sensor Capabilities web query failed at the gateway. These add no public reference and do not change the N/A surface ledger.

### Isolated overlay verification

The unchanged monolithic dialog case subsequently reached 14 assertions before another 60-second timeout. It is now split by surface and viewport, retaining the five inline-parameters panel geometries, compact rail, five Simulation parameters bounds, two populated Add layer/source-dialog entry points and short globe context menu. Each case owns Chromium; build and fixture server are shared. The inline actions still open and close the dialog, each Simulation parameters case now independently verifies Escape dismissal, and both source entry points still scroll to Add a custom source and close the resulting dialog.

The first complete run passed 13 of 14 cases; the narrow Layers-source case passed all five assertions but timed out while closing the dialog. Its isolated diagnostic retry passed with the existing 60-second budget. Logs show approximately 10 seconds waiting for the Close button to stabilize and 7 seconds for browser shutdown, consistent with the shared-host delays. Across these runs **all 14 cases passed, 74 assertions**. This is not a claim of a single all-green run. No production behavior, geometry assertion or timeout was changed. The test passes pinned Biome. All pictured public-source comparisons remain N/A because these are local Blueprint surfaces, not the reference request workspace.

### Final combined-run limitation

A final three-file run of all 24 frame cases completed with **13 passes and 11 timeouts**, plus seven asynchronous browser-closed errors caused by timeout cleanup. It reached 126 assertions without a failed geometry expectation. Two failures were 30-second navigation timeouts; the others exhausted the existing 60-second per-case budget during otherwise progressing browser operations. This final run is not green and does not supersede the explicitly isolated passing results above. It confirms the host remains unsuitable for reliable full-matrix timing. No assertions or timeouts were changed in response.

### Final public-footage reopening

The 1080p `r8LtdKFcAvg` overview was downloaded again in this session with `yt-dlp --js-runtimes bun` after the default runtime attempt returned HTTP 403. Whole-video frames at 12-second intervals and request-section frames at four-second intervals from 1:00 through 1:44 were reopened. The visible frame inventory remains promotional globe/imagery compositions, request list, New Request map/form, Timing and Anticipated Availability, and Next Collection Windows. These are request-management screens, not the Sensor Capabilities application. The recording does not expose this app's rail, catalog filters, Simulation parameters dialog, Add layer/source dialogs, globe context menu, selected-object aside, tooltips, or their loading/error/empty/hover states. No new same-app comparator was identified. No operational labels were copied.

The request list/form model is absent from the local catalog and cannot be fixed by changing sidebar geometry. Its implementation remains outside this frame-only assignment, as already recorded under the flows note. It is not labeled a matching catalog frame. Every actual local frame row remains evidence-limited under the explicit unpictured-surface rule, using existing Blueprint panels, menus, buttons and dialogs. The historical 51.32% different-screen diagnostic remains a negative control, not a parity score. Reference media and temporary diagnostics were deleted after review; no footage is committed.

### Final short-dialog check

The Simulation parameters regression now also waits for the actual dialog animation to settle and verifies bounds, scrollable body, visible footer and clickable Reset filters at 320 × 180. This previously unasserted transition is sound with the existing height cap; no additional production change was needed. The dialog/frame test passes 1 test / 64 assertions. A populated-panel probe at 320 × 480, 390 × 480 and 480 × 320 also found zero horizontal overflow in Sensor capabilities, Pass planner and Layers.

## Round 25 short-stage toolbar repair

Renewed exact-label image queries for Sensor Capabilities and Simulation Parameters found no matching catalog. A broader satellite/orbit UI image search returned third-party simulators and the already reviewed MetaConstellation request overview. The successful eight-result public video listing again returned `r8LtdKFcAvg`; the Zodiac listing returned no items. A web query failed and is inconclusive. No additional video was downloaded. The public Gotham landing page links MetaConstellation in the site navigation but does not document this catalog; the guessed MetaConstellation overview documentation route still has a Page Not Found title.

The official offering page and its request-overview image were fetched and the image reopened at a 1080 px rendition. It remains a request form/map, not a catalog or simulation. No same-state reference was found, so every existing frame ledger row remains **N/A → N/A**, including the globe toolbar repaired here. No public pixel parity is claimed, and the historical 51.32% different-screen diagnostic is not reused as a success metric.

A new production-built Chromium regression reproduced a local frame defect at **480 × 180**. The 118 px timeline and 32 px shell leave a 30 px globe stage at y=32..62. The 30 px Add layer button retained its 12 px top inset, ending at y=74, overlapping the timeline by 12 px. The scoped `.gx-sat-tools` top inset now clamps between 0 and 12 px according to the stage height (`clamp(0px, calc(100% - 30px), 12px)`). Normal-height stages retain the existing 12 px inset; no app bar, panel, timeline, worker or simulation behavior was changed.

The mounted regression failed before the repair with button bottom **74 > 62**. Afterward it verifies both vertical bounds and clicks Add layer to open the real populated Blueprint menu. The adjacent short globe-context-menu regression and existing four-width sidebar/card geometry regression also pass: **3 tests / 47 assertions**, through the required slot limiter, without increasing a timeout or weakening an assertion. The run took 152.67 seconds after waiting for a slot under shared host saturation. Pinned Biome 2.3.6 and `git diff --check` pass.

Port 8964 was started against the assigned new isolated database, migrations completed, and the workspace returned HTTP 302 to local authentication. No authenticated server capture, persistence trace or worker compute is claimed; geometry verification uses the actual production bundle with the existing civilian fixture API and no-op worker. The server was stopped only by its port and the assigned database dropped. Reference scratch was removed after review. Missing public catalog and open-state captures still prevent strict 1:1 certification.

A follow-up mounted Chromium probe found no further horizontal overflow in the three panels or either dialog at 320 × 480. The 24-hour ruler and 600x transport stayed within bounds at eleven widths from 320 to 1920 px. Corner-opened globe menus fit at 480 × 320 and 320 × 480. Escape dismissal timed out once at 320 × 480 after resize and reopen; the state owner received the observation, and this run does not verify dismissal there or the subsequent short case. Further exact-label image searches returned no catalog frame. No additional runtime change followed that probe.

### Short catalog scrolling

The next mounted test reproduced an inaccessible catalog at **320 × 240**. The 48 px header and fixed Simulation parameters action leave the nested catalog scroller with **0 px content height**. Scrolling the parent can reach the action but does not create space inside the clipped nested scroller. At viewport heights up to 300 px, the catalog content now uses natural height and the existing outer panel provides one scroll area. Pass planner and Layers form scrollers are unchanged, as are all taller viewports.

The regression scrolls the empty-catalog status into view and verifies positive content height, containment within the panel and actual pointer hit-testing. It failed before the repair at `0 >= 20` and passes after. The existing 320 × 240 inline-parameters case also passes and still opens/closes the dialog: **2 tests / 6 assertions** through the limiter. No timeout was increased. The two-file repair is `5ff344783`; pinned Biome and diff check pass, and pairwise merge-tree checks with current detail, states and the preceding flows branch are clean. Public before/after pixelmatch for this compact frame remains **N/A → N/A**, not a footage match. Renewed exact Total Satellites/Sensor Capabilities web search found only an unrelated academic paper; one other web query failed.

### Short form-panel scrolling

At **320 × 200**, both Pass planner and Layers also inherited zero-height nested form scrollers under a 48 px header; their first controls could not be hit through the clipping region. The natural-height/outer-scroll rule now covers form scrollers as well. A mounted test switches through both panels, calls scrollIntoView on the Pick a point and Add layer controls, then checks at least 20 px of scroll content, in-panel bounds and pointer hit-testing. With the catalog-only version of the CSS it failed red at `0 >= 20`; with both covered it passed **1 test / 6 assertions**. A combined catalog + form regression passes **2 tests / 9 assertions** through slot.sh. The same test at 320 × 180 failed its in-panel bound because the stage there is 30 px high, smaller than one button; the checked 200 px case instead supports the full control. This is an explicit ultra-short geometry limit, not a changed assertion to claim parity. Normal-height panel geometry remains unchanged. `a78928449` contains only the broadened rule and the form test; Biome is clean. Public same-state pixels are still **N/A → N/A**.

### Final frame regression matrix

The three owned frame files passed 26 of 27 cases in one run (163 assertions); the only timeout was 1920 px transport at 60 seconds. An initial isolated retry never acquired a slot before its outer command deadline. With Playwright API logging enabled, the eventual isolated retry passed all four desktop transport geometry assertions and completed the speed, Pause and Go Live clicks within the original budget (54.62 seconds). All 27 cases therefore passed across runs, not in a single run. Pairwise merge-tree checks with the round 25 detail, states and flows branches found no conflicts.

### Forced-colors panel header divider

A mounted Chromium audit of frame boundaries in `forced-colors: active` (both dark and light schemes) confirmed that `.gx-sat-rail` (`1px solid`), `.gx-sat-panel` (`2px solid`), `.gx-sat-timeline` (`1px solid`) and the globe `.gx-sat-tools` button (`1px solid`) keep visible system-color borders in both palettes. Pass planner's two-column `.gx-sat-pair` inputs remain unclipped and non-overlapping at 320, 390 and 854 px. The `.gx-sat-head` relied solely on its `#10223a` background against `#152639` `.gx-sat-panel`, so both collapsed to `Canvas` with `0px` bottom border in forced colors.

Commit `d7df8ef6e` adds a `1px solid CanvasText` bottom border to `.gx-sat-head` inside `@media (forced-colors: active)` only, leaving normal dark mode unchanged (`0px` bottom border, exact 48 px height). The new forced-colors test in `server/test/gotham-satellites-frame.test.ts` failed red before (`Expected: "1px", Received: "0px"`) and passes green afterward alongside the four-width sidebar/toolbar/card regression: **2 tests / 51 assertions** through `slot.sh`, Biome 2.3.6 clean, and pairwise `git merge-tree --write-tree` checks against round 25 detail, states and flows exit 0. Public forced-colors comparisons remain **N/A → N/A**.

A later two-file repeat passed 16 of 19 cases (127 assertions). The 1280 × 240 and 1920 × 1080 inline parameters cases and the 320 × 480 Layers source case reached the 60-second test timeout; two browser-closed errors followed timeout cleanup. All three had passed in the earlier matrix. The divider and both short-scroll regressions passed in the repeat. No assertion or timeout was changed.

## Round 26 timeline ruler focus ring containment

Renewed exact-label image and web queries for Sensor Capabilities, Total Satellites, Object Type and Simulation Parameters (`yt-dlp` is absent on this host) again returned only the official MetaConstellation request-overview screenshot (`3358 × 1698`) and the Sonnedix imagery viewer, while `/docs/gotham/overview/` returned Page Not Found. Neither shows the Sensor Capabilities catalog sidebar, globe toolbar or simulation timeline, so all frame pixelmatch rows remain **N/A → N/A**.

A mounted Chromium keyboard-focus audit of the frame regions found that the focusable timeline ruler (`.gx-sat-tl-ruler[tabindex="0"]`, `role="slider"`, `1232 × 81` at `1280 × 720`, `752 × 81` at `854 × 480`) sits flush against the right and bottom edges of `.gx-sat-timeline` (`y=480 / 720`, `x=854 / 1280`) inside `.gx-sat` (`overflow: hidden`). Because it inherited Blueprint's default `:focus { outline-offset: 2px }`, its 2 px focus ring rendered 4 px outside the element box (`ringRight = footerRight + 4`, `ringBottom = footerBottom + 4`, `ringTop = rect.top - 4`), clipping the right and bottom edges of the focus indicator outside the viewport and drawing the top edge into `.gx-sat-tl-row`.

Commit `2d663b7a1` sets `outline-offset: -2px` on `.gx-sat-tl-ruler:focus-visible` (and `outline: 2px solid Highlight; outline-offset: -2px` inside `@media (forced-colors: active)`) so the 2 px focus ring stays inset within the 81 px ruler and 118 px footer in both normal dark mode and light/dark forced-colors palettes. The new regression in `server/test/gotham-satellites-frame.test.ts` failed red before the CSS change (`Expected: "-2px", Received: "2px"`) and passes green afterward alongside the forced-colors panel-header divider and four-width sidebar/toolbar/card frame tests: **3 tests / 69 assertions** via `slot.sh`. An earlier combined three-file run did not finish within its 20-minute command limit under shared host load. Four dialog cases and one transport case timed out at 60 seconds before the run was cut short; `server/test/gotham-satellites-frame.test.ts` now shares one Chromium instance across its three cases and passes cleanly.

Port 8964 was started against the isolated `fossantir_r26_ref_gotham_satellites_look_frame` database, migrations through 238 applied cleanly, `/workspace/satellites` returned HTTP 302 to `/login`, and the port, database and `/tmp/ref-ref-gotham-satellites-look-frame` scratch directory were removed. Pairwise `git merge-tree --write-tree` checks against `r26/ref-gotham-satellites-look-detail`, `r26/ref-gotham-satellites-look-states` and `r26/ref-gotham-satellites-flows` all exit 0. Strict <2% 1:1 parity remains uncertified because the audit found no public Sensor Capabilities catalog frame.

## Round 27 revalidation

Renewed exact image queries for Sensor Capabilities with the Zodiac vendor term returned one unrelated sensor-industry article image. A web query for Zodiac satellite globe demos returned only the already reviewed public Three.js plotlines article and unrelated open-source globe projects. `uvx yt-dlp` searches for MetaConstellation Sensor Capabilities returned `r8LtdKFcAvg`, the Edge AI commentary `ih7pZW82DVo` and unrelated videos; the Zodiac deskside query returned nothing. No new video was downloaded. The official 3358 × 1698 request overview was fetched again at a 1080 px rendition: it is the light request form and map, so no like-for-like crop of rail, catalog panel, globe toolbar or timeline exists. Pixelmatch is **N/A → N/A** for every frame surface, and none is reported as under 2%.

An independent read-only audit raised one candidate: the selected card has no visible edge in the light forced-colors palette. It was measured against a synthetic stage fixture only. The detail owner's earlier mounted audit of the real app found the card distinguishable in both palettes (three assertions), so no CSS was changed here.

Revalidation of the existing frame regressions at this head, all through the slot limiter:

| Suite | Result |
| --- | --- |
| `gotham-satellites-frame.test.ts` (ruler focus ring, forced-colors header divider, four-width sidebar, toolbar and card geometry) | 3 tests / 69 assertions |
| `gotham-satellites-transport-frame.test.ts` | 9 tests at 320, 390, 480, 481, 500, 540, 541, 854 and 1920 px |
| `gotham-satellites-dialog-frame.test.ts` | 15 of 17 cases passed in the first run before the outer command limit; the 480 × 180 toolbar and context menu cases and the 320 × 480 layer menu case then passed in separate reruns |

No geometry assertion failed and no timeout or assertion was changed. Port 8964 served `/workspace/satellites` with a 302 to local login against an isolated database that was then dropped. No authenticated capture is claimed. No runtime change was made this round.

Under the operator ruling for surfaces with no public frame, every frame surface in the ledger above is closed evidence-limited, matched to the Blueprint conventions of its neighbours. This is not a claim of 1:1 parity.

### Compact header follow-up

A further independent mounted production-bundle sweep found a new horizontal header defect at **256 CSS px** viewport width. Sensor Capabilities' Close panel button occupied x=189.88..221.88 while the panel ended at x=184, so its entire button was clipped. The automatic minimum width of the title prevented flex shrink; Pass planner and Layers also overflowed. This CSS viewport corresponds to the available width of a 1024 px content area at 400% zoom, but native browser zoom itself was not verified.

Commit `3876969a72` gives the header title `min-width: 0`, one-line ellipsis and hidden overflow, and makes the icon and close button fixed-size flex siblings. The mounted regression uses the production app at 256 × 768, verifies both horizontal button bounds for each of the three actual panels, clicks Close panel and verifies dismissal. It fails red before (**221.875 > 184**) and passes green afterward (**1 test / 6 assertions**). The existing four-width sidebar/card/toolbar geometry, forced-color header divider and ruler-focus suite remains green (**3 tests / 69 assertions**). Pinned Biome and diff check pass. No TSX, worker, planner or simulation-compute change was made.

| Surface | Before public pixelmatch | After public pixelmatch | Local verification |
| --- | --- | --- | --- |
| 256 px panel headers | N/A | N/A | All three Close panel buttons fit and dismiss their panels; no public compact catalog frame exists. |
| 256–319 px timeline transport and ruler | N/A | N/A | Transport buttons no longer extend under `.gx-sat-tl-ruler`; real pointer clicks pass at 256, 280, 319 and 320 px. |
| 256 × 192 live source dialog | N/A | N/A | Color swatch button group wraps inside `.gx-sat-source`; dialog stays within `[0, 256]` horizontally and `[0, 192]` vertically. |
| 256 px pass planner field pairs | N/A | N/A | `.gx-sat-pair` stacks to one column below 320 px; zero pair overflow, input widths >= 40 px and `Latitude` spinbutton accepts `-45.5`. |

The final continued source check also fetched the public two-page *Resilient and Effective Space Capabilities* brochure from the official assets site. Its overview diagrams and descriptive text provide no comparable Sensor Capabilities chrome; no operational labels were copied. Reference scratch was removed after review.

### Ultra-compact transport and live source dialog follow-up

A second mounted Chromium audit below 320 px reproduced two more frame containment faults:

1. **256–319 px timeline transport overlap**: below 320 px, `.gx-sat-tl-row` remained 60 px tall while its wrapped controls reached `scrollHeight = 101` at 256 px (timestamp wrapped to two lines, plus two button rows) and `scrollHeight = 76` at 280 px (`Go Live` wrapped to a third row). The overflowed buttons sat underneath `.gx-sat-tl-ruler` (`y=711..768` at `256 × 768`, `y=423..480` at `280 × 480`), which intercepted real pointer clicks on `Change speed` and `Go Live`. Commit `553d0fc43e` adds a `@media (max-width: 319px)` block giving `.gx-sat-tl-row` an 84 px height with `align-content: center`, keeping `.gx-sat-tl-time` single-line (`font-size: 16px; line-height: 24px; white-space: nowrap`), and sizing `.gx-sat-tl-ruler` to 33 px (`1 + 84 + 33 = 118`). The mounted transport test failed red at 256 px before the fix (timed out trying to pointer-click `Change speed`) and passes green afterward at 256, 280, 319 and 320 px (`1 test / 4 assertions` each via `slot.sh`), keeping 320 px and desktop geometry unchanged.
2. **256 × 192 Add a live source dialog horizontal overflow**: while `Simulation parameters` stayed within `[0, 256]`, `SourceDialog` (`Add a live source`, `.gx-sat-source`) rendered at `x=-4.5..260.5` (`width = 265`) because its eight 30 × 30 color swatch buttons sat in an unwrapped `.bp6-button-group`, clipping 4.5 px on both sides and clipping `Close` (`right = 256.5 > 256`). Commit `d8b80c8415` sets `flex-wrap: wrap` on `.gx-sat-source .bp6-button-group:has(.gx-swatch)` in `web/gotham/satellites.css`, leaving `web/gotham/live.tsx` and Gaia dialogs untouched. The mounted `256 × 192` regression failed red before (`Expected: >= 0, Received: -4.5`) and passes green afterward alongside `480 × 320` and `320 × 480` (`3 tests / 19 assertions` across the three source-dialog cases via `slot.sh`).
3. **256 px pass planner field pairs**: at `256 × 768` (`110 px` form width inside the `136 px` panel), the two-column `.gx-sat-pair` grids overflowed by `3 px` (`scrollWidth = 113 / clientWidth = 110`) and crushed the `Window (hours)` and `Minimum elevation (°)` numeric inputs alongside their 30 px steppers to `16 px` and `20.73 px` wide. Commit `81ac6085ec` adds `grid-template-columns: 1fr` on `.gx-sat-pair` inside the existing `@media (max-width: 319px)` block. The mounted regression in `server/test/gotham-satellites-dialog-frame.test.ts` failed red before (`Expected: <= 0, Received: 3`) and passes green afterward (`1 test / 8 assertions` via `slot.sh`), confirming zero pair overflow, input widths >= 40 px and `Latitude` spinbutton entry at 256 px while leaving 320 px and wider layouts unchanged.

All three repairs are local compact viewport robustness; public same-state pixelmatch rows remain **N/A → N/A** under operator ruling #80162, and pairwise `git merge-tree --write-tree` checks against `r27/ref-gotham-satellites-look-detail`, `r27/ref-gotham-satellites-look-states` and `r27/ref-gotham-satellites-flows` remain conflict-free.

### Final owned frame regression

After the compact header, transport, source-dialog and planner repairs, the complete owned frame matrix passed in one limiter run: **35 tests / 224 assertions** across `gotham-satellites-frame.test.ts`, `gotham-satellites-transport-frame.test.ts` and `gotham-satellites-dialog-frame.test.ts`. It covers widths from 256 to 1920 px, heights from 180 to 1080 px, ordinary and forced-color boundaries, every panel, the collapsed frame, transport interactions, Simulation parameters, Add layer, Add a live source and globe context menus. This is local behavior and containment evidence; product comparisons stay N/A because no matching public catalog frame exists.

### Narrowest 200–240 px timeline follow-up

An independent mounted sweep at `200`, `224` and `240 CSS px` reproduced a further timeline containment defect: at `200 × 480`, the single-line `16 px` timestamp extended from `x=37.7` to `x=210.3` (`10.3 px` beyond the `200 px` viewport), and the remaining even ticks overlapped horizontally inside the `152 px` ruler (`ticksContained = false`). Commit `79833fae4f` adds `@media (max-width: 240px)` setting `.gx-sat-tl-time` to `14 px` and showing every fourth tick (`:not(:nth-of-type(4n)) { display: none }`), leaving `256 px` and wider widths unchanged. The mounted transport test failed red at `200 px` before (`contained = false`, then `ticksContained = false` before tick thinning) and passes green afterward at `200`, `224`, `240` and `256 px` (`4 × 1 test / 4 assertions` via `slot.sh`).

An independent static review also noted that at `480 × 180` (`30 px` stage height), `.gx-sat-card`'s `max-height: calc(100% - 24px)` leaves `6 px`, smaller than its `42 px` header; as already documented for `320 × 180` form controls, a `30 px` stage is shorter than a full card header and no speculative geometry hack was added over the timeline or shell bar.

Public same-state pixelmatch rows remain **N/A → N/A** under operator ruling #80162.

### Compact ruler collection-window bars

An independent pixel scan found that after the 33 px compact ruler, `.gx-sat-tl-pass` (`top: 10px`, `height: 10px`, y 457..467 at `480` px height) overlapped `.gx-sat-tl-tick` labels (y 464..476) by **3 px** at 200, 224, 240 and 256 px. `elementFromPoint` returned the tick in the intersection, so the bar's hit target was partly obstructed; screenshot scans confirmed the bars still painted. The 57 px ruler at 320 px and wider has a 21 px gap. Commit `a40bb33499` moves collection-window bars to `top: 4px` only inside `@media (max-width: 319px)`. The mounted CSS regression uses actual compact ruler rules at 200, 224, 240, 256, 319 and 320 px and failed red before (`barBottom 467 > tickTop 464`) and passes after (`4 tests / 87 assertions` in `gotham-satellites-frame.test.ts`). Independent tick audit also confirmed no 6h or 24h window has zero visible ticks at 200–256 px. Public pixelmatch remains **N/A → N/A**.

### Final round 27 verification

After the 200 px timestamp/tick and compact collection-window bar repairs, the complete owned matrix passed in one limiter run: **39 tests / 254 assertions** across the three frame files. Current pairwise merge-tree checks against detail, states and flows are clean; a prior detached four-owner composition passed the compact frame batch. The worktree has no retained reference media, server or isolated database. With every public-reference row still N/A under the operator's unpictured-surface rule and all locally enumerable frame surfaces tested, the frame scope is complete evidence-limited without a strict 1:1 claim.

## Round 28 source and frame recheck

The [official MetaConstellation offering](https://www.palantir.com/offerings/metaconstellation/) was fetched again. It presents the imagery-request workflow, not the dark Sensor Capabilities catalog or an open simulation. Exact public image searches for `"Sensor Capabilities" "Simulation Parameters" satellite globe`, `"Sensor Capabilities" "Total Satellites"`, `"MetaConstellation" "Sensor Capabilities" screenshot`, and the combined Object Type/Sensor Type/Simulation Parameters labels returned no matching images. Bounded video listings for the exact catalog and developer-deskside terms produced no matching catalog footage. The existing [Deploying AI into Orbit](https://www.youtube.com/watch?v=r8LtdKFcAvg&t=70s) at 1:10–1:26 remains a New Request and Next Collection Windows screen, not a comparable catalog frame. No additional video or screenshot was retained.

| Frame surface | Before pixelmatch | After pixelmatch | Disposition |
| --- | --- | --- | --- |
| App bar, navigation rail, Sensor Capabilities panel and globe toolbar | N/A | N/A | No public same-state catalog image; shared shell bar is outside this app's frame. |
| Collapsed rail, Layers and Pass planner | N/A | N/A | Request-map overview is not an orbit-planning panel. |
| Simulation parameters, Add layer menu, live-source dialog and selected card | N/A | N/A | No corresponding public open-state frame. |
| Simulation transport, ruler and collection-window bars | N/A | N/A | Request-form collection windows do not depict a simulation timeline. |

No like-for-like public pixels can be aligned or scored, so no <2% claim is made. No runtime frame change was justified by the new sources. The prior mounted 39-test/254-assertion frame matrix remains historical evidence, not a round 28 pass: a round 28 three-file slot-limited rerun exceeded its 380-second command limit under host load above 270 before a test result could be collected. A smaller frame-file retry entered the suite but its first browser case timed out and the shared browser closed; the other three cases failed with `Target page, context or browser has been closed` before their assertions (0 pass / 4 fail, 147 seconds). No geometry assertion failed and no timeout or assertion was altered. An isolated compact-ruler-only retry also produced no assertion output before its 310-second outer limit (the `bun test` banner printed, but no case result). A later frame-only limiter attempt remained without a test result for 600 seconds and hit its outer timeout under host load above 280. A final focused compact-ruler retry did complete its test under the limiter: **1 passed / 18 assertions** across 200, 224, 240, 256, 319 and 320 px, with each collection-window bar wholly above its tick label and inside the ruler. The enclosing command still returned timeout status after printing the pass summary, so that invocation verifies only the compact static fixture. Three more frame-only cases subsequently passed individually through the limiter without changing the assertions: forced-color panel-header separator **1/9**, normal/forced-color inset ruler focus ring **1/18**, and sidebar/globe toolbar/selected-card containment at four widths **1/42**. Together with the compact ruler, all four tests in the static frame file passed in separate runs (**87 assertions**); this is not a single all-green run and does not verify the larger production-mounted dialog and transport matrix. One production-built transport attempt at 256 px reached `page.goto` but failed `Target page, context or browser has been closed` before any geometry assertion (0 pass, 1 fail, 14 filtered, 230 seconds; enclosing command timed out after output). It does not contradict the prior static geometry passes or certify transport interaction. A mounted Simulation parameters case at 320 × 480 also timed out at its unchanged 60-second test limit before a geometry result (0 pass, 19 filtered; suite 272 seconds under host load above 220). The page's real bundle and SwiftShader setup are more expensive than the static CSS fixtures; no assertion or timeout was changed to mask the stall. A four-case static batch later passed compact ruler, focus ring and forced-colors header before Chromium closed during the selected card evaluate (3 pass, 1 closed-target failure, 49 assertions reached, 363 seconds). The selected-card case had already passed in isolation with 42 assertions, so this batch only adds evidence of the shared-host browser lifetime limit, not a layout failure. The outstanding gap is the same one identified in the initial audit: a public full-window Sensor Capabilities catalog reference with an open panel and timeline. The dimensions and state appearance cannot be certified 1:1 without it.
