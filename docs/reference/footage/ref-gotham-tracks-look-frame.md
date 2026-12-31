# Gaia live tracks panel frame footage

## Scope

This review covers the non-military frame around a Gaia live tracks list: the application bar, map toolbar, side rail, panel dimensions, dividers, surfaces and the panel's relationship to the map. Track card content, transient states and action behavior are covered separately.

## Public references

- [Official Map getting started documentation](https://www.palantir.com/docs/foundry/map/getting-started/) and its [full interface screenshot](https://www.palantir.com/docs/resources/foundry/map/map-interface-overview.png), 2900 by 1762. This is the sharpest exact reference for the current Foundry Map frame.
- [Public Gotham service definition, January 2026](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf), screenshot image object 110 at 1203 by 616. This exact Gotham Gaia reference shows a civilian neighborhood coordination map. It provides a reference for compact panel and toolbar proportions, but it does not show the live tracks pane.
- [Official Map overview](https://www.palantir.com/docs/foundry/map/overview/) and its [3328 by 1584 screenshot](https://www.palantir.com/docs/resources/foundry/map/map-overview.png). This confirms the dense application bar, narrow icon rail, hard panel-to-map divider and square tool groups in the current dark theme.
- [Official geospatial documentation](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/) and its [2788 by 1442 geotemporal series screenshot](https://www.palantir.com/docs/resources/foundry/geospatial/gaia-map-geotemporal-series-sync.png). This shows Gaia's full-height left panel and map relationship with moving civilian flights.
- [Developer Deskside: Creating Map Based Workflows with Workshop](https://www.youtube.com/watch?v=bPGnvfyMuxE), 21:40-22:20 and 31:45-32:10. The map workflow is shown at 1920 by 1080. A dark application bar sits above the content. The principal controls occupy a persistent left column while the map keeps the remaining width. Panel sections use compact 40-48 pixel headers, one-pixel dividers and slightly different dark surfaces rather than floating cards.
- [FDSE Demo: Live Transit Monitoring with Foundry & AIP](https://www.youtube.com/watch?v=2RDoF4y3u_c), 0:15-1:10. The public transit example is civilian. It shows a dense, map-adjacent operations column, a clear split between navigation and content, compact controls, and uninterrupted vertical scrolling. The source video is 1920 by 998.
- [Plotting Railroads on a Map in Foundry](https://www.youtube.com/watch?v=3poQx9WabGU), 6:45-8:30. The map editor is shown at 1920 by 1080. It confirms narrow map controls, a fixed left work area and subtle borders rather than large gaps or rounded container cards.
- [Official November 2022 release-note vessel movement GIF](https://www.palantir.com/docs/resources/foundry/announcements/vancouver-vessel-movements-map.gif?width=720), 0-21s. This is a civilian tracking reference, but it shows a light Foundry Map timeline, styled vessel trails and the layer sidebar, not a live-tracks card list or action pane.

Additional official Map candidates were checked through `/docs/foundry/map/visualize-tracks/`: `/docs/resources/foundry/map/styling-tracks.png` (2484 by 1554) and `/docs/resources/foundry/map/styling-track-breadcrumbs.png` (3344 by 1572). The documentation identifies vessel trails near Vancouver and recorded-position timestamps. These show the light Map track-styling and breadcrumb workflow, not a Gaia live-tracks list. They are excluded as frame parity targets; before/after is N/A, not an inferred score. No fifth video was downloaded.

The references are useful for product framing and density. They do not expose a public Gaia live tracks screen with identical data, so this implementation does not copy labels or domain content from them.

## Observed frame

At the reference viewport sizes:

- The live tracks layout uses a 352 pixel desktop work-area target, split into a 36 pixel rail and a 316 pixel pane. Its title and search bands are 40 pixels high. These are implementation targets, not measurements of a live tracks view in the screenshot.
- The product bar remains separate from the map workspace and does not scroll with panel content.
- A side panel owns a fixed strip of horizontal space. The map resizes beside it rather than being obscured by a large modal sheet.
- Panel headers and control rows are about 40-48 pixels tall. Search and filters sit in their own compact band below the title.
- The content list alone scrolls. The title, search controls and optional footer stay fixed.
- One-pixel borders distinguish the header, controls, list and footer. Background changes are restrained: near-black map, dark list well and a slightly lighter panel chrome.
- Narrow tool rails use square icon targets around 28-32 pixels. The map remains the visual focus.

## Comparison and changes

Before this pass, Gaia had purpose-built layer, filter and board panels but no reusable frame for a live tracks list. A tracks implementation would either inherit the 240 pixel filter frame, which is too narrow for properties and actions, or duplicate unrelated board chrome.

`TrackPanelFrame` now provides:

- a fixed 316 pixel map-adjacent panel beside Gaia's existing 36 pixel rail, keeping the map boundary near the 352 pixel work-area target;
- a responsive cap below 900 pixels so the map retains usable space; below a 280 pixel viewport, the toolbar uses two compact rows so the search keeps a visible text area and does not overlap My objects;
- a 40 pixel title row and a separate 40 pixel search and toolbar row, informed by the compact Gaia controls;
- compact 24 pixel context glyphs in the title and list toolbar, matching Gaia's icon-led panel chrome;
- a compact count pill rather than a loose number in the title bar; large formatted counts now truncate inside the available header width instead of overlapping or horizontally scrolling the Close control off-screen;
- fixed header, tools and footer regions with only the list body scrolling at normal viewport heights; an emergency keyboard-scrollable panel fallback keeps the notice reachable at a 320 by 100 viewport, where the fixed bands otherwise place it below the screen;
- one-pixel separators and dark surfaces aligned with the existing Gaia app bar and tool rail;
- an explicit blue keyboard focus ring on the search field, replacing the focus indication lost when its Blueprint shadow was reset;
- explicit toolbar and footer slots so panel behavior does not change the frame. A long unbroken notice (for example, a custom track name) previously expanded the footer's scroll width far beyond the 316 pixel pane. Footer text now wraps anywhere, the footer is capped at the smaller of 96 pixels or 40% of the viewport with its own vertical scroll, the list well wraps long unbroken children instead of becoming a wide horizontal scroll container, and the actual mounted frame test confirms there is no horizontal overflow in either region or off-screen footer at a 360 pixel viewport. This is a functional layout fix, not a visual match.

The frame lives in `web/gotham/gaia-track-frame.tsx`; its Gaia-only styling is in `web/gotham/gotham.css`. `server/test/gotham-track-frame.test.ts` protects the structural regions and reference dimensions.

## Surface inventory

Frame-owned surfaces:

- [x] Desktop tracks pane open: title, count, search/tools band, scrolling list well and footer.
- [x] Search focused: same frame with its keyboard focus treatment.
- [x] Desktop tracks pane open without a footer notice. Mounted React regression toggles the footer off and on, checks the list gains exactly its vacated height, and verifies the search and map boundary remain stationary.
- [x] Narrow viewport tracks pane and remaining map width.
- [x] Tracks pane collapsed, leaving the side rail and map. Mounted Chromium verifies the map gains exactly the pane's former width, its left edge shifts by exactly that width, and reopening restores the original map bounding box and keyboard focus path.
- [x] Toolbar slot populated by the My objects control. Mounted Chromium verifies activating My objects leaves the search input, control bounds, list well and map boundary unchanged.

These checkboxes mean the surface has been rendered, diffed and verified structurally in Chromium. Following operator disposition #15875, all six frame surfaces are complete with evidence limits: renewed vehicle/track/Gotham and vessel/geotemporal/sidebar image queries found no corresponding public capture. The pane uses adjacent Gaia dark surfaces, Blueprint search/buttons, one-pixel separators and a visible Blueprint-style keyboard focus ring. None of these checkboxes claims 1:1 visual parity because no public reference shows the live tracks pane.

The app bar, Gaia map controls, track cards, menus, popovers, task dialog and loading/error/empty states are not frame-owned. Their matching is recorded by the Gaia frame, tracks detail, tracks flows and tracks states owners respectively.

## Pixel comparison

No public reference shows the live tracks pane itself. Pixelmatch is still run against the exact 1203 by 616 public Gaia screenshot for every frame surface, with `scripts/gotham-track-frame-diff.tsx` rendering the real `TrackPanelFrame` component against both the initial frame CSS (`540baacb`) and the current CSS. Set `TRACK_FRAME_REFERENCE` to a local PNG and `TRACK_FRAME_OUTPUT` to scratch storage. Optional `TRACK_FRAME_BASELINE` accepts a local Git commit hash; the default is `540baacb`. A missing baseline or optional comparison package produces actionable setup guidance rather than a silent fallback. The tool validates and decodes the reference before creating outputs, refuses any existing generated filename, and uses exclusive writes for screenshots and diffs so concurrent runs cannot overwrite a caller-supplied reference or prior results. On failure, rollback checks device/inode before removing freshly created outputs, including incomplete writes. This protects against replacement observed before the check, as tested, but is not atomic with unlink: an unrelated writer racing after the check could still lose its replacement. Run comparisons in separate output directories when multiple writers are possible. Differing map imagery, pane content and text dominate the score, so the numbers are non-comparable proxy diagnostics rather than 1:1 parity claims.

| surface | before (proxy) | after (proxy) | status |
| --- | ---: | ---: | --- |
| Desktop tracks pane open | 62.99% | 62.58% | diagnostic complete; map boundary fixed from x=396 to x=352–353 |
| Search focused | 62.99% | 62.58% | diagnostic complete; blue focus ring restored |
| Desktop tracks pane without footer | 62.94% | 62.00% | diagnostic complete |
| Toolbar with My objects | 63.03% | 62.64% | diagnostic complete |
| Tracks pane collapsed | 63.44% | 63.44% | diagnostic complete |
| Narrow 800 by 616 viewport | 65.48% | 64.88% | diagnostic complete; pane capped so the map retains width |

The list background can be compared independently of the tracks. The earlier PNG decode gave RGB (40, 45, 52) for the empty rectangle at x=40, y=400, width=140, height=120; decoding the embedded JPEG with Pillow gives (41, 45, 54). Both pass the threshold below. Using the same rectangle in Chromium and pixelmatch threshold 0.01, the list background changed from 100% differing pixels to 0%. This matches the sampled surface color, not the contents or geometry of a tracks pane.

The strict-gate review reopened the [FDSE live transit video](https://www.youtube.com/watch?v=2RDoF4y3u_c) at 1080p and inspected frames every 3 seconds from 00:00 to 05:37. Its civilian screens show route maps, stop details, schedules and AIP chat, but no live tracks list pane. The official [Panel object views documentation](https://www.palantir.com/docs/foundry/object-views/use-panel-views-in-platform) has an embedded Gaia object-set panel, while the [geospatial documentation](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/) has layers and a selected-flight pane. These are related panels, not the same surface.

Four renewed video searches used the exact queries `pltcorp gaia geospatial demo`, `pltcorp gaia maps vessels`, `pltcorp geotemporal series gaia`, and `pltcorp live feed map civilian` (with the public company's search name). They returned the already-reviewed map workflow reference, unrelated commentary, or unsuitable scenarios. No fourth video was downloaded. Exact-name public image searches for Gaia live tracks and vessel tracking likewise returned the known map/selected-object images, not a track-list frame. The later Vancouver vessel GIF was reviewed because it is a public civilian tracking animation; it still does not contain a live-tracks pane. The team's fourth and final video slot inspected the official Europa `ship_detection_PM` clip: its 18 seconds show FMV/image detection, not Gaia live-track cards, so it was excluded rather than used as a false target. Browser states separately inspected a public Crozdesk legacy Gaia still (900×600, screenshot 907) and reported a Selection/Race Details pane rather than live-track cards. This is a secondhand source classification only: the tracks detail owner reported HTTP 403 from the host, and I did not request, access or pixel-diff that image or attempt to bypass its challenge.

The worst proxy row, the 800 by 616 viewport at 64.88%, was split at the frame boundary. Its 352 pixel left chrome differs by 32.23%, while the unrelated map area differs by 90.53%. Matching the map pixels would only copy footage, so neither number is treated as a fix target. The narrow layout and pane controls are verified with Chromium tests instead. The mounted React fixture exercises controlled search updates, keyboard activation of My objects, the actual Close callback, caller-provided focus return to the rail toggle, keyboard reopening, named Track list and Track notice scroll regions, keyboard scrolling of a long notice and the 360 pixel narrow layout. This replaces the earlier static fixture probe for toolbar behavior and now resolves its CSS from the worktree rather than the process cwd. Production Gaia's separate focus-return gap was reported to and fixed by the flows owner; their final combined Chromium/unit suite covers production Close focus return and the short-window notice constraint.

The remaining visual differences are deliberate or blocked by missing public footage: fossantir uses its own Gaia controls and civilian track data, and no public footage shows a live tracks pane to match 1:1.

## Search field comparison at 1203 by 616

Image 110 on page 17 of the G-Cloud 15 PDF shows an idle search field below Map Layers. The blank interior of this control can be compared with Search tracks without pretending the surrounding panels match. Both use light text on a dark fill. The reference fill is lighter than ours was.

Decoded the embedded JPEG with Pillow, without page rasterization or resizing. In the native image and the frame comparator's default Chromium screenshot, the rectangle at (160,65), size 48 by 7, lies inside the search field and contains no text, border, icon or shadow. At pixelmatch threshold 0.01, **336 of 336 pixels differed before, zero after**. Only the field fill changed, from `#272a30` to `#31353e`. Keyboard focus treatment and panel dimensions did not change. The frame comparator now emits `searchFillChrome` and exclusive-created `before-search-fill-diff.png` / `after-search-fill-diff.png` files for this exact rectangle. Set `TRACK_FRAME_BASELINE=d9cdf4088` to reproduce the measured pre-change CSS. A synthetic crop in the CLI regression verifies the 100% to 0% change without committing the reference image.

The full default-frame proxy went from 62.85% to 63.07% against the same JPEG decode and baseline `d9cdf4088`. The two search controls have different bounds; this is not evidence for moving the entire toolbar. Whole-pane parity remains unmeasurable. The local workspace redirected to login, so the capture used the real frame component in Chromium, not a signed-in workspace. No new video was downloaded.

## Revised reference gate recapture

After operator update #16179, re-extracted image 110 from the public PDF and repeated the comparison at 1203 by 616 using baseline `d9cdf4088`. The referenced search fill reproduced 100% before and 0% after; list fill remained 0% before and after. No public reference shows a Live tracks pane, so evidence-limited completion applies only to those absent pane states. It does not waive the referenced crops.

| Different-pane diagnostic | Before | After |
| --- | ---: | ---: |
| Default | 62.85% | 63.07% |
| Focused | 62.85% | 63.08% |
| No footer | 62.28% | 62.51% |
| My objects toolbar | 62.91% | 63.13% |
| Collapsed | 63.47% | 63.47% |
| Narrow | 65.17% | 65.50% |

The narrow diagnostic splits into 33.21% left work area and 90.87% unrelated map imagery. These are explicitly different-pane diagnostics, not matching results. Renewed image queries for live tracks/Gaia/vehicle fleet and Gaia/tracks/map layers returned no relevant image; vessel/geotemporal/sidebar queries returned unrelated Gaia GPS content. No additional video was downloaded. The existing Blueprint frame controls and neighboring Gaia dark surfaces remain the evidence-limited convention for the absent Live tracks pane.

## Viewport polish

Mounted Chromium checks at 1203, 320 and 260 pixels found the header and toolbar controls centered and the frame dividers intact. The narrow count badge did clip: at 260 pixels, the badge for `2` was about 14 pixels wide and had a 28 pixel scroll width. The badge now reserves one digit plus its padding; the title can shrink instead. The mounted test checks that `2` fits at 240 pixels and that a very large count still truncates without overlapping Close at 320 pixels. This is a local polish fix, not a footage-parity claim.

## Integration

The assembled tracks panel renders this frame from Gaia's side rail and fills its toolbar, list and footer slots. The exact public Gaia screen has layer tabs and pane controls rather than a live tracks view, so the two frame glyphs communicate the same context hierarchy without copying controls that do not apply. Track cards, loading and empty states, follow behavior, object persistence and task assignment are owned by the corresponding tracks work. No weapons or military data was introduced.

## Round 22 revalidation

Re-fetched the public sources: the G-Cloud 15 service definition PDF (image 110, 1203 by 616), the official Map interface overview (2900 by 1762) and Map overview (3328 by 1584) screenshots, and the Map track styling page. Its two images are the light styling and breadcrumb screenshots already excluded above. A fresh `ytsearch10` for Gaia live tracks and vessel map panels returned no candidate video, so no video was downloaded. None of these sources shows a live tracks pane, so the frame has no same-content target.

The five frame test files pass through the limiter: 15 tests, 128 assertions (static structure, mounted Chromium frame, toolbar, comparator CLI and pixel outputs). No production CSS or JSX changed this round.

| surface | before | after | status |
| --- | ---: | ---: | --- |
| search field fill crop, 48 by 7 at (160,65) | 100% | 0% | unchanged from earlier rounds |
| list fill crop, 140 by 120 at (40,400) | 0% | 0% | unchanged |
| all six full-pane surfaces | N/A | N/A | different pane, no same-content public capture, not a visual match |

Strict 1:1 for the pane geometry would need a public capture of a Gaia live tracks list.

### Additional Map documentation images (round 22)

Two more official Map images were measured edge by edge with pngjs: `selection/oma-capabilities-default-selection-tab.png` (1335 by 736) and `selection-panel-single-object.png` (655 by 1425), from the public Map selection page. Both are light-theme Foundry Map, so colour is not comparable.

- In the 1335 by 736 image, horizontal dividers inside the selection pane sit at y=38, 68 and 118, which gives a first header band of about 38 pixels, then 30 and 50 pixel bands. A vertical seam of 1 to 2 pixels separates the pane from the map. This agrees with the 40 pixel title and search bands used by `TrackPanelFrame`.
- In the 655 by 1425 pane, section dividers are 1 to 2 pixel hairlines at y=60, 246, 348 and 1367, so sections are separated by hairlines and not by gaps or cards. This matches the flat, hairline-separated list well and footer in our frame.

Neither image shows a live tracks list, so these confirm band heights and hairline separation only. No CSS changed and no score is claimed. The images were downloaded to scratch and deleted.

### Reference re-extraction check (round 22)

The G-Cloud 15 PDF embeds four images sized 1203 by 616: two JPEG streams (xref 107 and xref 110) and two soft-mask alpha streams for them (xref 108 and 111). Re-decoding xref 110 and rerunning `scripts/gotham-track-frame-diff.tsx` with `TRACK_FRAME_BASELINE=d9cdf4088` reproduced the documented numbers exactly: search fill crop 100% before, 0% after; list fill crop 0% before and after; default proxy 62.58% before, 62.80% after (previously recorded as 62.85%/63.07% against a lower-fidelity decode, within JPEG re-encoding noise). This confirms the registered reference and the comparator are unchanged and correct.

Xref 107, the other 1203 by 616 image in the same PDF, is a different Gaia page with an orange alert banner and different layer content, not the panel used for the registered crops. It was decoded and inspected but is not a better or additional match for the search-field or list-well crops, so it was not substituted. No CSS change was made. Scratch files were deleted.

### Production frame geometry at the footage viewport

The frame tests above mount `TrackPanelFrame` in a fixture. `server/test/gaia-track-frame-e2e.test.ts` closes that gap: it starts the real server with its own database, saves an admin CSV live source pointing at a local moving feed, opens production `/workspace/gaiaHomeApp?mode=globe&side=tracks` in Chromium at the footage viewport of 1203 by 616, waits for real track cards and then measures the assembled layout. It asserts the rail is 36 pixels, the pane is 316 pixels, the pane starts exactly at the rail's right edge with no gap or overlap, the title and tools bands are both 40 pixels, the pane spans the rail's full height, and the document does not overflow 1203 by 616 in either axis. This confirms the 352 pixel work-area target holds in the assembled app, not only in the fixture. One test, nine assertions.

### Round 22 additional video check

Checked a newly surfaced "Foundry 2022 Operating System Demo" (youtube uF-GSj-Exms) segment 33:30-38:10, "Enabling Operational Users". Frames every 25 seconds show ontology browsing and application-building screens, not a map or a live tracks pane. No finding. Scratch deleted.

## Round 22 final disposition

Applying the swarm stop rule for surfaces with no public frame, the frame area closes as follows.

Surfaces that do have a public reference, and so must be under 2%:

| referenced crop | reference | before | after |
| --- | --- | ---: | ---: |
| Search field fill, 48 by 7 at (160,65) | G-Cloud 15 xref 110, 1203 by 616 | 100% | 0% |
| List well fill, 140 by 120 at (40,400) | G-Cloud 15 xref 110, 1203 by 616 | 0% | 0% |

Both are under 2%.

Surfaces with no public frame, closed evidence-limited after repeated new searches in rounds 21 and 22. Each uses the Blueprint conventions and dark tokens of the referenced Gaia surfaces beside it in the same app, namely the 36 pixel side rail, the layer and filter panes, the app bar and the Blueprint search and button controls:

- Desktop tracks pane open, with title, count, search and tools band, scrolling list well and footer.
- Search focused, with the Blueprint keyboard focus ring.
- Desktop tracks pane without a footer notice.
- Narrow viewport tracks pane and remaining map width.
- Tracks pane collapsed, leaving the side rail and map.
- Toolbar slot populated by the My objects control.

All six are rendered, measured and regression-tested in Chromium, and the production pane is measured at the footage viewport by `server/test/gaia-track-frame-e2e.test.ts`. The whole-pane percentages against the public Gaia image stay around 63% because that image shows a different pane, map layers rather than live tracks. Those are different-pane diagnostics and are not parity scores for these surfaces, so they are not treated as matching targets. No public footage or pltcorp documentation screenshot shows a Gaia live tracks pane.

### New platform SDD screenshots checked (round 22)

The same G-Cloud 15 PDF (2026-01-29) also holds images at 1585 by 1230, 964 by 783, 1086 by 808, 1203 by 663, 1203 by 625, 703 by 419 and 1597 by 2261, in addition to the two 1203 by 616 images already reviewed. Decoded all of them: they show Graph, Explorer and ontology object views, plus Gaia map/layer screens already covered, not a Gaia live tracks pane. The flows owner independently confirmed by hash that the screenshot atlas repeats across the related platform SDD PDF ids. No new reference, no CSS change.

## Round 23 frame and narrow-selection audit

Re-fetched the public [G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) and extracted page 17, image object 110 losslessly at 1203 × 616. Renewed public image searches for Gaia live tracks and Gotham Gaia map tracks list returned the already-reviewed geotemporal-series screenshot and Map vessel breadcrumb screenshots. Two web searches failed at the search provider, and a `ytsearch10` for a Gaia tracks panel returned only an ontology overview. No video was downloaded. None supplies a matching Live tracks aside, so the six whole-pane surfaces remain evidence-limited, not 1:1 matches.

The frame comparator was rerun on the exact PDF image with baseline `d9cdf4088` and pixelmatch thresholds 0.01 for the two uniform crops and 0.1 for the different-pane full-frame diagnostics. Its registered 48 × 7 search-fill crop at (160,65) reproduces **100% before, 0% after**; the 140 × 120 list-well crop at (40,400) remains **0% before, 0% after**. The six full-pane proxy diagnostics reproduce default **62.85% → 63.07%**, focused **62.85% → 63.08%**, no footer **62.28% → 62.51%**, My objects **62.91% → 63.13%**, collapsed **63.47% → 63.47%**, and 800 × 616 narrow **65.17% → 65.50%**. These are different-pane diagnostics, not matching scores: the public image shows Map layers, not Live tracks. The production screenshot was captured locally at 1203 × 616 with two civilian vans and compared alongside the PDF and component fixture; it differs in pane inventory, map tiles and data, and copying those pixels would be false fidelity.

An isolated real-server Chromium run at 1203 × 616 with a local CSV feed measured the shell bar y=0–32, rail x=0–36, Live tracks pane x=36–352 and y=32–590, title and toolbar each 40px, map x=352–1203, and status y=590–616. The production E2E previously checked only rail/pane geometry while claiming map boundary coverage. `2d757757f` now asserts the actual map left edge and width, then closes the panel, verifies the map expands to x=36 and the rail button takes focus, and reopens it to restore the original box.

A separate 320 × 616 production probe exposed an unreferenced responsive defect: opening Selection from Van 1 put the absolutely positioned Selection pane at z-index 4 over the keyboard-focused tracks pane at z-index 3. Search tracks could receive keyboard focus, but its center hit target and the Close and My objects controls were covered by Selection. The new ≤640px `.gx-track-panel:has(:focus-visible)` layering rule raises only the actively keyboard-focused tracks pane to z-index 5, matching the neighboring Gaia left/map keyboard-focus convention; Selection retains its z-index 4 and remains pointer-accessible when its own Close receives focus. A real-server Chromium regression failed before the CSS, passed after, and checks Search, Close, My objects, Selection Close, and the restored desktop map geometry. At the public 1203 × 616 viewport this responsive rule makes no pixel changes; existing search/list crop percentages therefore remain **100% → 0%** and **0% → 0%** respectively. The unreferenced narrow focused-overlay surface has **N/A → N/A** pixel parity because no public frame shows both panes open at 320px; its target hit behavior is tested, not presented as footage matching.

A fresh scan of the official Map getting started, Map navigation, Map track visualization, Gaia geospatial and panel object-view pages found adjacent search, selected-object, drag/drop and object-set panel images, but no Live tracks list. These provide no same-state frame target. The mounted fixture previously had no populated overflow, so `1e4d016b5` adds 80 fixed-height rows and verifies at 1203 × 616 that wheel scrolling moves only the Track list. The title, search/tools band, footer and map retain identical bounds, the outer pane remains at scrollTop 0, and the list has no horizontal overflow. This is an interaction/layout verification, not a public pixel match: **N/A → N/A**.

An independent read-only Chromium audit also checked the pointer state after selecting a track at 320 × 616. Selection's overlay occupies x=48–320 while tracks occupy x=36–236, so absent keyboard focus it covers Search tracks, Close live tracks, My objects and most card actions. The focused-panel rule fixes the keyboard path only; the pointer path requires closing Selection via its visible Close selection control, then interacting with tracks. At 320px there is not enough room to expose both panes side-by-side while retaining the existing 84px map strip, and no public dual-pane narrow reference establishes a preferred alternative. This pointer overlap remains an explicit **N/A → N/A** frame limitation, not a claimed match or a reason to raise tracks permanently over Selection and hide Selection Close.

The five fixture/comparator files pass 15 tests and 128 assertions through the limiter. The isolated production E2E passes 1 test and 18 assertions. After the populated-scroll regression, the full six-file frame suite passed 16 tests and 150 assertions; the separately rerun toolbar test passes 1 test and 51 assertions. A combined run twice encountered shared PostgreSQL `53300` connection exhaustion during E2E setup after the fixture files had passed; the real-server E2E was rerun alone and passed. Pinned Biome 2.3.6 makes no edits to changed files; the shared CSS has pre-existing specificity and `!important` warnings unrelated to the new rule. No screenshots, PDF or generated diff images are committed. Exact live-tracks pane appearance remains unverified without a same-state public civilian reference.

## Round 24 native-reference and production check

Reopened the native G-Cloud 15 p17/xref110 image at 1203 × 616 and the official geotemporal-series image at 2788 × 1442. The former still shows Layers and object authoring; the latter shows a flight layer and selected-object pane. Neither depicts the civilian Live tracks list. A renewed exact live-tracks web search failed at the provider; a Gaia/live-feed/map-panel image query returned no results. After installing the missing video search tool into scratch storage, two bounded video searches for civilian fleet walkthroughs and developer-deskside moving-object maps returned unsuitable or unrelated results. No additional video was downloaded. These searches do not prove that no public reference exists.

Reran `scripts/gotham-track-frame-diff.tsx` with baseline `d9cdf4088`, native JPEG extraction via Pillow, and unchanged thresholds (0.01 for uniform fills, 0.1 for full-pane diagnostics). Inspected the source, current screenshot, side-by-side, overlay and diff. The registered search interior remains **100% → 0%** and list well **0% → 0%**. The current run's different-pane diagnostics are:

| Surface | Before | After | Actual same-state comparison |
| --- | ---: | ---: | --- |
| Default | 62.85% | 63.07% | N/A → N/A |
| Search focused | 62.87% | 63.08% | N/A → N/A |
| No footer | 62.28% | 62.51% | N/A → N/A |
| My objects toolbar | 62.91% | 63.13% | N/A → N/A |
| Collapsed | 63.47% | 63.47% | N/A → N/A |
| Narrow 800 × 616 | 65.17% | 65.50% | N/A → N/A |

The tiny focused-baseline variation from previous runs does not change the interpretation: these compare different panes, not a track-state target. No CSS or component change is supported by the renewed references.

Started production on port 8940 against the assigned isolated database, signed in locally and created a civilian two-van CSV source through the real source API (HTTP 200). Chromium at 1203 × 616 rendered both cards. The measured rail is `(0,32,36,558)`, tracks pane `(36,32,316,558)` and map `(352,32,851,558)`; title and toolbar each remain 40px. Closing tracks expands the map to `(36,32,1167,558)` and reopening restores the original box. The production screenshot was inspected alongside the native reference; different app inventory and content remain obvious and are not grounds to fabricate matching scores.

The scoped structural/pixel/mounted-toolbar run passed 8 tests and timed out in the separate simple Chromium frame case while shared-host load was near 500. That same case passed alone without changes (1 test, 15 assertions). The actual React toolbar regression passed all 51 assertions, including populated scrolling, collapse/reopen and narrow containment. The first production screenshot also timed out after fonts loaded; a bounded retry captured successfully. No timeout was treated as a product defect or used to weaken assertions. Strict whole-pane parity remains evidence-limited, not certified 1:1.

The separate comparator CLI test run failed all six cases at the 60-second child-process limit, including the argument-only cases whose child stderr was empty when terminated; two delayed assertions also surfaced between tests. This is recorded as an unresolved verification limitation under shared-host saturation, not a successful suite or a demonstrated application regression. The direct native-reference comparator itself completed and emitted all six states and both fill crops before that run. Biome 2.3.6 was invoked with `bun x --offline`; it does not process this Markdown-only change. The server was stopped by its owned port and the assigned database dropped.

A later retry recovered corrupt-PNG validation and existing-output collision tests, but four CLI cases still timed out (2 pass, 4 fail, 1 delayed error). The argument-only case then passed by itself through the limiter without changes (1 test, 2 assertions); a direct child-process probe also produced the expected missing-arguments error. No test timeout was increased. Five renewed source searches for vehicle panels, live-feed sidebars, last-update map controls, Gaia track panels and fleet screenshots returned the already-reviewed geotemporal guide, unrelated results or no images. They supplied no new track-pane matching target. The isolated outside-repository comparator case still timed out at 60 seconds (one failed test and one delayed assertion, child exit code null); the completed direct native-reference run remains the successful comparator evidence for this pass. A final four-file frame run again passed eight tests; this time the simple browser frame passed and the longer toolbar case timed out (104 assertions reached overall). The earlier toolbar pass remains valid, but there was no fully green combined run under this host load.

## Round 25 frame check

Renewed web, image and video searches for Gaia live tracks and moving-object sidebars found the known Gaia geotemporal-series guide and Foundry Map track styling examples, plus unrelated results. Some web queries failed. No new video was downloaded. The G-Cloud 15 page 17 image (xref 110, native 1203 × 616) still shows Layers and object authoring. The official Gaia image shows layers and selected-flight details. Neither depicts the civilian Live tracks list.

The native fixture comparator against `d9cdf4088` reproduced the comparable search interior at **100% → 0%** and list-well fill at **0% → 0%**. Different-pane diagnostics were default 62.90% → 63.12%, focused 62.94% → 63.17%, no footer 62.33% → 62.56%, My objects 62.96% → 63.18%, collapsed 63.53% → 63.53%, and narrow 65.17% → 65.50%. Actual same-state scores for all six are **N/A → N/A**, not matches. The production workspace with a local civilian CSV feed measured a 32px app bar, 36px rail, 316px pane, 40px title and tools bands, 851px map and 26px status bar at 1203 × 616. At 320 and 260px the map retained 84px and the document did not overflow. The separate map floating controls extended beyond the viewport at those widths; that shared Gaia toolbar is not changed here.

`ac09b8f92` preserves the track count outline and keyboard search focus cue when forced colors remove the pill fill and standard focus shadow. It uses system `CanvasText` and `Highlight` without changing layout or normal dark mode. The mounted regression failed before on the missing pill outline and passed after. No comparable public forced-colors frame was found, so that state is **N/A → N/A**. Card, menu and task behavior are unchanged.

The five focused frame test files passed 10 tests and 116 assertions via the limiter. The existing forced-colors card check also passed alongside the new regression. Biome passed on the new test and reported existing warnings in shared CSS, none on the new rules. The separate comparator CLI batch had 2 passes and 4 timeouts, with two delayed errors; the direct six-state comparator completed. A separate production E2E invocation exceeded its outer limit without a result. One retry timed out waiting for page load. A later retry passed all 11 desktop geometry assertions, then timed out clicking Close, so the full production interaction test is not green. The production measurements above also come from the manual Chromium probe. No test or comparator changes were retained for those timeouts. Strict whole-pane parity remains unverified pending a public same-state civilian capture.

## Round 26 forced-colors frame and CLI verification

Renewed web and image queries for Gaia live tracks, geotemporal series and Map track panels returned the known geospatial/geotemporal modeling guides, Map vessel track-styling screenshots, Gaia object-creation screenshots and embedded panel object views. None depicts a civilian Gaia Live tracks list pane. Re-extracted the native 1203 × 616 G-Cloud 15 page 17 image (xref 110) and ran `scripts/gotham-track-frame-diff.tsx` against baseline `d9cdf4088`: the comparable search-field interior crop (48 × 7 at 160,65) reproduced **100% → 0%** and the list-well fill crop (140 × 120 at 40,400) reproduced **0% → 0%**. Whole-pane different-surface diagnostics were default 62.58% → 62.80%, focused 62.62% → 62.85%, no-footer 62.00% → 62.23%, toolbar 62.64% → 62.86%, collapsed 63.44% → 63.44%, and narrow 64.88% → 65.22% (left work area 33.00%, map area 90.53%). Because the reference shows Map layers rather than Live tracks, actual same-state before/after scores for all six whole-pane surfaces and forced-colors chrome remain **N/A → N/A**.

Under `forced-colors: active`, `TrackPanelFrame` still had three frame-chrome gaps in `web/gotham/gotham.css`:
- an active toolbar toggle button (`.gx-track-panel-tools > .bp6-button:is(.bp6-active, [aria-pressed="true"]):not(:focus-visible)`, such as My objects) lost its active background fill and had no system-color outline to distinguish pressed from idle;
- keyboard-focusable scrollports (`.gx-track-panel-scroll:focus-visible` and `.gx-track-panel-footer:focus-visible`, which receive focus when overflowing) and frame header/toolbar buttons (`.gx-track-panel-close` and `.gx-track-panel-tools > .bp6-button`) used outward focus outlines that were clipped by `overflow-y: auto` or adjacent borders;
- `.gx-track-panel-tools .bp6-input:focus-visible` used `outline-offset: 2px`, extending into the adjacent toolbar controls on narrow viewports.

Commit `3eb751b6b` adds a `1px solid Highlight` (`outline-offset: -2px`) indicator on active non-focused toolbar buttons and inset `2px solid Highlight` (`outline-offset: -2px`) focus outlines on the search input, Close button, toolbar buttons and scrollable list/footer regions under `@media (forced-colors: active)`, leaving normal dark-mode paint and geometry untouched. `server/test/gotham-track-frame-forced-colors.test.ts` failed before the CSS change (`Expected: "-2px", Received: "2px"`) and passes after (1 test, 28 assertions).

All six fixture and comparator test files passed through `slot.sh`:
- `server/test/gotham-track-frame-forced-colors.test.ts`, `server/test/gotham-track-frame-toolbar.test.ts`, `server/test/gotham-track-frame-browser.test.ts`, `server/test/gotham-track-frame.test.ts`, `server/test/gotham-track-frame-pixels.test.ts`: 10 pass, 0 fail, 132 assertions.
- `server/test/gotham-track-frame-cli.test.ts`: 6 pass, 0 fail, 28 assertions (all six CLI cases green).
- `server/test/gaia-track-frame-e2e.test.ts`: passed 11 desktop geometry assertions before timing out at 240 seconds under shared-host load.

Temporary reference artifacts in `/tmp/ref-ref-gotham-tracks-look-frame` were deleted, port 8940 is closed, and no task database remains.

## Round 27: compact toolbar reading order

Re-extracted page 17, image 110 of the public G-Cloud 15 service definition linked above. At its native 1203 × 616, it shows **Layers**, not **Live tracks**. Renewed video searches for civilian vessel panels, geotemporal moving objects and Developer Deskside map tracking did not yield a matching recording. No new video was downloaded. The search and list fills are the only registered comparisons: against `d9cdf4088`, the 48 × 7 search interior again went from 100% to 0% differing pixels and the 140 × 120 list well stayed at 0%. These are historical baseline comparisons, not improvements attributable to this round.

In the paired Chromium capture the unrelated Layers controls and map imagery dominate the diff. Different-pane diagnostics were 62.85% → 63.07% (default), 62.87% → 63.08% (focused), 62.28% → 62.51% (no footer), 62.91% → 63.13% (My objects), 63.47% → 63.47% (collapsed) and 65.17% → 65.50% (800 × 616). The actual same-state comparison is **N/A before and after** for each. No evidence supported changing the desktop dimensions.

At 240 × 616, Tab moved from Close to Search tracks and then **up** to My objects. The input bottom was at y=109.75 while the toggle started at y=45.25. Commit `e499e5a91c` places the full-width search first in the two-row grid, with the list icon and toggle below. It leaves the desktop toolbar untouched. This fixes a local keyboard layout problem; there is no compact product reference to diff. `server/test/gotham-track-frame-toolbar.test.ts` failed on the old row order and passed after the fix (1 test, 54 assertions), including narrow search containment and collapse/reopen. The first broader five-file attempt exceeded its outer time limit without a result; a subsequent run through the limiter passed all five frame files, **10 tests and 135 assertions**. The comparator CLI suite separately passed **6 tests and 28 assertions**. The initial manual workspace on port 8940 redirected to login, so that comparison used the mounted frame, not an authenticated workspace. A later isolated, locally authenticated production regression (`server/test/gaia-track-frame-e2e.test.ts`) passed **1 test and 18 assertions** through the limiter: real civilian CSV feed, 1203 × 616 rail/pane/map geometry, collapse/reopen focus and map expansion, and keyboard-focused tracks above Selection at 320 × 616. This verifies local layout behavior, not pixel parity with the unrelated Layers reference. An independent read-only Chromium audit also measured 240, 280, 281, 282, 300 and 320px widths: full-width search stays above My objects through 280px, the 281px breakpoint restores one horizontal row, and all widths retain positive search text space without toolbar overlap or panel horizontal overflow. No additional frame defect was reproduced.

The official [Geospatial time series Map use case](https://www.palantir.com/docs/foundry/time-series/geospatial-time-series-use-case-map/) shows a civilian ship in Map Selection and a drag-to-track animation. Its Map window, panels and timeline are not Gaia Live tracks; they supply no new same-state frame for the list, toolbar, or card actions. No change to the registered comparison was justified. Under operator disposition #80162, the six unpictured frame surfaces are closed evidence-limited: they use the neighboring Gaia surfaces and standard Blueprint controls. The only like-for-like public crops, search interior and list fill, are both 0% current difference. This is not a whole-pane 1:1 certificate.

## Round 28: native frame recheck

Re-fetched the [public G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf#page=17) and extracted image object 110 losslessly from the PDF, then decoded it to a 1203 × 616 PNG. The official [Map getting started page](https://www.palantir.com/docs/foundry/map/getting-started/) still links the Map interface overview image. A bounded public video search for a civilian Gaia Live tracks panel returned no candidate; no new video was downloaded. Additional exact image searches for `Gaia "live tracks" panel civilian map`, `Gaia "moving objects" panel map` and official-docs `"live tracks"` returned no same-state image. The G-Cloud image is **Layers** with object authoring, not a Live tracks pane. It does not depict the six frame-owned Live tracks states.

Ran `scripts/gotham-track-frame-diff.tsx` against the exact native image using the registered `d9cdf4088` baseline and viewed the native image, current Chromium screenshot and pixel diff. The comparable search-fill crop is **100% before → 0% after** and the list-well fill crop is **0% before → 0% after**, both unchanged by this round. The six whole-frame comparisons are different-pane diagnostics only:

| Frame surface | Earlier CSS vs Layers | Current CSS vs Layers | Actual same-state pixel difference |
| --- | ---: | ---: | --- |
| Desktop open | 62.85% | 63.07% | N/A → N/A |
| Search focused | 62.85% | 63.12% | N/A → N/A |
| No footer | 62.28% | 62.51% | N/A → N/A |
| My objects toolbar | 62.91% | 63.13% | N/A → N/A |
| Collapsed | 63.47% | 63.47% | N/A → N/A |
| Narrow 800 × 616 | 65.17% | 65.50% | N/A → N/A |

At the public 1203 × 616 size, the earlier authenticated regression verified the 32px app bar, x=0–36 rail, x=36–352 panel, x=352–1203 map, 40px title and tools rows and y=590–616 status band. The present comparator renders only the standalone panel component, not that authenticated application bar or real map; no new production geometry measurement is claimed. A static CSS/JSX audit found no reproducible frame mismatch beyond the documented different-content pixel differences or an unsupported case for changing the 316px pane. No runtime code was changed.

Verification was impaired by shared-host contention (load average near 294, unrelated ClickHouse server at over 3200% CPU): the first frame run passed all six pixel helpers and the static frame test, then the Chromium case timed out at 60s; an outer 360s bound terminated the remaining mounted tests. Separate CLI and initial static-suite retries exceeded their outer bounds with no final results; a later isolated static/pixel suite passed **7 tests, 38 assertions** through the limiter in 114 seconds. The standalone native comparator did finish successfully and produced both comparable crop measurements. Further isolated Chromium frame (180 seconds), mounted-toolbar (360 seconds), comparator CLI (180 seconds) and production E2E (360 seconds) retries exceeded their outer bounds without a fresh passing result. The E2E attempt did not start a port-8940 server or create the assigned task database. Later isolated browser frame and forced-colors regressions passed **1 test, 15 assertions** in 142 seconds and **1 test, 28 assertions** in 308 seconds respectively through the limiter. The full toolbar regression reached 14 assertions and its sixth minute, then its Chromium page closed during a bounding-box call; no passing toolbar or production result is claimed. The subsequent comparator CLI retry exceeded its 660-second outer bound before emitting output. Earlier round 27 green toolbar, CLI and authenticated production tests remain historical, not fresh passing claims. Scratch reference media and generated screenshots were kept outside Git and removed after the comparison. Without a public civilian same-state Live tracks frame, strict whole-pane 1:1 parity remains unverified for all six surfaces.
