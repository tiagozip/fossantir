# Gotham Chat overall frame footage review

## Scope

This review covers the overall frame of Chat at `/workspace/gothamChatApp`: the app bar, local menu bar, channel sidebar, room header and right-side panel.

## Round 28: public frame recheck

Fetched the archived [G-Cloud 14 page 8](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf#page=8) and [G-Cloud 15 page 16](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf#page=16) again, extracting native image xrefs 86 (1094 × 667) and 107 (1203 × 616) directly with PyMuPDF. Also fetched the [official Europa Chat demo](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) and reviewed its 0:06 frame and the provisional 1662 × 952 app crop starting at video y128. The default reference still shows the 32 px app bar, 20 px menu bar, sidebar at x0–273, room from x274 to x831, and Shared Files pane from x832; the Multi-view reference still shows the 50 px toolbar and sidebar seam at x196. The Europa crop still shows the dark left sidebar and a room header lighter than the transcript. No new public image of the collapsed sidebar, Details, Thread, open room search, menus, or narrow frame was found. The previous round's measured seam corrections remain source-backed; no frame CSS change is justified by these same source images.

| Directly pictured whole frame, threshold 0.1 | Before round 28 | After round 28 |
| --- | ---: | ---: |
| G-Cloud 14 default (1094 × 667) | 27.1116% | Not rerun; paint unchanged |
| G-Cloud 15 Multi-view (1203 × 616 at DPR 0.75) | 11.0504% | Not rerun; paint unchanged |
| Europa 0:06 (1662 × 952, provisional crop) | 8.7674% | Not rerun; paint unchanged |

These are the last completed direct comparisons, not new scores or a claim of parity. The exact existing comparisons and owned regions are registered in `scripts/gotham/chat-frame-diff.ts` and `scripts/gotham/chat-frame-regions.ts`. On this host, a fresh native comparator run timed out after 300 seconds without producing an image or result; a focused Multi-view Chromium regression started but did not finish inside a 600-second outer budget. The host was heavily contended. No failed pixel assertion was observed, but neither invocation is reported as passing. A fresh 1:1 full-frame certificate cannot be issued on the prior scores: the source frames have room/message contents and classification bands not available in the generic mounted fixture, and unpictured panels and transient states still have no public pair. No reference image or video was committed. A later isolated comparator attempt ended in Playwright `TargetClosedError` after its 180-second outer limit, and a focused limiter run of the comparator test reached its 240-second outer limit before printing any assertion; neither provides a new score.

A further public image search surfaced the [official Europa page](https://www.palantir.com/platforms/gotham/europa/) marketing image `Screen_Shot_2022-05-17_at_12.16.45_PM.png` (3152 × 1764, public image path under `/assets/xrfr7uokpv1b/4YD4TfDFb2Tkq7xtpyQaud/`). The lower-left of this collage shows a Chat room with a dark sidebar, a lighter header and a typing indicator. Its left channels are obscured by a superimposed map image and it has no uninterrupted app window boundary. It corroborates the appearance but is not a registered viewport comparison; its before/after pixelmatch is N/A, not 0%. No frame CSS was changed to mimic the collage. Exact searches for Multi-view, Shared Files, Chat threads and member dialogs returned unrelated messenger screenshots rather than a usable second native state. The [official Secure Collaboration page](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/) also links a [Chat laptop image](https://images.ctfassets.net/xrfr7uokpv1b/7eSrqtVhGAxqLEjWH8LsYC/4c671afb5913ae25b61dd0072c4b64e5/chat-lap-large.png) (1744 × 1081). It shows a blurred, perspective-warped laptop displaying a left sidebar, room and right pane. The bezel and perspective prevent native frame registration: before/after pixelmatch is N/A rather than a comparison against the flattened G-Cloud frame. It gives no reason to change panel dimensions.

## Round 27: Europa room header

At 0:06 and 0:30 in the [official Europa Chat demo](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4), the room header is lighter than the transcript. In the 1662 × 952 crop starting at video y128, **all 8,000 pixels** at x600/y78, 400 × 20, are `#16171c` in both frames. This rectangle lies within the header in both products, away from text, controls and borders. Our header was `#101116`, identical to the room. Commit `6a5402130c` changes only the Europa room header fill. It does not move the header or copy the source classification strip.

| Screen or crop | Before | After |
| --- | ---: | ---: |
| G-Cloud 14 p8, xref 86, 1094 × 667 | 27.1116% | 27.1116% |
| G-Cloud 15 p16, xref 107, 1203 × 616 at DPR 0.75 | 11.0504% | 11.0504% |
| Europa at 0:06, 1662 × 952 | 8.7204% | 8.7998% |
| Europa header interior at 0:06, default threshold 0.1 | 0% | 0% |
| Same interior, threshold 0.01 to distinguish the two sampled fills | 100% | 0% |

These are paired runs of `scripts/gotham/chat-frame-diff.ts` with its generic three-room fixture. The whole Europa score worsened; the local header runs from y55 to y100, overlapping a strip above the filmed header, and the divider positions differ. The fill is retained for its exact interior match, not for a whole-frame gain. Neither the public diagrams nor the stills establish how to populate the classification bands. Renewed demo, walkthrough, deskside, AIPCon and DevCon searches yielded no better standalone frame for the undocumented states.

The mounted Chromium Europa regression failed before with `rgb(16, 17, 22)` and passed afterward (one test, 32 assertions). Biome checked both changed source files. The PostgreSQL-backed server on port 8928 redirected the protected route to login; no sign-in was attempted. The comparisons above use the mounted local app, not an authenticated server session.

### Europa sidebar header and search enclosure

At 0:06 and 0:30, the sidebar background continues behind its title; there is no separate dark title band. Commit `a9b68a41ab` continues the `#242830` fill behind the title. In the 0:06 header crop (x0/y55, 274 × 45), mismatch fell from 3.1225% to 2.9927% at threshold 0.1. In the unlettered x80/y58, 120 × 38 interior it fell from 100% to 0% at threshold 0.01. The whole frame moved from 8.7998% to 8.7988%. This does not align the title lettering or the desktop bar above it.

In both frames, the search enclosure has a dark top edge at y104, a light lower edge at y136, and returns to the sidebar fill outside x16..258. Ours occupied x16..256 and y107..140. Commit `43f42253cc` gives the Europa input the observed 243 × 33 box at x16/y104 and preserves the search row's total vertical space, so the room list does not move. No change to focus styling, typed text or placeholder copy.

| Europa 0:06 comparison, threshold 0.1 | Before search adjustment | After |
| --- | ---: | ---: |
| Sidebar search band (x0/y100, 274 × 45) | 12.7494% | 8.7186% |
| Field and its immediate surroundings (x16/y102, 244 × 42) | 15.2225% | 10.2069% |
| Whole 1662 × 952 window | 8.7988% | 8.7674% |

The mounted Europa regression passed with 34 assertions, including the header color, exact input box and restoration after exiting Multi-view. The remaining search differences include text, the glyph and the Blueprint inset outline. No image of a focused Europa search field was available for a paired comparison.

The eight scoped frame and comparator files passed together after these changes: **18 tests, 313 assertions**. This includes compact menus, picker and Share dialogs, search and retry callouts, both forced-color palettes, sidebar toggling and the three-room split. They verify local layout and interaction, not native pixel parity for the unpictured states. The comparator now reports the `sidebar-header`, `sidebar-search` and `search-enclosure` crops automatically for the 1662 × 952 Europa registration; the fixed-region test passed separately after adding them.

### Europa Share dialog frame

At 0:13, the Share dialog fills a 549 × 394 reference crop at x557/y408. The mounted artifact-drop test produced a 550 × 394 dialog; the existing Share comparator compares the common 549 columns. The flat title-bar sample (250 × 44) and side sample (20 × 299) each had **0% mismatch** at threshold 0.1. The whole dialog differed by **4.5639%**, with 4.4461% in the full title bar and 5.7990% in the footer. No frame adjustment was made: those differences include the title, close glyph and buttons, not a demonstrated displacement of the enclosure. The capture-enabled confirmation regression passed (1 test, 8 assertions).

### Tablet room search with Shared Files open

Just above the compact breakpoint, the open room search field could shrink to 48.8 px at 701 × 600 with a long room title and Shared Files open. The search icon and padding left little room for the query. Commit `f4727a629b` reserves 70 px for the open field above the breakpoint, letting the room title truncate first. The mounted regression verifies the field width and containment of Channel actions at 701, 760, 820 and 900 px, then filters the transcript. It failed before at 701 px and passed afterward with 10 assertions. An independent read-only probe found zero usable text width in Europa at 720 px with Shared Files open. The extended regression (`887e892ab2`) subtracts the field padding and checks for at least 32 px of usable text width and contained actions at all five widths in both appearances (2 tests, 24 assertions). No public frame shows this open field; the idle G-Cloud 14 1094 × 667 comparison remains unchanged at 27.1116% before and after.

### Room and Shared Files header dividers

At native G-Cloud 14 size, both horizontal dividers land at y97. Comparing only that row at threshold 0.1 gives **0/560** mismatches across the room (x272..831) and **0/261** across Shared Files (x833..1093). Both also have zero mismatches at threshold 0.05. The full 262 × 46 Shared Files header still differs by 7.3930%. Changing the rule thickness or moving the header would not address that residual: the registered rule already agrees, and the adjoining JPEG rows vary. No CSS change was made.

The later complete eight-file rerun also passed **21 tests, 356 assertions** together after the text-zoom and both tablet-search regressions were added; no test was filtered or skipped. The final scoped frame checks previously passed in two batches: **17 tests, 288 assertions** across the default, Europa, Multi-view, overlay, search and comparator files, then **3 tests, 49 assertions** for forced colors, compact directory pickers and safe outputs. Pairwise merge-tree checks against detail `a3531aa240`, states `3197f7d5fa` and flows `9c1a408b34` were clean. These results do not substitute for the missing public state images.

A root-font sweep at 16, 24 and 32 px passed at 1094 × 667, 701 × 600 and 320 × 500 (1 test, 19 assertions). The main frame did not overflow horizontally, the panel close button remained within the viewport, and the room action menu was still usable after closing the panel. Chat's pixel-sized frame rules do not resize with root font size; this is containment coverage, not a claim of fully enlarged text or public pixel parity. No runtime adjustment was needed.

### Multi-view seam recheck

A fresh native replay found the complete sidebar seam at x195/y62, 1 × 554, now differs by **23 pixels (4.1516%)**, not the historical 2-pixel score in the Round 26 table. All 23 differences are at y102..124 within the selected Multi-view location row; the room-list part at y128..615 is **0/488** and the upper y62..95 portion is **0/34**. The native row edge is `#374049` while ours composites to `#252830` at DPR 0.75. No boundary moves: the different selected-row paint accounts for this residual. The historical seam figure must not be treated as the current score.

### Composed frame verification

A subsequent detached merge included the flows mention-Tab fix (`d2ae3de3bb`) alongside detail `1f25a493bb` and states `52ad63dcbf`. Both mention Tab paths, both tablet search appearances and root-font containment passed together (5 tests, 52 assertions). No pixel parity claim follows from these local checks.

The later detached composition of frame `8d59cd08e6`, detail `6fb6ccfb3f` and states `52ad63dcbf` also merged cleanly. Default frame/panels, Europa, three-room Multi-view, sidebar stack and both forced-color cases passed together (6 tests, 196 assertions). No source-backed frame adjustment followed this compatibility check. A separate exploratory 160 × 120 directory-picker check passed, but the overlay sweep at that unsupported size timed out; neither result is public visual evidence.

A detached composition of frame `fbf2242f61`, detail `86327c38f1`, states `f78dc4a78e` and the unchanged flows head `9c1a408b34` applied cleanly. On the same native images and fixture, whole-frame mismatch was **27.1003%** for G-Cloud 14 (27.1116% before composition), **11.0504%** for G-Cloud 15 (unchanged), and **8.7674%** for Europa (unchanged). The Multi-view toolbar remained at 3.5279%; its 1 px bottom rule and right stack seam measured 0.1986% and 0.3384% respectively. This verifies those boundaries, not the room headers or classification bands. The Multi-view sidebar stack and both tablet room-search cases passed together on the composition (3 tests, 42 assertions). No sibling branch was changed.

## Public sources reviewed

### Official Europa Chat demo

- URL: https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4
- Reviewed: 0:00–0:51; Chat frame throughout, artifact share flow from 0:09–0:17 and modal around 0:13–0:14, typing around 0:30–0:48.
- Native video is 1662 × 1080. Browser chrome and an app-specific top row occupy approximately the first 128 px. At 0:06, the dark sidebar occupies approximately x0–273, and the transcript fills the remaining width on `#101116`; no right panel is open. An experimental crop beginning at y128 yields a 1662 × 952 comparison. The exact crop is provisional because the source is a browser recording, not an independently supplied app viewport.
- `?appearance=europa` enables a scoped optional frame resembling this public demo while preserving the default G-Cloud 14 frame. The parameter is ours, not an observed product control.

### Earlier service definitions checked

The archived [G-Cloud 13 Software and Support definition](https://archive.org/download/palantir-papers/316446721604546-service-definition-document-2022-05-18-0026.pdf) has no occurrence of “Chat” in the text of its 105 pages. Its three large embedded illustrations occur on pages 14, 16 and 18 in the Foundry section; none supplies a Chat frame. The [Gotham-specific G-Cloud 13 definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-13/documents/92736/799621786204439-service-definition-document-2022-05-18-0025.pdf) returned HTTP 403. Its contents remain unverified.

### pltcorp Gotham G-Cloud 14 service definition

- URL: https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf#page=8
- Reviewed: page 8, “Chat”, and its embedded JPEG image (`xref 86`, 1094 × 667)
- The embedded image shows the default Chat workspace at 1094 × 667. It has a 32 px top bar, a 20 px local menu bar (`Edit`, `View`, `Window`), and a three-column body starting at `y = 52`: a channel sidebar ending near `x = 274` (25%), a message room in the middle, and a “Shared Files” panel starting near `x = 832` (24%) on the right. The room and panel header divider is near `y = 97`, 46 px below the body start. The sidebar background is approximately `#2a343f`.

### pltcorp Gotham G-Cloud 15 service definition

- URL: https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf#page=16
- Reviewed: page 16, Figure 5, and its embedded JPEG image (`xref 107`, 1203 × 616)
- The figure shows a Multi-view Chat mode displaying three channels at once. The surrounding document does not specify how the user enters, arranges or exits Multi-view. Our opt-in implementation uses the View menu, sidebar selection and per-column removal; these interactions are ours, not confirmed by the still.

### pltcorp | Secure Collaboration

- URL: https://www.youtube.com/watch?v=5xcr0Bq4p-w
- Reviewed: 0:00–1:53
- The video is a scrolling marketing page. At 1:20–1:50 it shows a “Security Features” diagram with columns labelled Data Catalog, Core Platform, Security and Lineage rather than Chat chrome.

### pltcorp Gotham for Defense Decision Making

- URL: https://www.youtube.com/watch?v=rxKghrZU5w8
- Reviewed: 0:00–5:20, sampled every four seconds
- The footage shows Gotham map and operational workflows, with no standalone Chat screen.

### Investigating the illicit ivory trade with pltcorp Gotham

- URL: https://www.youtube.com/watch?v=_Q8bwhAW2Mg
- Reviewed: 0:00–7:11, sampled every five seconds
- The footage shows map, graph and investigation workflows, with no Chat screen.

## Frame comparison at 1094 × 667

Chat was rendered in headless Chromium at the native 1094 × 667 size of the G-Cloud 14 embedded image and compared with `pixelmatch` (`threshold: 0.1`).

| Surface | Before | After | Status |
| --- | --- | --- | --- |
| Full 1094 × 667 default Chat screen, original fixture | 27.85% (203,247 px) | 27.32% (199,341 px) | Partial; message content, cards and JPEG artifacts differ |
| Full screen, follow-up fixture with loaded bundled font | 27.13% (197,960 px) | 27.14% (198,026 px) | Partial; different fixture from the original pass, still far above 2% |
| Room header, follow-up fixture (558 × 46) | 13.95% | 13.29% | Partial; room data and controls differ |
| Shared Files header, follow-up fixture (262 × 46) | 11.62% | 9.48% | Partial; different file content and title controls |
| Local menu bar, follow-up fixture (1094 × 20) | 9.32% | 9.23% | Partial; reference contains a centered desktop breadcrumb absent in the web fixture |
| Sidebar background strip (270 × 110) | 0.00% | 0.00% | Matches only the flat lower background strip, not the whole sidebar |
| Sidebar Chat header (274 × 46, at x0/y52) | 3.01% (379 px) | 1.86% (234 px) | Matched below the 2% threshold with bundled Source Sans Pro loaded |
| Room toolbar right controls (240 × 46, at x592/y52) | 12.12% | 10.19% | Partial; compacted controls align more closely, but desktop reference icon inventory differs |
| Multi-view three-channel frame (G-Cloud 15), 1203 × 616, loaded-font fixture | 17.75% single-room baseline | 13.01% | Partial; different messages and desktop chrome, not below 2% |
| Multi-view columns (1007 × 554) | 18.91% single-room baseline | 10.75% | Partial; live messages and attachments render in three columns |
| Multi-view toolbar (1007 × 38) | 9.31% single-room baseline | 8.92% | Partial; compact mode toolbar added |
| Multi-view sidebar (196 × 592) | 15.58% single-room baseline | 24.63% | Worse; native sidebar content and reference viewport differ |
| Reproducible comparator re-run, full G-Cloud 15 1203 × 616 | 17.66% single-room | 12.93% Multi-view | Same generic three-channel empty fixture in both modes; reference message content and chrome differ |
| Multi-view native image at 0.75 device scale, 1604 × 822 CSS viewport | 12.97% at scale 1 | 11.37% at scale 0.75 | Registered scaling improves image-coordinate match; still not 1:1 and content differs |
| Multi-view after all-width column scrolling | 12.93% | 12.96% | Slightly worse; retained because 4+ selected channels were otherwise inaccessible |
| Multi-view without separate local menu row, native DPR 0.75 (1203 × 616) | 11.33% | 11.00% | Partial; the G-Cloud 15 still shows the Multi-view toolbar directly under the app bar, so the local Edit/View/Window row is hidden only while Multi-view is open. The 1007 × 38 toolbar crop at x196/y24 moved 4.12% to 4.24%, so the gain comes from the rest of the frame |
| Multi-view sidebar widened to 261 CSS px (trial only) | 11.00% | 11.30% rejected | Native sidebar x196 suggests 261 px at DPR 0.75, but the trial worsened registered sidebar x0/y24, 196 × 592 from 17.93% to 19.70%, seam x180/y180, 32 × 380 from 5.29% to 6.71%; retained 196 CSS px |
| Multi-view sidebar background sampled from native x20..160/y380..560 (`#20252c`) | 10.91% | 10.87% | Partial; registered sidebar 196 × 592 17.92% to 17.67%, lower sidebar 2.77% to 2.79%, content differs |
| Multi-view sampled room, toolbar and room-header backgrounds | 11.00% | 10.91% | Partial; room `#1a1c22`, toolbar and headers `#20252c`; registered columns 10.00% to 9.89%, toolbar 4.24% to 4.19% |
| Multi-view Today label, registered 40 × 20 crop at x380/y494, DPR 0.75 | 12.75% without separator | 12.13% with separator | Partial; first-column label centered for comparison, different message fixture and background; not a whole-surface match |
| Europa demo at 0:06, provisional 1662 × 952 crop | 14.22% default frame | 9.44% scoped Europa frame | Partial; browser/app chrome registration, people and messages differ |
| Europa body-only crop y191..1080, 1662 × 889 | 7.20% | 7.20% | Same before/after diagnostic; not comparable to the app-window score |
| Europa registered room header 1388 × 64 | 5.50% | 5.50% | No supported further change; title/data differ |
| Europa registered sidebar header 274 × 64 | 3.53% | 3.53% | No supported further change; title/controls differ |
| Europa registered sidebar search 274 × 40 | 14.32% | 14.32% | Search detail owned separately; registration differs |
| Europa registered sidebar body 274 × 814 | 11.50% | 11.50% | Different channel data; not matched |
| Europa registered flat room 600 × 500 | 0.45% | 0.45% | Matches empty background only |
| Collapsed sidebar frame | unavailable | evidence-limited | Uses the room-header minimal expand button; no public collapsed reference frame |
| Channel details (`info`) panel frame | unavailable | evidence-limited | Uses the referenced Shared Files panel's 24% width, borders and 46 px header |
| Thread (`thread`) panel frame | unavailable | evidence-limited | Uses the referenced Shared Files panel's 24% width, borders and 46 px header |
| Edit, View and Window menu popovers | unavailable | evidence-limited | All use the same adjacent Blueprint `Popover` and `Menu`; no public open-popover reference frame |

## Default Shared Files divider registration, round 21

The direct G-Cloud 14 JPEG has its Shared Files vertical border at x832. With a 1094 × 667 viewport the previous CSS placed it at x831. Reducing the 24% panel width by one CSS pixel aligns the boundary while keeping the narrow overlay unchanged. A fresh same-fixture extraction and comparator run, loaded fonts and pixelmatch threshold 0.1:

| Surface | Before | After |
| --- | ---: | ---: |
| Divider x829 y52, 6 × 615 | 35.20% | 4.47% |
| Shared Files header x832 y52, 262 × 46 | 8.26% | 7.82% |
| Room controls x592 y52, 240 × 46 | 10.14% | 9.86% |
| Whole frame 1094 × 667 | 28.05% | 27.89% |

The divider crop is not below 2%, and the whole reference contains different content. The frame test checks the boundary at x832, along with the unchanged 320 px overlay containment.

A direct scan of the default sidebar edge likewise corrected the earlier approximate 25% measurement: the native room background begins at x272 while our sidebar extended to x274. The default width is now `calc(25% - 2px)`; Europa and Multi-view retain their scoped dimensions. Native x267 y98, 12 × 562 seam mismatch improved **13.21% to 4.82%**, Chat header **1.83% to 1.48%**, whole sidebar **16.63% to 16.29%**, and whole figure **27.89% to 27.81%**. The room header worsened slightly, **10.73% to 10.82%**, due to moving its different controls with the boundary. This is a measured correction, not whole-frame parity. Four focused frame/comparator/output tests pass with 139 assertions.

## Multi-view toolbar registration, round 21

The January 2026 service definition linked above (p16, xref 107) shows a bordered sidebar control at x203, followed by a grid symbol and the title. The channel count is **below** the title. The toolbar runs from immediately below the app bar at y24 to the start of the room headers at y62. The sidebar seam is at x196. At 0.75 scale our fixed 196 CSS px sidebar put the seam at **x147**, and the 36 CSS px toolbar ended at **y51**. Changing only the width in an earlier trial did not address the missing toolbar row.

The sidebar now uses 16.3% with 196 and 261 CSS px limits, and the toolbar is 50 CSS px high with a stacked heading and count. Its sidebar control collapses or restores the channel list. The still does not demonstrate a click, so this is a local interaction, not a confirmed product gesture. Default single-room and Europa frames are unchanged.

Fresh direct embedded JPEG to PNG extraction, 1203 × 616 reference, identical Chromium route fixture before and after, 1604 × 822 CSS viewport, device scale 0.75, pixelmatch threshold 0.1:

| Surface (native pixels) | Before | After |
| --- | ---: | ---: |
| Toolbar x196 y24, 1007 × 38 | 4.19% | 4.02% |
| Toolbar leading controls x196 y24, 128 × 38 | 18.75% | 17.50% |
| Sidebar x0 y24, 196 × 592 | 17.89% | 19.64% |
| Columns x196 y62, 1007 × 554 | 9.89% | 9.92% |
| Whole frame | 10.88% | 11.16% |

Retained for the measured seam and header positions and the improved toolbar crop, **not** for the whole-frame score. The follow-up below matches the sidebar search placement. The screenshot's rooms are not three equal, empty columns. Source-colored strips above the room titles have no established mapping to our channel data. The source also has different app-bar and trailing toolbar controls. Those differences remain. No corresponding public collapsed, Details, Thread or open-menu frame was found in the renewed search. The dev server on 8928 redirected the unauthenticated workspace to login; the comparator and frame regression mounted the real frontend with local fixtures, without signing in.

The same still shows **Search joined channels...** and a plus button in the sidebar, with no Chat caption row. The follow-up moved search to that top row in Multi-view only and kept the existing search and channel-creation behavior. With the same registered fixture and threshold as above:

| Sidebar follow-up surface (native pixels) | Before | After |
| --- | ---: | ---: |
| Sidebar top row x0 y24, 196 × 38 | 41.45% | 15.55% |
| Sidebar x0 y24, 196 × 592 | 19.64% | 14.68% |
| Whole frame | 11.16% | 10.38% |

The frame regression checks the row's height alignment and verifies that search filters the joined channels and the new plus button reaches the existing creation field. The reference does not show what the plus opens. No open-state parity is inferred.

Enlarging the native sidebar after the follow-up revealed **two separate search rows**: `Search Chat` around y35, then `Search joined channels` around y76, then a `Multi-view` location row around y110. The current follow-up has only the joined-channel search, at the top. It improves the measured top-row appearance but **does not reproduce the native control inventory or vertical placement of the second row**. Adding a second inert input or reusing channel filtering for `Search Chat` would misrepresent an unobserved flow. Full Chat search needs a defined scope, a real result surface and a corresponding public reference. The Multi-view location row is also still missing. The above scores quantify a partial improvement, not complete sidebar matching.

A paired test added just the Multi-view location row. In the still its blue left border runs from about y102 to y125, and the flat fill is `#39414d`. Without the missing first search row, our location row appeared one row too high. The native x0 y101, 196 × 26 crop worsened from 20.55% to 52.04%, sidebar from 14.68% to 21.16%, and full figure from 10.38% to 11.40%. Reverted rather than introducing an empty spacer. A separate 48 CSS px room-header trial moved the lower seam closer (x196 y88, 1007 × 12: 9.75% to 8.55%) but worsened the complete header from 39.01% to 39.23% and whole frame to 10.39%. The reference stacks a separate strip above the room title; simply enlarging the title row is not the same layout. That trial was also reverted.

A final inventory retry placed the two search rows at 52 and 44 CSS px and the location row at 42 CSS px to align with native y24..63, y64..95 and y96..127. This improved the 196 × 32 location crop at y96 from 33.29% to 22.93%, but worsened the combined 196 × 104 sidebar header from 28.38% to 29.76%, lower sidebar from 11.78% to 18.58%, and whole figure from 10.39% to 11.30%. Reverted. The Chromium version installed by the shared environment changed during this pass; the same retained fixture now scores 10.3900% instead of 10.3831%. This is not a new UI regression or an improvement.

Renewed exact-label public image searches for the shared-files panel and joined-channel search yielded no comparable open panel or menu. Public `/docs/gotham/chat/overview/`, `/using-chat/` and `/multi-view/` all returned a Page Not Found document. No sign-in or instance was accessed.

## Round 22 composer registration

Sources re-extracted without conversion from the same public PDFs: G-Cloud 14 (xref 86, 1094 × 667) and G-Cloud 15 (xrefs 88, 90, 107, 110; xref 107 is the 1203 × 616 Multi-view image). The 2022 Europa Chat demo was re-read at 0:06 for the Europa check. No new public Chat source appeared; the G-Cloud 15 PDF has no second Chat figure. Imagery was kept in scratch and deleted.

Edge scans along fixed rows and columns of the native 1094 × 667 image, against a Chromium render of the same fixture (`scripts/gotham/chat-frame-diff.ts`, threshold 0.1), found one frame gap that earlier rounds had not measured. The composer field in the reference runs from x287 to x820 and its borders sit at y620 and y659, inside a room that spans x272 to x832. Ours ran x292 to x812 and y611 to y651, because the composer had 20 px side padding and 16 px bottom padding.

| Surface (native pixels) | Before | After |
| --- | ---: | ---: |
| Composer x272 y612, 560 × 55 | 13.69% | 7.57% |
| Composer field x280 y614, 560 × 53 | 14.26% | 7.92% |
| Room bottom x272 y560, 560 × 107 | 37.36% | 33.36% |
| Whole 1094 × 667 | 27.78% | 27.45% |

The default composer padding is now `8px 12px 7px 15px`. The field spans x287 to x820 and ends at y660, one pixel below the reference border. The frame test asserts those edges. The Europa variant keeps its 20 px insets, restored in `chat-europa.css`; its whole 1662 × 952 comparison is unchanged at 8.87% and its composer crop at 9.57%. Multi-view and thread composers keep their own padding.

Other findings from the same scans, none changed:

- The reference top 51 px is one flat `#2b3539` band, with the title row and the menu row in the same colour. Ours is the shared 32 px `#111418` Gotham bar above a `#2c333b` menu row. The shared bar belongs to the shell frame owner, and the band is desktop window chrome rather than Chat, so it was left alone. The menu row text also differs (a centred breadcrumb in the reference, Edit, View and Window in ours), which is why that crop stays at 9.37%.
- The sidebar (16.44%) and Shared Files panel (20.78%) differences are the reference's channel names, avatars and file cards against our empty fixture. Their frame edges already agree: sidebar edge x272, panel seam x832, header divider y97.
- Still above 2% everywhere except the sidebar Chat header. No same-state public frames exist for collapsed, Details, Thread or open menus, so those stay evidence-limited.

## Evidence-limited narrow frame

A 320 × 500 CSS viewport audit found that the fixed 220 px sidebar and 220 px right-panel minimums created 440 px of horizontal content, placing the panel close button off-screen. Below 700 CSS px the right panel now overlays the room and the sidebar can shrink. The native desktop frame is unchanged. The mounted Chromium regression verifies that the frame scroll width and right-panel boundary stay within 320 px. This is local containment, not a source-matching improvement; there is no public narrow Chat frame to compare. It follows the adjacent Blueprint panel frame and remains evidence-limited under operator guidance.

A separate 320 px Multi-view check found the Exit button ending at x332.3, outside the viewport, while the fixed sidebar consumed 196 px. Below 700 px the Multi-view sidebar now uses the same flexible narrow-width convention as single-room Chat. The regression checks the Exit button at 600, 480 and 320 px. Desktop native boundaries are unchanged. Europa previously restored its fixed 274 px desktop sidebar at all widths, putting its three room actions between x333 and x397 on a 320 px screen. The Europa override now uses the flexible sidebar only below 700 px; its 1662 px public-reference width remains 274 px. Mounted checks keep all three controls within 320 and 480 px. These are polish fixes, with public before/after pixelmatch unavailable because no narrow source exists.

## Round 22 close

Renewed searches for a web (non-desktop) capture of Chat found nothing new: a fresh `ytsearch` for "palantir gotham europa chat web browser screen" returned no results, and the earlier four-video set and the two service-definition PDFs remain the only usable Chat sources. The one frame surface still above the 2% gate with a direct public reference is the local menu row: the G-Cloud 14 image's top 51 px is a single flat `#2b3539` desktop window band with a centered breadcrumb, which is the PDF screenshot's own OS chrome, not a Chat control. Our shared 32 px `#111418` Gotham shell bar plus a 20 px `#2c333b` Edit/View/Window row is a deliberate choice by the shell frame owner across every Gotham app, so it was left alone; a flat left-area crop of that band measures 13.85% against the current shell, confirming the mismatch is desktop chrome, not a missed Chat menu. All other frame surfaces are either matched (sidebar Chat header, selected row edge, flat backgrounds) or evidence-limited for lack of a same-state public capture (collapsed sidebar, Details, Thread, Edit/View/Window popovers, narrow layouts), as recorded above.

## Round 23 Multi-view toggle, sidebar seam and Europa composer registration

Renewed public web, image and `yt-dlp` searches (`pltcorp gotham chat demo`, AIPCon/DevCon, developer deskside/product walkthrough, and Multi-view/Shared Files queries) added no new usable Chat screen captures. The three direct public references remain G-Cloud 14 page 8 (`xref 86`, 1094 × 667), G-Cloud 15 page 16 (`xref 107`, 1203 × 616, sha256 `540a6918...`; note page 17 `xref 110` is a separate 1203 × 616 geospatial figure), and the official Europa Chat demo (`Chat_demo_paraguay_220519_C.mp4`, 1662 × 1080, provisional 1662 × 952 crop from `y = 128`).

### Comparator stabilization

`scripts/gotham/chat-frame-diff.ts` previously took the Multi-view screenshot immediately after `.gx-ch-multi` appeared, while the View menu popover was still fading out over the sidebar. Waiting for `.bp6-popover-content` to hide and passing `animations: "disabled"` made repeated Multi-view captures bit-for-bit deterministic (`77,018` mismatched pixels on consecutive baseline runs).

### Multi-view sidebar toggle, heading and seam (`web/gotham/chat-multiview.css`)

Inspecting the native G-Cloud 15 `xref 107` crop at DPR 0.75 (`1604 × 822` CSS) exposed three frame mismatches:

- `.gx-ch-multi-toggle` set `padding: 0` without centering its flex content or zeroing Blueprint's `.bp6-icon` `margin: 0 -7px`, pushing the `16 × 16` sidebar-toggle icon 6 CSS px outside the button's left border (`x = 265` against button `x = 271`). Centering the button, zeroing `.bp6-icon` margin, setting button height to `30 px` (`22` native px) and toning the SVG icon to `#a9b1bd` places the glyph inside the bordered control.
- `.gx-ch-multi-heading` rendered the `Multi-view` line 2 native px too high relative to `Displaying 3 channels`. Tightening `line-height` to `16 px` with `padding-top: 2px` aligns both lines while preserving zero vertical gap between heading and count.
- `.gx-ch-multiview .gx-ch-side` inherited the `#0f1219` right border from single-room Chat instead of `#343842`, creating a dark seam at `x = 195`. Setting `border-right-color: #343842` aligns the divider tone with the Multi-view toolbar and column borders.

Stabilized paired comparison (`multi_ref.png` = `xref 107`, 1203 × 616 at scale 0.75, bundled Source Sans Pro, threshold 0.1):

| Surface (native pixels) | Before | After |
| --- | ---: | ---: |
| Toggle button x198 y26, 30 × 34 | 23.14% (236 px) | 13.43% (137 px) |
| Toolbar leading controls x196 y24, 128 × 38 | 17.50% (851 px) | 13.94% (678 px) |
| Toolbar x196 y24, 1007 × 38 | 4.02% (1,538 px) | 3.57% (1,365 px) |
| Sidebar seam x192 y62, 10 × 554 | 14.06% (779 px) | 13.54% (750 px) |
| Sidebar x0 y24, 196 × 592 | 14.68% (17,031 px) | 14.65% (17,002 px) |
| Whole frame 1203 × 616 | 10.39% (77,018 px) | 10.37% (76,816 px) |

Columns (`9.92%`) and sidebar-top (`15.52%`) stayed identical. Remaining differences are different channel/message/attachment data, unmapped colored strips above column headers, the pictured but locally missing `Search Chat` and `Multi-view` sidebar rows, and the retained `Exit multi-view` button. The global-search follow-up owns those missing rows; they are not evidence-limited states.

### Europa composer frame (`web/gotham/chat-europa.css`)

Scanning `0:02`, `0:06`, `0:25` and `0:40` of the official Europa Chat demo showed the room composer consistently spanning `x = 296..1640` and `y = 893..939` (`47 px` high, `22 px` side insets, `12 px` bottom inset, `#101116` interior fill), whereas our Europa override used `padding: 8px 20px 16px` and inherited `min-height: 40px` and `#0d1015` fill (`x = 294..1641`, `y = 896..935`). Scoping `.gx-ch-europa .gx-ch-room > .gx-ch-composer` to `padding: 8px 21px 12px 22px` and its textarea to `min-height: 47px`, `padding-top: 13px`, `padding-bottom: 14px`, `background: #101116` aligns all four frame edges without changing the Thread composer or default/Multi-view modes. An action-button `bottom: 11px` trial added 4 mismatched pixels (`137,524` vs `137,520`) and was reverted.

Paired comparison (`europa_window.png` at 0:06, 1662 × 952, bundled Source Sans Pro, threshold 0.1):

| Surface (native pixels) | Before | After |
| --- | ---: | ---: |
| Composer box x290 y888, 1356 × 58 | 10.26% (8,069 px) | 6.67% (5,245 px) |
| Composer band x274 y880, 1388 × 72 | 9.52% (9,511 px) | 6.69% (6,687 px) |
| Whole frame 1662 × 952 | 8.87% (140,344 px) | 8.69% (137,520 px) |

Default G-Cloud 14 single-room whole frame (`1094 × 667`) re-checked unchanged at `27.45%` (`200,308 px`). Remaining unsupported surfaces (collapsed sidebar, Channel details panel, Thread panel, Edit/View/Window popovers, narrow viewports) remain functional and evidence-limited (`N/A` visual comparison) because no public same-state captures exist. Strict 1:1 whole-frame parity is not claimed.

### Short and narrow frame containment

A mounted Chromium audit found the Pinned messages popover's fixed 340 px width ran 20 px past a 320 px viewport, while the Channel actions menu ran from y90 to y377 in a 320 × 200 viewport. At 320 px the Multi-view heading also wrapped to 66 px inside a 50 px toolbar. Pinned content now caps width and height to the viewport; the channel menu caps its height and scrolls; their Blueprint popovers can flip and move inside the viewport. The narrow Multi-view toolbar grows to contain wrapped controls. The mounted regression checks both popovers with 12 pinned messages, scrolls to and activates the last pin and the final channel action, and checks toolbar child bounds at 320, 480 and 600 px. The frame, overlay and comparator tests pass 5 tests with 164 assertions through the limiter. No public narrow or open-menu capture exists, so pixelmatch before and after is N/A; this is containment, not a footage match.

The open message search field also shrank to 32 px at a 320 px viewport with the sidebar present. On narrow screens, the toolbar now gives the search field the title's space while search is open, increasing the measured field to 73 px at 320 px and 201 px at 480 px. The desktop field remains 200 px with the title visible. The mounted regression verifies that search filters the transcript and Escape restores the title and focus to the search button. There is no public capture of this open search state, so before/after pixelmatch is N/A.

A 320 × 500 local error-state audit found that a failed message GET rendered the `Could not load messages` Callout at x136..344, past the viewport edge, because its inherited 24 px margins combined with an unconstrained block width inside a 208 px room. The Callout now uses `width: auto` and wraps within the transcript; the mounted regression checks the alert and Try again control remain inside x112..320. Empty channels, archived channels, Thread, emoji picker and mention popup also stayed in their frames in the mounted audit. No public error or narrow-state capture exists, so pixelmatch is N/A.

The global channel-load failure also exceeded the viewport (x24..344 at 320 px), so its dedicated Callout now uses the same auto-width containment and still retries successfully. The message context menu was 266 px high at 320 × 200; its scrollable height and More actions placement are now bounded, with the last Delete message action reachable. At the same viewport, the settled Share dialog previously extended to y268 and its footer controls to y247. A short-height-only layout now keeps the dialog at y8..192, leaves the footer visible and scrolls the body. The source shows a 550 × 394 desktop Share dialog, not these short-frame states, so before/after pixelmatch is N/A. Focused Chromium tests cover failure recovery, message-menu action reachability and Share text entry/cancel.

### Rejected Multi-view seam trial

A fresh xref107 comparison reproduced the retained whole-frame score at 10.3659%. A 4 CSS px hard sidebar shadow at `#292b33` reduced the registered x192/y62, 12 × 554 seam crop from 11.72% to 3.61%, columns from 9.9178% to 9.8210%, and whole frame to 10.2930%. However, the native edge is a textured pair of light lines, not evidence of a hard shadow. Independent review found that this painted over JPEG edge pixels and introduced a stacking context without establishing real layout structure; the sidebar crop itself slightly worsened from 14.6529% to 14.6537%. The CSS and exact-shadow test were reverted. Retained scores remain 10.3659% whole and 3.5671% toolbar, not the trial values.

### Compact directory-picker fix

At 320 × 200, Manage members itself scrolls and Save members remains reachable. Before `eb0cf3cf4`, both shared directory pickers from `web/gotham/ui.tsx` overflowed vertically when populated:

- In Manage members, `UsersInput` with 12 directory entries and seven selected members placed its popup at y−72..86 at 320 × 200, leaving the first two options outside the viewport on a non-scrolling 158 px listbox (320 × 500 and 1094 × 667 were contained).
- In the sidebar's New direct message input, `UserPicker` with 10 directory entries placed its popup at y−68..240 at 320 × 500 and y−132..176 at 320 × 200 (sidebar width itself stayed contained at 111 px).

`UserPicker` and `UsersInput` now accept optional popover props while keeping their existing defaults for every other app. Chat passes a dedicated `.gx-ch-directory-popover` class, viewport flip and overflow modifiers, and the listbox becomes scrollable within the viewport. The mounted regression selects the first person at 320 × 200 in New direct message, then in Manage members selects another person and verifies that Save members sends the updated member list. The pickers have no public matching state, so the visual comparison is N/A.

### Final verification

The frame and overlay Chromium fixtures now serve and explicitly verify bundled Source Sans Pro weights 400, 600 and 700, matching the image comparator rather than relying on fallback fonts. The comparator preloads the font bytes and fails immediately with an actionable message when the ignored bundle corpus is absent. The focused frame, overlay, comparator and safe-output suite passes 5 tests with 189 assertions; the subsequent directory regression passes 1 test with 6 assertions. The same suite passes after a detached sequential merge of all four Chat owners' current changes; the temporary worktree was removed. A final independent review of the retained frame changes and evidence claims reported no actionable findings. These checks establish local correctness, not 1:1 matching for unavailable public states.

## Round 24 default channel-row spacing

Re-extracted xref86 from the public May 2024 G-Cloud14 service definition linked in the detail note, at its native 1094 × 667 size. A renewed public video search returned the already-reviewed defense and ivory investigations, a Maven demonstration and Foundry material, not an additional standalone Chat frame. No additional video was downloaded.

The source selected row starts at y206 and ends at y236. The local row started at y206 but ended at y240. The preceding public channel label was two pixels too high. Default-only section-header bottom spacing of 4px and a 30px row height move the first row from y172 to y176 while preserving the selected row's y206 origin. The Channels heading itself does not move. Europa and Multi-view selectors are excluded; no selection colors, panel widths or event handlers change.

The comparison uses two matching channel labels, Public Update Channel and Private Update Channel, with the latter selected, bundled Source Sans Pro and no messages. It uses the production frame comparator rendering path with that fixture substituted, native viewport and pixelmatch threshold 0.1. This is not numerically interchangeable with the older generic three-channel fixture. Both sides use the current intentionally enlarged message typography, not the older detail fixture.

| Fixed reference-space surface | Before | After |
| --- | --- | --- |
| Both rows, x0/y170, 274 × 76 | 11.6452% (2425 px) | 7.4433% (1550 px) |
| Public row, x0/y176, 274 × 30 | 12.4453% | 9.9270% |
| Selected private row, x0/y206, 274 × 30 | 7.6277% | 8.4915% |
| Sidebar, x0/y52, 274 × 615 | 7.7544% | 7.2844% |
| Whole frame, matching two-channel fixture | 25.5591% | 25.4505% |

The selected-row glyph crop worsens because centering its label in the corrected 30px box shifts rasterization; its observed fill boundary is now correct. The change is retained on direct edge measurements and the aggregate row-region improvement, not a claim that every glyph improves. Diff images were inspected. Popovers, Details, Thread and collapsed/narrow states still have no paired public capture and remain N/A; the unchanged source and state inventory above still applies. Full-frame strict parity is not established.

Verification: a new mounted Chromium test checks both exact row origins/heights and stable height on hover. It passes with the change (2 assertions), fails on the unmodified CSS with y172/34px instead of y176/30px, and passes again in the combined run. The final combined run passed this test, Europa frame, compact directory pickers and safe-output checks (4 pass, 116 assertions); the longer default frame, overlay and comparator tests timed out under severe shared-host load, so the full suite is not reported green. The production comparator completed both before/after screenshots before saturation. An isolated live server on port 8928 successfully created the two rooms and read them back through authenticated PostgreSQL-backed endpoints; the live browser capture timed out waiting for channel rows and is not claimed as a screenshot verification. Biome applied no changes and reported four existing CSS specificity warnings.

### Round 24 isolated follow-up

After the combined timeout, the isolated production-font comparator passed through the limiter (1 test, 23 assertions). The overlay retry still timed out after 7 assertions and the default frame retry after 36 assertions under host load around 450; neither reported a failed geometry assertion before timeout. These do not supersede the earlier passing exact-row regression. Renewed public searches for Chat Multi-view channels and developer-deskside collaboration returned general product explanations, the previously reviewed defense demo and unrelated material, not a paired open-state source. No new frame modification is supported by those results. A subsequent isolated run passed the exact-row and Europa tests together (2 tests, 29 assertions); the latest default-frame retry reached 79 assertions without a geometry failure before timing out. The overlay retry reached 12 assertions before its timeout.

Independent static review found that the first row-height selector also shrank default Favorites rows, although the heading-spacing correction already excluded Favorites. The 30px height is now scoped to non-Favorites sections, preserving the previous 34px Favorites rows and their aggregate placement. A mounted reload with an actual favorite checks 34px idle/hover Favorites and 30px regular rows; the expanded exact-row regression passes 5 assertions. The two-channel source fixture has no Favorites, so its measured before/after values are unchanged. No public default Favorites frame exists; this preserves adjacent established styling rather than claiming a new footage match.

### Independent Europa palette review

The independent reviewer re-extracted the official 0:06 video frame at y128 (1662 × 952) and reproduced an 8.71027% whole-frame baseline. I reopened that extracted frame. A flat room-header interior samples #16171c in the video, distinct from the #101116 transcript; our Europa header uses #101116. At the normal pixelmatch threshold 0.1 both fills compare at 0% in an empty registered interior, although the difference is detectable at 0.01. The requested CSS-injected trial did not finish because its scratch comparator rejected an output filename before injection; no after score exists. No palette change was retained and no improvement is claimed. The source/local header divider registration differs, so these interior samples do not justify moving the header. This palette discrepancy remains documented rather than fitting unregistered boundaries.

The interrupted fill-only trial was subsequently completed with `page.addStyleTag`, without editing production CSS. Both captures use the same fresh 0:06 extraction, three generic rooms, loaded fonts and 1662 × 952 viewport. The fixed room-header rectangle x274/y55, 1388 × 46 improves slightly from 20.5222% to 20.4298%, while the whole frame worsens from 8.71027% (137816 pixels) to 8.78972% (139073 pixels). The shared flat interior x700/y73, 720 × 27 stays 0.00% at threshold 0.1 on both sides. The diff image was inspected. Because the registered whole result worsens and the flat palette difference is already within normal comparison tolerance, the trial is rejected; existing header geometry and fill remain unchanged.

## Round 25 default sidebar frame

The G-Cloud 14 page 8 image (`xref 86`, 1094 × 667) shows a dark horizontal divider at y97 under the Chat caption. The search field starts at approximately x8/y113 and ends near x259. In the local frame the divider was missing, and the search field started at x8/y102 and extended to x262.5. Its bright idle outline also differed from the dark edge in the still.

The default frame now draws a 1 px divider within the existing 46 px sidebar header. The search field moves to x8/y113 with a width of 250.5 px and keeps its 26 px height. The margin change preserves the vertical space reserved for search, so channel rows still start at y176 and y206. Only the idle outline changes; the focused field keeps its Blueprint styling. Europa and Multi-view are excluded from these rules.

The paired Chromium comparison used the native viewport, bundled Source Sans Pro, two matching channel names with the private channel selected, no messages, and pixelmatch threshold 0.1. The after capture used CSS injection with the retained declarations; the production comparator subsequently confirmed the checked-in styling in its separate generic fixture.

| Fixed reference-space surface | Before | After |
| --- | ---: | ---: |
| Upper sidebar band, x0/y94, 272 × 52 | 6.4197% | 1.9019% |
| Search crop, x0/y109, 274 × 32 | 7.1966% | 2.8969% |
| Chat header, x0/y52, 274 × 46 | 1.4757% | 1.4757% |
| Both channel rows, x0/y170, 274 × 76 | 7.5010% | 7.5010% |
| Sidebar, x0/y52, 272 × 615 | 7.3135% | 6.9315% |
| Whole 1094 × 667 | 25.6140% | 25.5265% |

The divider is within the standard threshold even when missing. At threshold 0.05, its separate diagnostic crop at x0/y95 (272 × 5) moves from 269 to 5 mismatched pixels (19.78% to 0.37%). The registered search crop still differs in glyphs and field details. The whole frame still differs in desktop chrome, content and populated controls. A margin-only trial at y113 actually worsened the search crop to 8.9074%, because the bright outline was then registered against the reference's dark one.

The production comparator's three-channel generic fixture scored 27.2509% whole for the G-Cloud 14 still, 10.3745% whole for G-Cloud 15 page 16 (`xref 107`, native 1203 × 616 at DPR 0.75), and 8.7103% whole for Europa at 0:06 (1662 × 952 crop from y128). The G-Cloud 15 toolbar was 3.5671% and the columns 9.9178%. These are current checkpoints, not paired deltas. Side-by-side and diff outputs were inspected. The renewed public search did not identify a comparable new Chat image, and `yt-dlp` was unavailable in this environment. Collapsed, Details, Thread, narrow and open-menu states remain without paired public references.

Verification: the exact sidebar regression failed before the fix at y102 and passed afterward with nine assertions. The search glyph, Europa, directory, compact overlay and comparator checks also passed. The longer default/Multi-view frame case passed in isolation with 93 assertions after a shared-host timeout in the combined run. A separate Chromium check against the isolated local PostgreSQL-backed server on port 8928 confirmed the search bounds, divider, panel seam x832 and 30 px channel rows. No live screenshot score is claimed.

### Three-room Multi-view layout

A second inspection of G-Cloud 15 page 16, Figure 5 (`xref 107`), confirmed that the room at left spans the full height and the two rooms at right are stacked. The left room and the right stack meet near x612; the lower room begins near y337. This is a pane arrangement, not the sidebar seam or a change in room-header height. The previous equal-width row put separators near x531 and x867 and had no horizontal split.

At the native 1604 × 822 CSS viewport and 0.75 device scale, the new three-room grid places the right stack at x612 and the lower room at y337 in image coordinates. It is limited to exactly three rooms above 900 px wide and at least 520 px tall. The still does not establish configurable split ratios, resizing gestures, or layouts for other room counts. The existing strip remains for other counts and compact views. No classification banners were added because the still does not establish how their values map to local channel data.

| Fixed native surface, production comparator | Before | After |
| --- | ---: | ---: |
| Whole 1203 × 616 | 10.3745% | 10.5223% |
| Room area, x196/y62, 1007 × 554 | 9.9178% | 10.1140% |
| Toolbar, x196/y24, 1007 × 38 | 3.5671% | 3.5671% |
| Sidebar, x0/y24, 196 × 592 | 14.6529% | 14.6529% |

Both captures used the same generic three-channel empty-message fixture, bundled fonts and threshold 0.1. The measured pane boundaries now agree, but the full-image score worsens: the stacked pane moves our different headers and composers, while the reference has populated transcripts and room banners that the fixture lacks. The change is retained for the observed layout, not as a pixelmatch improvement. The mounted Chromium regression failed before the change at the first room split and passed afterward with 14 assertions, including the two-room, four-room and narrow strip cases.

### Forced-colors frame input borders

Under `forced-colors: active`, Chromium strips `box-shadow`, leaving `.gx-ch-search .bp6-input`, `.gx-ch-filter .bp6-input`, and `.gx-ch-input textarea.bp6-input` with `0px` borders while structural dividers (`.gx-ch-menubar`, `.gx-ch-side`, `.gx-ch-side-head`, `.gx-ch-head`, `.gx-ch-panel`, `.gx-ch-panel-head`) already retained real `1px` borders. A scoped `@media (forced-colors: active)` block in `web/gotham/chat.css` now sets `border: 1px solid CanvasText` on those three inputs and `border-color: Highlight` on `:focus`, and a matching block in `web/gotham/chat-share.css` sets `1px solid CanvasText` on `.gx-ch-share`, its `.bp6-dialog-header` bottom border, and its optional message textarea (`Highlight` on `:focus`), with zero normal-mode change. `server/test/gotham-chat-frame-forced-colors.test.ts` failed before each change (`0px` borders) and passed afterward (1 pass, 13 assertions). No public forced-colors Chat frame exists, so before/after pixelmatch is N/A.

### Compact 240 px Multi-view toolbar wrap

At `240 × 400`, `.gx-ch-multi-toolbar` kept its single horizontal row inside a 128 px room pane, pushing `Exit multi-view` to `x = 248` (`main.scrollWidth = 253`). Adding `@media (max-width: 280px)` wrapping on `.gx-ch-multi-toolbar` in `web/gotham/chat-multiview.css` keeps `Exit multi-view` inside 240 px with zero horizontal overflow while leaving viewports above 280 px unchanged. `server/test/gotham-chat-multiview-frame.test.ts` failed before (`Received: 253`) and passed afterward (1 pass, 16 assertions). No public narrow Multi-view capture exists, so before/after pixelmatch is N/A.

### Final scoped revalidation

A later detached composition (frame `948de956c`, detail `539bec5b4`, states `c854a6ad9`, flows `b024e0ef2`) merged cleanly. Six of seven frame and search cases passed in the combined run; the Search Chat activation case hit the 60-second limit while waiting for the room after clicking a result. The unchanged search suite then passed both cases in isolation on that composition (25 assertions). The combined run is not reported as green. Both temporary worktrees were removed.

An independent read-only review of these measurements and the three Chat stylesheets found no further source-backed frame-only correction. The visible Multi-view classification strips and trailing Search Chat glyph remain structural unknowns: the still does not establish their data mapping or behavior. These are distinct from states that have no comparable public frame, and the measured pictured crops still exceed the 2% threshold.

Two independent runs of the default comparator against a synthetic 1094 × 667 image produced the same mismatch count. Only three RGB pixels differed between the two rendered captures, all in the app bar at x910–911/y5–6; the composer pixels were identical. This checks repeatability, not product parity. Larger out-of-crop differences in an earlier browser-injected trial cannot be attributed to the composer rule alone.

The final complete owned frame/comparator run at `509771bb1` passed all eight files together through `slot.sh --timeout 60000`: **16 tests, 277 assertions, zero failures**. This includes every default/Europa/Multi-view frame case, all six overlay surfaces, directory pickers, forced-colors inputs/Share dialog, Search Chat, and safe native comparator outputs. The independent search endpoint suite also passed 3 tests and 17 assertions. A separate mounted long-label probe at 320 × 400, 240 × 400, and 320 × 200 found zero horizontal overflow in the Search Chat sidebar; the 200 px-tall results list retains internal scrolling. These are local correctness checks, not native whole-frame parity.

The final detached composition (frame `c270b2beb`, detail `c18553408`, states `0babf2409`, flows `b024e0ef2`) merged all four owners sequentially with no conflicts. The search glyph, Search Chat/forced-colors navigation, three-pane/compact Exit and forced-colors input/Share cases passed together: **5 tests, 53 assertions**. The temporary worktree was removed and sibling branches were not changed.

A detached four-owner composition (frame `2f14e2f53`, detail `27e626824`, states `9f48b836d`, flows `b024e0ef2`) merged sequentially without source conflicts. The default search glyph and three-pane/compact Exit tests passed together; the forced-colors case timed out at 60 seconds, then passed alone with 13 assertions. The temporary worktree was removed. No sibling branch was changed.

At `2e9339138`, the native three-pane/compact pointer-exit regression, forced-colors input/Share dialog regression, and safe comparator-output test passed together through `slot.sh`: **3 tests, 42 assertions**. The fixture still lacks the native room content and classification bands; these passing local checks do not supersede the documented whole-frame mismatch. At that checkpoint, the directly pictured `Search Chat` and Multi-view navigation rows were still missing. See the integrated comparison below for their current status.

## Reproducing measurements

The comparator accepts an externally extracted PNG and does not download or commit imagery:

```sh
bun scripts/gotham/chat-frame-diff.ts /tmp/chat-reference.png /tmp/chat-comparison single
bun scripts/gotham/chat-frame-diff.ts /tmp/multiview-reference.png /tmp/chat-multi-comparison multi 0.75
bun scripts/gotham/chat-frame-diff.ts /tmp/europa-window.png /tmp/chat-europa-comparison europa
```

It uses the reference's exact output dimensions, bundled Source Sans Pro, a three-channel empty-message fixture, and pixelmatch threshold 0.1. An optional fourth argument sets device scale. At 0.75, a 1203 × 616 reference is rendered from a 1604 × 822 CSS viewport, clipped to the reference pixel rectangle. Outputs include render, side-by-side, overlay, diff and a JSON score. The comparator requires all three declared font weights to load before capture. For the 1203 × 616 Multi-view reference at scale 0.75, `result.json` includes independently compared native crops for the toolbar, leading controls, sidebar, sidebar top, `search-chat` (x0/y24, 196 × 40), `search-joined-channels` (x0/y64, 196 × 32), `multi-view-location` (x0/y96, 196 × 32), `sidebar-header` (x0/y24, 196 × 104), `sidebar-list` (x0/y128, 196 × 488) and room columns. It refuses existing outputs and reference aliases, including hardlinks and symlinks; use an empty scratch output directory for each run. Synthetic smoke runs verified both modes; synthetic scores are not footage comparisons. Historical rows above used the stated earlier fixtures, so do not compare them directly to a new fixture without reproducing both sides.

## Gaps found and changes made

| Gap | Before | After |
| --- | --- | --- |
| Default right panel | Closed in the previous pass after reading the full PDF page | Open on `files` (“Shared Files”), matching the 1094 × 667 embedded image |
| Channel sidebar width | 30% in the previous pass | 25% (`273.5 px` at 1094 px), matching the reference boundary near `x = 274` |
| Local menu bar height and background | 24 px, starting the main columns at `y = 56` | 20 px on `#2c333b`, starting the main columns at `y = 52` |
| Channel sidebar background | `#22262e` | `#2a343f`, sampled from the reference sidebar |
| Room and Shared Files header heights | 52 px after the previous pass | 46 px; their divider aligns with the reference near `y = 97` |
| Shared Files panel borders | Low contrast; header without separator | Vertical and header borders sampled from the embedded reference |
| Sidebar Chat header | 18 px title, 12 px inset, 52 px container | 14 px title, 8 px inset, 46 px container, measured at native scale |
| Room toolbar controls | 30 px-wide controls with 30 px height | 20 px-wide controls with 28 px height; native spacing supports this compact density |
| Multi-view | Not available | Opt-in multi-column channel view with live messages, attachments and per-channel composer; exact entry and selection behavior is inferred |
| Multi-view day separators | Missing between dated message groups | Render a date separator per room and date; G-Cloud 15 shows a Today label, though exact appearance remains partial |
| Europa demo frame | G-Cloud 14 proportions and default Shared Files panel | Optional `appearance=europa` variant uses the 274 px dark sidebar, `#101116` room and no default right panel. Entering Multi-view temporarily suspends the Europa CSS class; exiting restores it |
| Europa header-registration trial | Current optional frame | Artificial 2 px menubar, 30 px room pad and 64 px headers scored 9.33% versus 9.44%, but conflated shell/classification rows with Chat content; rejected rather than overfitted |
| Europa sidebar seam trial | Hard sidebar edge, 12 × 820 crop at x268/y120: 9.98% | A 3 px sampled gradient scored 1.72% locally and full image 9.39% versus 9.44%, but copied a feather that varies across source frames. Rejected as video-compression overfit, not a product border |
| Multi-view compact shell trial | Shared 32 px app bar | App-scoped 24 px bar worsened full mismatch from 12.93% to 13.10%; rejected because the 24 image pixels are consistent with raster scaling and shared controls need 30 px minimum |

`server/test/gotham-chat-frame.test.ts` verifies the rendered 1094 × 667 frame geometry, the 52 px top offset, 46 px room and panel header heights, the `#2a343f` sidebar background, closing and reopening the Shared Files panel, and independent per-room day grouping in Multi-view. It also tests Details/Thread against the same panel boundary and header geometry, collapses and reopens the sidebar, and opens/dismisses all three Blueprint local menus. These unsupported visual states follow the adjacent referenced Shared Files panel and default buttons; absent native frames mean no public pixelmatch percentage is available. The sidebar Chat header meets the 2% threshold. Other populated crops remain partial and must not be described as matched.

## Round 25 Search Chat and Multi-view row (xref 107)

The Multi-view sidebar now stacks `Search Chat` (y24..75), `Search joined channels...` with the plus button (y75..118) and a `Multi-view` location row with a blue left border and `#39414d` fill, matching the order and the pictured vertical bands of G-Cloud 15 page 16 Figure 5 (`xref 107`, sha256 `540a6918...`, 1203 x 616, DPR 0.75). Search Chat calls `GET /gotham/api/chat/search` and shows a results region in place of the room list.

Registered crops, comparator `scripts/gotham/chat-frame-diff.ts ... multi 0.75`, threshold 0.1:

| Crop | Before | After |
| --- | --- | --- |
| Search Chat row, x0 y24 196 x 40 | 14.77% | 13.60% |
| Search joined channels row, x0 y64 196 x 32 | 40.23% | 15.05% |
| Multi-view row, x0 y96 196 x 32 | 31.89% | 20.04% |
| Sidebar header block, x0 y24 196 x 104 | 27.95% | 16.03% |
| Whole sidebar 196 x 592 | 14.65% | 18.18% |
| Whole figure | 10.52% | 11.07% |

A fresh native replay after integrating `6bae309a5` and `ebfceaee3` reproduced 11.0754% for the whole figure and 18.1855% for the sidebar. The toolbar stayed at 3.5671% and the room area at 10.1140%. The integrated search and three-pane browser regressions passed together (2 tests, 31 assertions), and the search endpoint tests passed (3 tests, 17 assertions), including non-member visibility checks.

The header block improves but the whole sidebar and figure worsen: the reference's lower channel list differs (different channels, colored strips) and now sits lower in our sidebar. Not strict parity. Trials: row heights 44/32/31 px worsened nav and header block (35.20% header block with the compact variant), reverted to 43 and 40 px.

Follow-up `cabb14f62` adds a 13 CSS px top inset to the Multi-view list. It places the section heading near native y146; the first nonfavorite room row in the mounted fixture still starts at native y161, so this is not first-room alignment. The follow-up's lower-list crop (x0/y128, 196 × 488) moved from 11.78% to 18.75% against the differently populated reference, and the whole figure from 11.07% to 11.09%. The focused regression (`5640462fe`) passed with 17 assertions, including the scoped inset and the heading's offset from the Multi-view row. Single-room padding is unchanged.
The public still shows the resting Search Chat field, not its empty, loading, no-results, error or populated results states. It also does not show forced colors. The follow-up adds keyboard entry into results, returns focus to the composer when opening a hit, and preserves the Multi-view location edge in forced colors. The mounted search-frame suite passed both cases (20 assertions). Before/after product comparisons for these states are N/A.
The header block improves but the whole sidebar and figure worsen: the reference's lower channel list differs (different channels, colored strips) and now sits lower in our sidebar. Not strict parity. Trials: row heights 44/32/31 px worsened nav and header block (35.20% header block with the compact variant), reverted to 43 and 40 px.

Follow-up: a 13 px top inset on the Multi-view room list puts the first text band (the Channels section heading in the generic fixture) at y146, where the reference's first text band sits; the first room row lands at y161-168, so first room row parity is not claimed (bands at 146, 168/171, 194/197, 219/221 against the reference's 25 px pitch). Lower list crop x0 y128 196 x 488 moves 11.78% to 18.75% and the whole figure 11.07% to 11.09%, because the reference list holds about 12 channels and our fixture three; that crop is content-bound, not layout-bound. Kept for the measured row alignment.

Search Chat states (empty, loading, no results, error, results) and forced colors have no public reference frame; before/after pixel rows are N/A. They are covered by `server/test/gotham-chat-search-frame.test.ts`.

Multi-view row text inset (`80427f672`): the native icon sits at x28..39 and label at x47+, ours at x13 and x30; moving the icon to a 34 px left padding with an 11 px gap moves the 196 × 32 row crop 20.04% to 18.77%, header block 16.03% to 15.63%, whole figure 11.09% to 11.08%. The native Search Chat row also shows a centered label (x65..130) and a right-hand glyph at x173..183 whose purpose the still does not establish; not reproduced, so that row stays at 13.60%. The integrated search-frame and three-pane Multi-view tests passed together (3 tests, 37 assertions).

Rejected G-Cloud 14 idle composer border trial: lightening the default idle composer border from `#3a3f47` to `#485055` did not improve the registered top/bottom edge crops (`16.64% -> 16.54%` top, `16.54% -> 16.57%` bottom) and was not retained. A follow-up bottom-padding trial (`7px` to `8px`) moved the actual border from y620/y659 to y619/y658. The reference has its top peak at y620 and its JPEG-spread lower edge at y658..659, so moving both edges was wrong: the composer band worsened from 7.5714% to 11.0714% and top strip from 16.6356% to 49.5345%. A 39px minimum-height trial with reduced top padding also worsened the band to 11.2078%. All trials were browser-injected only; production insets and field height remain unchanged.
The Search Chat placeholder is now centered while empty (native label x65..130 in a 196 px sidebar); typed text stays left-aligned. Reproducing on `4bf184ad5` via `scripts/gotham/chat-frame-diff.ts ... multi 0.75` (three generic channels, no messages, bundled Source Sans Pro, threshold 0.1) gives `search-chat` **13.0995%**, `search-joined-channels` **15.0510%**, `multi-view-location` **18.7659%**, `sidebar-header` **15.4435%**, `sidebar-list` **18.7646%**, full sidebar **18.1821%**, toolbar **3.5671%**, room columns **10.1140%**, and whole figure **11.0749%**. The native right-hand glyph at x173..183 is not reproduced. Enter opens the top search result while composition Enter leaves the search intact. The integrated search-frame regression passed both cases with 25 assertions, and `scripts/gotham/chat-frame-diff.test.ts` passed with 34 assertions.
Multi-view row text inset: the native icon sits at x28..39 and label at x47+, ours at x13 and x30; moving the icon to a 34 px left padding with an 11 px gap moves the 196 x 32 row crop 20.04% to 18.77%, header block 16.03% to 15.63%, whole figure 11.09% to 11.08%. The native Search Chat row also shows a centered label (x65..130) and a right-hand glyph at x173..183 whose purpose the still does not establish; not reproduced, so that row stays at 13.60%.

Search Chat placeholder is centered while empty (native label x65..130 in a 196 px sidebar) and typed text stays left-aligned. Search Chat crop 13.60% to 13.10%, header block 15.63% to 15.44%, whole figure 11.08% to 11.07%. The native right-hand glyph at x173..183 is not reproduced.

## Round 26 integrated frame revalidation

Re-extracted the three public references into temporary scratch:

- G-Cloud 14 page 8 (`xref 86`, 1094 × 667, JPEG stream SHA-256 prefix `5b342f2600f499d4`)
- G-Cloud 15 page 16 Figure 5 (`xref 107`, 1203 × 616, JPEG stream SHA-256 prefix `540a6918bcdfab2f`, rendered at DPR 0.75 from 1604 × 822)
- Official Europa Chat demo (`Chat_demo_paraguay_220519_C.mp4`, 0:06 frame cropped at `y = 128` to 1662 × 952)

Renewed `yt-dlp` searches (`palantir gotham chat demo`, `palantir chat AIPCon DevCon`, `palantir developer deskside chat`, `palantir gotham product walkthrough chat`) returned the previously reviewed Gotham defense, ivory investigation, Maven and Foundry/AIP overview videos, with no new standalone Chat screen capture.

Running `scripts/gotham/chat-frame-diff.ts` on the integrated codebase (bundled Source Sans Pro 400/600/700, three generic channels, no messages, Pixelmatch threshold 0.1) produced the following baseline and after checkpoints (no runtime CSS or TSX changed, so before and after are identical):

| Reference / crop | Before | After | Status |
| --- | ---: | ---: | --- |
| G-Cloud 14 whole frame (1094 × 667) | 27.2370% (198,748 px) | 27.2370% (198,748 px) | Partial; separate crop diagnostics below |
| G-Cloud 14 sidebar Chat header (x0/y52, 272 × 46) | 1.4946% (187 px) | 1.4946% (187 px) | Matched (<2%) |
| G-Cloud 14 upper sidebar band (x0/y94, 272 × 52) | 1.9019% (269 px) | 1.9019% (269 px) | Matched (<2%) |
| G-Cloud 14 sidebar search crop (x0/y109, 272 × 32) | 2.9412% (256 px) | 2.9412% (256 px) | Partial (>2%); glyph/input rasterization |
| G-Cloud 14 sidebar seam (x267/y98, 12 × 562) | 4.7005% (317 px) | 4.7005% (317 px) | Partial (>2%); row/intro intersection |
| G-Cloud 14 Shared Files seam (x829/y52, 6 × 615) | 4.4715% (165 px) | 4.4715% (165 px) | Partial (>2%); the isolated divider at x832/y98..612 is 0.0000% (0/515 px) at threshold 0.1; the adjacent room-side strip x829..831 over those same rows is 9.7735% (151/1545 px). No divider change retained |
| G-Cloud 14 composer band (x272/y612, 560 × 55) | 7.5714% (2,332 px) | 7.5714% (2,332 px) | Partial (>2%); placeholder and trailing action glyphs |
| G-Cloud 15 Multi-view whole frame (1203 × 616 at 0.75) | 11.0662% (82,006 px) | 11.0662% (82,006 px) | Partial; populated messages, classification banners and channel list differ |
| G-Cloud 15 Multi-view toolbar (x196/y24, 1007 × 38) | 3.5671% (1,365 px) | 3.5671% (1,365 px) | Partial (>2%); trailing Exit button and glyph rasterization |
| G-Cloud 15 Multi-view sidebar header (x0/y24, 196 × 104) | 15.4435% (3,148 px) | 15.4435% (3,148 px) | Partial; unmapped trailing Search Chat glyph and JPEG text |
| G-Cloud 15 Multi-view columns (x196/y62, 1007 × 554) | 10.1140% (56,424 px) | 10.1140% (56,424 px) | Partial; populated rooms and classification strips (isolated 1 px seams: toolbar bottom rule x196/y61 1007 × 1 is 0.1986% / 2 px, right-stack horizontal split x612/y337 591 × 1 is 0.3384% / 2 px, sidebar seam x195/y62 1 × 554 is 0.3610% / 2 px) |
| Europa 0:06 frame crop (1662 × 952) | 8.7102% (137,815 px) | 8.7230% (138,018 px) | Partial; browser/classification chrome and populated transcript (component-registered 0:30 five-row sidebar `274 × 198` with the filmed channel names improves `14.2981% -> 11.9811%` after matching `.gx-ch-europa .gx-ch-row` height to `40px`) |
| Europa composer box (x290/y888, 1356 × 58) | 6.6693% (5,245 px) | 6.6693% (5,245 px) | Partial; placeholder and action icons |
| Collapsed sidebar, Details aside, Thread aside, local menus, narrow/short and forced-colors frames | N/A | N/A | Evidence-limited; no public same-state reference frame |

The default whole-frame mismatch is concentrated in areas that include different content. Independent fixed-crop comparisons on the same 1094 × 667 capture, with no runtime change, give:

| Fixed crop | Before | After |
| --- | ---: | ---: |
| Shell and menubar, x0/y0, 1094 × 52 | 47.2595% (26,885 px) | 47.2595% |
| Sidebar including search and channel list, x0/y52, 272 × 615 | 15.1961% (25,420 px) | 15.1961% |
| Room transcript interior, x272/y98, 560 × 514 | 37.5191% (107,995 px) | 37.5191% |
| Shared Files list, x832/y98, 262 × 569 | 21.8235% (32,534 px) | 21.8235% |

The transcript crop alone has differing pixels equivalent to 14.8000% of the viewport area. This is a diagnostic, not an additive decomposition of the whole-frame score: Pixelmatch's antialias detection can classify boundary pixels differently in an independent crop. The reference has populated messages and files, while the local frame fixture has none. The crop does not separate content differences from room styling and does not justify adjusting the already-aligned divider.

### Rejected Multi-view composer fill/inset trial

A scratch-only browser-injected trial lightened `.gx-ch-multi-room .gx-ch-input textarea.bp6-input` from `#0d1015` to `#17191f`/`#18181f` and tightened `.gx-ch-multi-room > .gx-ch-composer` padding from `7px 8px 10px` to `7px 4px 2px`. Although that lowered the coarse empty-fixture score (`11.0662% -> 10.7160%` whole, `5.56% -> 2.60%` bottom-right composer), pixel-row inspection of `xref 107` showed that the reference's top-right pane has no bottom composer box at `y = 293..336` (it is a scrolled transcript), the left pane's bottom band (`y = 580..608`) is a scrolled message/card rather than a composer, and the bottom-right pane's bottom band contains a red/orange avatar and text at `x = 626..640` with its bottom border clipped at `y = 615`. Lightening the composer fill reduced pixelmatch only by making our three composers blend into the `#1a1c22` transcript background where the reference shows transcript content. The trial was rejected and no CSS was changed.

All 8 owned frame and comparator test files (`server/test/gotham-chat-frame.test.ts`, `server/test/gotham-chat-multiview-frame.test.ts`, `server/test/gotham-chat-frame-overlays.test.ts`, `server/test/gotham-chat-frame-forced-colors.test.ts`, `server/test/gotham-chat-directory-frame.test.ts`, `server/test/gotham-chat-search-frame.test.ts`, `server/test/gotham-chat-frame-output.test.ts`, and `scripts/gotham/chat-frame-diff.test.ts`) passed together in a single `slot.sh --timeout 60000` run (**16 pass, 0 fail, 277 assertions**).

### Europa sidebar header divider in forced colors

In Europa appearance (`.gx-ch-europa .gx-ch-side-head`), the sidebar header separates from the body via `#202126` fill against the `#242830` sidebar because `.gx-ch:not(.gx-ch-europa, .gx-ch-multiview) .gx-ch-side-head` scopes the `1px` bottom border to the default appearance. Under `forced-colors: active`, backgrounds map to `Canvas` and `.gx-ch-europa .gx-ch-side-head` had a `0px` bottom border. A `@media (forced-colors: active)` block in `web/gotham/chat-europa.css` now sets `border-bottom: 1px solid CanvasText` on `.gx-ch-europa .gx-ch-side-head` with zero normal-mode change. `server/test/gotham-chat-frame-forced-colors.test.ts` failed before (`Received: "0px"`) and passes afterward (1 pass, 31 assertions, covering light and dark forced-color palettes, normal-mode `0px` restoration, and Multi-view toolbar, search, room header, and composer borders). No public forced-colors Europa frame exists, so before/after pixelmatch is N/A.

On the committed tree after the divider change, the eight-file rerun passed 15 of 16 cases (284 assertions reached). The long sidebar and Shared Files case exceeded its 60-second budget during the Multi-view portion. An isolated retry of that long case also encountered a tooltip intercepting the Exit multi-view click after pane reflow. An experimental fixture split was not retained. The earlier 16/16 run is the pre-fix baseline, not a post-fix full pass. The isolated loopback server on port 8928 returned HTTP 302 to authentication; the screenshot comparisons used the mounted Chromium fixture without signing in.

### Fixed frame crop presets

`scripts/gotham/chat-frame-regions.ts` now registers the seven default crops (`side-head`, `side-upper-band`, `side-search`, `side-seam`, `panel-seam`, `panel-divider`, `composer-band`), the thirteen Multi-view crops (including `toolbar-bottom-seam`, `right-stack-seam`, and `sidebar-seam`), and two Europa crops (`composer-band`, `composer-box`) at the exact coordinates in the Round 26 table. The existing ten Multi-view presets are unchanged. `chat-frame-diff.ts` emits these region scores automatically only for the matching native dimensions, mode and scale; unsupported registrations emit no named regions. This makes the measurements reproducible without manual crop scripts or committed imagery. The focused preset test, the full comparator subprocess case, and the existing output-safety test all pass via `slot.sh` (3 tests, 57 assertions across `scripts/gotham/chat-frame-diff.test.ts` and `server/test/gotham-chat-frame-output.test.ts`).

A later detached merge with the Chat states tooltip fix (`1d4a6e075`) passed the focused three-room Multi-view geometry and forced-colors frame tests together (2 tests, 43 assertions). The original, unsplit sidebar and Shared Files case then passed separately on the same frame and states revisions (1 test, 94 assertions), including the websocket-driven pane reflow and Exit click. This isolated run took 132 seconds despite the requested 60-second limiter argument, so it does not establish that the case fits that budget. The states owner's separate pointer regression also covers tooltip interception directly.

The subsequent four-owner detached composition (frame `289536464`, detail `4fd044bc1`, states `3d92cf956`, flows `529ad4e9b`) merged sequentially without conflicts. Five of seven focused cases passed, including three-room layout, dual-palette frame borders, location edge, preset registration and output safety (126 assertions reached). The native comparator subprocess and Search Chat hit-opening case reached their 60-second budgets; no assertion failure occurred before their timeouts. This is not a complete passing batch. A detached follow-up passed the comparator in 57 seconds. Search Chat reached the keyboard result-opening path on both follow-up runs; one run reached the target message and then exceeded the budget while re-entering Multi-view for the pointer check. The Search Chat case is not counted as a composed pass. Splitting `server/test/gotham-chat-search-frame.test.ts` into separate geometry/search-state and keyboard/pointer-activation cases with every assertion retained then passed all 3 cases (25 assertions) via `slot.sh --timeout 60000` on this branch, and in a follow-up four-owner detached run the keyboard/pointer-activation case (`Search Chat opens real hits via keyboard and pointer`) passed in 56.1 seconds alongside the forced-colors location edge, three-room Multi-view geometry and output-safety checks, while the first search-state case and the combined forced-colors case hit the 60-second limit under shared host load; an isolated rerun on the same four-owner composition then passed the first search-state case (`Multi-view sidebar stacks Search Chat, Search joined channels and the Multi-view row`, 18 assertions, 42.0 seconds). The temporary worktrees were removed.

The final eight-file rerun after the search split passed 14 of 18 cases (278 assertions reached). All three Search Chat cases and the dual-palette frame-border case passed. The comparator subprocess, compact directory fixture, original long frame case and combined load/retry case exceeded 60 seconds; a subsequent two-file rerun passed the compact directory fixture (29.6 seconds) and combined load/retry case (55.0 seconds, 2 tests, 13 assertions), and an isolated rerun on this branch passed `chat opens with a channel sidebar and shared files panel` (1 test, 94 assertions, 75.2 seconds) and `scripts/gotham/chat-frame-diff.test.ts` + `server/test/gotham-chat-frame-output.test.ts` (3 tests, 57 assertions, 58.7 seconds). Their earlier isolated passes remain recorded above; this latest batch is not reported as fully green. Neither read-only review subagent (1458 or 1491) returned an answer, so no independent review result is claimed.

### Europa sidebar 40 px channel row pitch

In the 0:30 official Europa frame, repeated channel icon/label bands sit at approximately `y = 322, 362, 401, 441, 481` (~40 px pitch; the states note independently measured the selected row band at `y = 469..510`), whereas `.gx-ch-europa .gx-ch-row` rendered at `height: 31px` (`y = 173, 204, 235` in the three-channel fixture). Updating `.gx-ch-europa .gx-ch-row` to `height: 40px` in `web/gotham/chat-europa.css` aligns the rendered row pitch (`y = 173, 213, 253` with `height: 40`) and improves the component-registered 0:30 five-row sidebar crop (`274 × 198` with the filmed channel names `chat-metrics`, `general`, `investigations-help`, `paraguay-investigation` selected, `random`) from **14.2981% (7,757 px) to 11.9811% (6,500 px)** and the first row (`274 × 31`) from **9.1005% (773 px) to 6.2162% (528 px)**. On the unaligned provisional `y = 128` (`1662 × 952`) whole-window crop with three generic channels, mismatch moves slightly from `7.9276%` (`125,433` px) to `7.9407%` (`125,640` px) at 0:30 (`8.7102% -> 8.7230%`, `137,815 -> 138,018` px at 0:06) in the differently populated provisional window fixture. This aggregate result is not the same-content, component-registered row comparison and does not supersede the measured row pitch. Retained for the directly measured 40 px row pitch; `server/test/gotham-chat-frame.test.ts` (`Europa appearance keeps its frame scoped and route stable`) failed before (`[31, 31, 31]`) and passes afterward (`[40, 40, 40]`, preserving `40px` on hover, restoring `34px` in Multi-view and `40px` on exit; 1 test, 31 assertions via `slot.sh`), `gotham-chat-europa-selected.test.ts` + `gotham-chat-presence-detail.test.ts` pass (2 tests, 19 assertions via `slot.sh`), and the earlier combined run of `default channel rows follow the native thirty pixel spacing` + `Europa appearance keeps its frame scoped and route stable` passed (2 tests, 39 assertions via `slot.sh`). A fresh four-owner detached composition (`4d14c3646` + `4fd044bc1` + `3d92cf956` + `a5fd7edc1`) also passed `Europa appearance keeps its frame scoped and route stable` (1 test, 31 assertions, 35.4 seconds via `slot.sh`), and a combined run of `Europa appearance keeps its frame scoped and route stable` + `chat frame dividers and inputs keep visible borders in forced colors` passed (2 tests, 62 assertions via `slot.sh`).

The latest detached four-owner composition (frame `771495935`, detail `4fd044bc1`, states `3d92cf956`, flows `be1d3d06f`) passed all four cases in `server/test/gotham-chat-search-frame.test.ts` and `server/test/gotham-chat-frame-forced-colors.test.ts` together via `slot.sh --timeout 60000` (56 assertions). This verifies compatibility for those two files, not whole-frame parity or a fresh pass of all eight files.
