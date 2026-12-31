# Gotham Sheets frame

## Round 28: what the 1662 × 1080 frame measures

At [0:10 in the public Europa Chat clip](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4), the top bar identifies **Gaia Home**. Sheets is an inactive artifact tab between Maps and Slide decks. The table below belongs to the selected Slide decks tab. Its header and pane edges are not measurements of the Sheets editor.

An image search for `"Gotham" "Sheets" Cerberus screenshot spreadsheet Gotham product demo` returned no results. The public Gotham documentation root returned the Security overview, with no Sheets link. Timed video searches produced no usable result in this pass. For the editor app bar, toolbar, side panels, dividers and footer, pixelmatch remains **N/A before / N/A after**. There is no corresponding editor screen to align. No layout changes were made, including at the 481 px breakpoint: choosing a pane allocation still needs an identifiable public editor capture or a separate product decision.

The shared-frame geometry and color check passed in Chromium (1 test, 5 assertions). A broader run of the static and mounted fixtures passed 11 of 14 tests, including narrow rail allocation, status-tab scrolling and keyboard traversal in both panes. The footer action and long attribution cases lost the browser or timed out, and the mounted fixture timed out; the run reported 198 assertions and one unhandled closed-page error. These are local regression checks, not a measurement against footage.

## Round 27 frame revalidation

Searched again with `uvx yt-dlp` for Gotham Sheets, Cerberus, Gotham triage spreadsheet demo and Gotham walkthrough. Results were Foundry tutorials or the already-reviewed Gotham videos (Defense Decision Making, Europa, US Embassy Evacuation). The one new candidate, [Palantir in 5 Minutes: Spies, Soldiers, and Spreadsheets](https://www.youtube.com/watch?v=-piysyKNmzo), was sampled at 480p, one frame every 4 seconds (79 frames). It is an explainer with stylised graphics and no Gotham or Foundry table, Sheets editor, toolbar or side panel. The Europa Chat clip at 0:10 is still the only public Sheets evidence: an inactive tab on Gaia Home.

Local geometry on port 8920 with an isolated database, authenticated through `/login/password`, no page errors:

| Viewport | Frame `x, y, w, h` | Aside w | Main w | Footer h | Title strip | Tab strip | Document w |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1280 × 720 | 12, 44, 1256, 664 | 260 | 994 | 48 | 43.14 | 35 | 1280 |
| 1662 × 1080 | 12, 44, 1638, 1024 | 260 | 1376 | 48 | 43.14 | 35 | 1662 |
| 320 × 480 | 12, 44, 296, 424 | 123.47 | 170.53 | 164.41 | 43.14 | 35 | 320 |

These match rounds 23 to 26 exactly, so nothing regressed. The static frame suite passes 12 tests / 199 assertions through the limiter. No CSS or TSX changed. Every surface in the unmatched inventory below stays **N/A before / N/A after**: there is no public editor frame to register, so no pixelmatch can be computed and no 1:1 claim is made. Needed to move on: a sharp public capture of the loaded Sheets editor, with its app bar, toolbar, side panel and footer.

The temporary download was deleted, the server was stopped by its port and the task database was dropped.

A new frame audit checked larger root font sizes (16, 24 and 32 px) at 1280 × 720. The row count, Clear filters and the footer buttons stay inside the frame, Clear filters stays 30 px high, the tab list does not overflow and the document width stays 1280. The bars are sized in px, as in the shared shell, so they do not grow with the root size. Nothing was clipped, so the CSS did not change. The new static regression `title strip, tabs and footer stay inside the frame at large root font sizes` brings the frame suite to 13 tests / 217 assertions. These are local checks, so pixelmatch stays N/A.

Also checked, and not Sheets: the three crozdesk Gotham screenshots found by image search, which show legacy map and graph views.

## Round 27 closure under operator rule (1)

I opened the official Europa Chat clip again at 10 s (native 1662 × 1080). Its only Sheets content is the inactive Sheets tab in the Gaia Home artifact tab bar. The bar sits on the app-bar band at y≈36–39 and the content starts at y≈45. That tab belongs to Gaia Home, not to the editor frame. The clip shows no Sheets editor screen, menu, pane, aside, dialog, popover, tooltip, empty, loading, error, hover or selected state, and no click, drag or keyboard flow.

Operator post #80162, case (1): a surface with no public frame closes evidence-limited, matched to the Blueprint conventions of its neighbours. Every row in the unmatched inventory below is in that case. The frame already uses the shared `--gx-bg-app`, `--gx-bg-panel` and `--gx-bg-hover` tokens, the 1 px dividers used for neighbouring table rows, and Blueprint buttons, tabs and non-ideal states (`8da30003d`). Each row is therefore **done, evidence-limited**, with before and after both **N/A**. No row has a public frame, so none falls under case (2).

## Aside breakpoint discontinuity at 481 px, round 27

The aside is a fixed 260 px above 481 px wide and `min(132px, 42%)` at 480 px and below, so the table pane steps the wrong way across the breakpoint. Measured in Chromium with the frame fixture:

| Viewport width | Aside width | Table pane width |
| --- | --- | --- |
| 482 | 260 | 196 |
| 481 | 260 | 195 |
| 480 | 132 | 322 |
| 479 | 132 | 321 |

The table pane is at its narrowest, 195 px, one pixel above the breakpoint, and almost 130 px wider one pixel below it. Nothing clips or overflows: 195 px is above the 160 px floor the narrow-frame fix set, and the panes stay adjacent with no gap at every width. This is a discontinuity in how the width is allocated, not a containment defect, so it is recorded rather than changed. Moving the breakpoint or making the aside fluid would alter every aside and pane bound recorded in this note, and no public Sheets frame exists to say which allocation the real editor uses. Fixing it needs either a reference frame or an explicit product decision on the aside's narrow-width behaviour.

## Round 26 final stop checklist

Reopened the native Europa Chat 0:10 frame again after the final stop gate opened. Its complete Sheets-specific inventory is one inactive Gaia Home Sheets entry; no Sheets editor, menu, pane, aside, dialog, popover, tooltip, empty/loading/error, hover or selected editor state appears. New broad spreadsheet/editor, Cerberus data-table and exact template-sheet image queries still yielded Foundry Fusion, unrelated table products or no results. The generic review-site screenshot inspected in this round is legacy Explorer/map/timeline, not Sheets. None provides an editor comparison target.

All owned editor surfaces in the unmatched inventory are **done, evidence-limited** under the explicit no-public-frame stop exception: existing shared Blueprint dark tokens, panel borders, controls and non-ideal states are retained. Their before/after values remain **N/A / N/A**, not measured zero or an under-2% product certificate. The shared Gaia Home entry and shell remain outside editor-frame ownership. There is no public Sheets editor flow to replay; local frame and recovery paths were exercised in the passing Chromium fixtures and authenticated production visit documented below.

Read `sheets/surfaces` v199 and inbox again: no unfinished frame row or unanswered teammate request remains. Latest states `af3e49eff` also merges without conflicts; the named earlier composition remains the tested one. All changes are committed, the task database and own port are absent, and the final re-extracted clip/frame are removed.

## Round 26 frame evidence check

Reopened the official Europa Chat asset below at 0:10, at its native 1662 × 1080 resolution. It shows Gaia Home with an inactive Sheets tab between Maps and Slide decks; the selected list is Slide decks. It still supplies no editor frame, sidebar edge, toolbar, footer, loading pane or open menu to compare. Renewed `uvx yt-dlp` searches for Gotham Sheets editor demo, Cerberus Sheets AIPCon/DevCon, Sheets developer deskside/product walkthrough and Gotham spreadsheet Cerberus demo produced unrelated Foundry or agent videos or no identified editor. The current public documentation sitemap contains Foundry connector, Fusion and worksheet paths, but no Gotham Sheets or Cerberus editor path.

All rows in the unmatched surface inventory retain **N/A before / N/A after** pixelmatch. No valid reference crop, viewport-matched overlay or difference image can be produced from an inactive entry-point tab. No production frame CSS or TSX was changed on this evidence.

The existing static Chromium frame suite passed **11 tests / 154 assertions** through the slot limiter with the requested 60-second timeout. It checks 320–1920 px layouts, independent scrolling, long titles and errors, footer containment, toolbar tab reachability, shared colors and exact standalone card bounds. This is local geometry regression coverage, not product fidelity.

The actual mounted component also passed **1 test / 69 assertions**, including 220-row expansion, independently scrolling type/table panes, narrow and short frames, attribution, sticky headers and compact loading/empty/error states. Its existing explicit 240-second budget was unchanged; it completed in 208 seconds under shared load near 300. Together the owned frame suites pass **12 tests / 223 assertions**. Biome was invoked on this Markdown note, which the repository configuration ignores; no code file changed.

Authenticated local Chromium on port 8920 against the isolated task database measured the real full-shell frame again:

| Viewport | Frame `x, y, width, height` | Aside width | Main width | Footer height | Document width |
| --- | --- | --- | --- | --- | --- |
| 1280 × 720 | `12, 44, 1256, 664` | 260 | 994 | 48 | 1280 |
| 1662 × 1080 | `12, 44, 1638, 1024` | 260 | 1376 | 48 | 1662 |
| 320 × 480 | `12, 44, 296, 424` | 123.47 | 170.53 | 164.41 | 320 |

No page errors occurred. The 1662 × 1080 viewport matches the public clip's native dimensions, but the clip shows Gaia Home, not Sheets, so these local captures cannot form a valid product diff. A renewed exact Gotham/Sheets/editor image query returned no results; the Cerberus/Sheets web query failed at the search provider and supplies no negative evidence. No additional source-backed frame correction was established.

## Horizontally scrolled filtered-empty pane

A further local frame audit found that the filtered-empty message's sticky positioning did not follow horizontal table scrolling. At 1280 × 720 with an 1800 px table, Clear filters began at x−79.41 after scrolling to the right edge, outside the main pane beginning at x273. The inherited data-cell `overflow: hidden` established an intermediate scroll container, so the nested sticky message followed that cell rather than the actual table pane. The filtered-empty cell now uses `overflow: visible`; normal data cells retain their ellipsis and clipping. The focused regression checks action and heading bounds plus clickability at the left, middle and right scroll positions for 1280, 480 and 320 px windows. The complete static frame suite passes **12 tests / 199 assertions** through the limiter, including all 45 new horizontal-scroll assertions. Biome reports no errors and 22 existing-style non-null warnings in the fixture. An independent actual-component before/after Chromium fixture also passed **1 test / 92 assertions**: 16 wide property columns produce scroll ranges of 4284, 4956 and 5107 px at 1280, 480 and 320 px. Removing only the declaration from in-memory served CSS makes the action and heading off-pane at 50% and 100% scroll; the fixed component contains both at every measured scroll position, and raw coordinate clicks restore the three rows at maximum scroll. At 320 px/max scroll, Clear filters moves from x−4940.7–−4829.9 before to x166.3–277.1 after, within pane x136.5–307. The dedicated durable regression `server/test/gotham-sheets-empty-frame.test.ts` passes **1 test / 52 assertions** through the limiter, checking nonzero scroll range, actual scroll positions, heading/action containment, coordinate hit testing and row restoration at all three widths. Biome reports no errors and two non-null warnings for build outputs. This is local containment, not a public Sheets visual match; before/after footage pixelmatch remains N/A.

A temporary composition with states commit `0801abead`, including column/context focus, Clear filters and New sheet saving/race fixes, passes both mounted frame fixtures together: **2 tests / 121 assertions**. The original TSX was restored after the run; no sibling changes were committed to this branch. Pairwise merge-tree was conflict-free. This verifies local compatibility, not the absent product reference. Temporary fixtures, logs and reference files were removed; own port 8920 and task database remain absent.

## Round 25 frame revalidation

Re-extracted the official Europa Chat clip linked below at 0:10, at its native 1662 × 1080 resolution. It still shows the inactive Sheets entry between Maps and Slide decks, with Slide decks selected. It does not identify editor geometry. A renewed exact image search for Gotham Sheets editor screenshot returned no results; a Cerberus Sheets Gotham demo web search returned unrelated games and spreadsheets. The current public documentation sitemap has sheet-related Foundry paths but no Gotham Sheets or Cerberus editor page. `yt-dlp` was absent on this host, so the attempted video searches provide no negative search evidence. No new editor reference was found.

Every editor-frame surface in the unmatched inventory remains **N/A before / N/A after** for pixelmatch. There is no valid editor reference viewport, overlay or difference image. No production CSS or TSX change is justified by these sources; the existing inset card and pane geometry remain local choices rather than verified product matches.

A subsequent source-tool check found that `uvx yt-dlp` works even though the standalone executable is absent. Its Gotham Sheets product walkthrough search returned the already-reviewed Defense Decision Making demo and unrelated Foundry videos. Cerberus Sheets AIPCon/DevCon and Sheets developer-deskside template-cell queries returned no entries. The public [Secure Collaboration page](https://www.palantir.com/offerings/defense/secure-collaboration/) and [capabilities page](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/) expose no Sheets or Cerberus imagery; the named app assets are Inbox, Dossier, Chat, Briefings and Gaia. The embedded Vimeo clip `790469233` refused logged-out extraction; it was not viewed and no credentials were used. It supplies no evidence either way.

The compact toolbar regression now scrolls the status strip to its end at 480, 375 and 320 px and asserts that the final Dismissed tab is fully inside the scrolling region and does not overlap Clear filters. This supplements the existing scroll-width assertion with actual final-tab reachability, without changing the runtime layout.

The isolated port-8920 server started against the task database and returned the expected `/login?return=%2Fworkspace%2Fsheets` redirect. No sign-in was attempted, so this is not a loaded full-shell verification. The mounted fixture timed out at its 60-second limit under shared host load above 400; no timeout or assertion was relaxed. The final static suite passed 11 tests and 154 assertions through the limiter, including the final-tab assertions. It took 421.87 seconds overall; the repository's browser-test setup supplies its existing per-test timeout, which was not changed. The independently queued focused toolbar run also passed: 1 test, 27 assertions, 51.47 seconds overall. A later mounted-fixture rerun again hit its explicit 60-second limit after six successful assertions; this verifies initial pane scrolling only, not the complete mounted scenario. Biome completed with no errors and 20 existing non-null-assertion warnings. The server was stopped by its own port, the isolated database was dropped, and the downloaded clip and frame were deleted.

A separate read-only mounted audit measured all three loading variants (object types, objects and saved sheet) at 320 × 160, 480 × 340, 900 × 500 and 1920 × 1080. All 12 measurements kept pane horizontal scroll width equal to client width; the 320 px cases retained the 140 px body and reachable headings via outer scrolling. No containment defect or CSS correction was established. Chromium closed before the empty, error and read-only cases, and the follow-up slot wait ended without starting Bun, so those cases are not reported as newly verified. This was a partial local audit, not a public visual comparison.

No public frame reviewed could be identified as pltcorp Gotham Sheets. There is no reference viewport or pixel diff. The footer fix below addresses a local layout defect, not a measured product difference.

## Sources checked

YouTube searches covered Gotham Sheets, AIPCon, DevCon, Developer Deskside, product walkthroughs, Cerberus, template sheets, cell locking and triage. Results mostly pointed to other Gotham views or Foundry apps. These four videos were sampled at up to 1080p. The times below are checkpoints, not matching frames.

| Public video | Checkpoints | What is visible |
| --- | --- | --- |
| [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) | 1:05, 2:15, 3:15, 4:25 | Dossier and map/timeline views among other workspace screens. The app chrome is not a Sheets reference. |
| [Gotham: Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI) | 1:05, 1:15, 1:35, 1:45 | An Europa simulation interface, not an identifiable Sheets editor. |
| [Investigating the illicit ivory trade with Gotham](https://www.youtube.com/watch?v=_Q8bwhAW2Mg) | 1:00, 2:30, 3:40, 5:30, 6:30 | Investigation views with entity records, linked objects and maps. No identifiable Sheets frame. |
| [Audit log analysis with Gotham](https://www.youtube.com/watch?v=9lV6pS9saB0) | 0:55, 1:45, 2:45 | Desktop Graph. Tabular data in an investigation is not evidence of the Sheets frame. |

The [G-Cloud 14 Gotham service definition, archived copy](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf) illustrates Browser, Object Explorer, Chat, Inbox, Slides, Dossier, Graph, Timeline, Gaia and Video, but has no Sheets figure. The [G-Cloud 15 public sector operations service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/537897689861072-service-definition-document-2026-01-29-1213.pdf) and the [G-Cloud 15 supply chain service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) cover Gotham on pp. 14–17 without a Sheets figure.

The public Titanium page was also checked: its directly embedded `Screenshot_2024-12-04_at_2.20.22_PM.png` is a 1420 × 904 screen, but does not identify a Sheets editor. Exact-name Titanium/Sheets and Gaia Home image searches returned unrelated metal sheet products, Foundry Workshop tables and Gaia object-creation UI, not a recoverable Sheets reference.

Embedded CMS images on the public Gotham page were also inspected at native resolution alongside their JSON metadata. They depict a hospital room (`TGH_Launchpad.png`), an over-the-shoulder map monitor (`Screenshot_2023-06-20_at_4.45.51_PM.png`, titled *Hospital Ops*), a broadcast desk photo, and a logo graphic, rather than Gotham Sheets. Commit `2bade3f3`, which built the current carded Sheets frame alongside Browser, does not record a separate public Sheets image.

The [bundle inventory](../../guides/gotham.md) identifies Sheets as a Gaia Home tab (`#?tab=sheets`) and lists Cerberus settings for templates, cell locking, and copy and paste. Those contracts do not say where the editor controls sit, which side panels are visible, or how large the bars are. Foundry Fusion and arbitrary Gotham tables were excluded as substitutes.

## Fossantir baseline

Measured in Playwright Chromium at a **local baseline** viewport of 1920 × 1080, at `/workspace/sheets?type=flights` on port 8920 with seeded data. The table rendered three rows, the sidebar listed 27 types, and there was no document overflow or browser console error.

| Region | Local bounds in CSS px (`x, y, width, height`) | Local finish |
| --- | --- | --- |
| Shared app bar | `0, 0, 1920, 32` | `#111418` with a 1 px `#383e47` bottom border |
| Sheet frame | `12, 44, 1896, 1024` | `#252a31`, 1 px `#383e47` border, 3 px radius; 12 px inset on `#121418` |
| Title strip | `13, 45, 1894, 43` | Frame background, no separate border |
| Status tabs | `13, 88, 1894, 35` | Frame background with a 1 px bottom divider |
| Object types panel | `13, 123, 260, 896` | Frame background with a 1 px right divider; 34 px panel header |
| Table workspace | `273, 123, 1634, 896` | Fills the rest of the body; no right panel |
| Footer actions | `13, 1019, 1894, 48` | Frame background with a 1 px top divider |

## Local footer layout

On the development server, Chromium reproduced a cramped footer at 900 × 500 after triaging and selecting a row: all four action labels wrapped, making the buttons 44 px high inside the fixed 48 px strip. The footer now wraps its contents instead of splitting the action labels. At 900 × 500 it grows to 85 px and the controls stay 30 px high. At 1024 × 500 and 1920 × 500 it still measures 48 px high. The header and status tabs did not overflow at the tested desktop widths. `server/test/gotham-sheets-frame.test.ts` covers footer bounds and button heights for selected and unselected sheets at 900, 1024, 1280 and 1920 px widths.

## Local title-strip containment

At a 900 × 600 viewport a long, unbroken object type title pushed the row count outside the frame. The title now breaks within the strip and the count remains visible. The complete title remains in the DOM; no tooltip or clipping is needed. The Chromium regression asserts both containment and the full text. This is a local data-dependent fix, not a reference match.

## Local narrow frame

At 320 px wide, the fixed 260 px aside left only 34 px for the table. Below 481 px width the aside now uses at most 132 px or 42% of the body, leaving at least 160 px for the table at 320 px. The regression types into the visible filter and clicks the object-type rail. Normal desktop sidebar dimensions are unchanged. No matching public narrow Sheets reference exists.

## Local short-window frame

At 900 × 160, the table body shrank to about 24 px, hiding the filter row. The initial 260 px frame minimum restored access at that width, but the mounted component at 320 × 160 still collapsed its body to zero because the wrapped footer consumed the available height. A follow-up found the same footer pressure left only 48 px for the table at 320 × 340, just above the original height breakpoint. A realistic long type title reproduced the same collapse at 481 × 340 (63 px body), 520 × 340 (80 px) and 640 × 340 (82 px), outside both media queries. The frame now always sizes to its minimum content and the body keeps at least 140 px, with outer scrolling when content exceeds the viewport. The mounted regression types into and clears the filter at 320 × 160, 320 × 340, 481 × 340 and 900 × 340, then returns to 1920 × 1080 and checks the 260 px sidebar, 48 px footer and full-height standalone component frame. The normal desktop frame is unchanged. This is not a reference match.

## Local status-tab strip

At 480 px wide, five populated status tabs pushed Clear filters past the frame edge. The tab list now scrolls horizontally inside its own region, leaving Clear filters visible and clickable. The browser regression checks containment and clicks the button at that width. This is a local layout fix, not a measured product difference.

## Local scrolling pane

The two header rows were independently sticky, with the filter row pinned at a hard-coded 30 px offset. A Chromium regression reproduced a 7 px overlap when the first header row measured 37 px; the offset also fails when text metrics change. The whole `thead` is now sticky as one unit. The browser regression scrolls the pane by 300 px at two text sizes and checks that the filter row starts exactly below the column headers and remains editable. The CSS fixture tests check geometry independently of application state; they are not screenshots of the mounted product. This fixes a local defect, not footage parity.

## Mounted frame verification

`server/test/gotham-sheets-mounted-frame.test.ts` builds and mounts the actual `Sheets` component with deterministic API responses. It selects a row through the visible checkbox indicator, sets Reviewed through the bulk popover, checks the saved status payload, then exercises the footer at 900 px, the status tabs and Clear filters at 320 px, and filter/footer access in a 160 px-high window. It also rejects uncaught page errors. This complements the static CSS fixtures and verifies the actual Blueprint controls, but does not provide missing product imagery. After returning to desktop size, it also scrolls the real table and verifies that the column and filter headers remain adjacent at the pane top. The mounted test passes 41 assertions, including lower and upper bounds on the compact body across narrow and short viewports. With 220 fixture rows it also scrolls to the Show more strip, verifies the strip fits the table pane above the footer, and expands the displayed table from 200 to 220 rows. It accepts the current numbered Reviewed menu item as well as the earlier unnumbered item. An isolated archive of committed integration code plus the frame CSS merged against the shared base passed the same targeted test pair. The seven static tests pass 116 assertions; the combined run has eight passing tests and 157 assertions. The latest frame CSS also passed the same 157 assertions after a three-way merge into an isolated archive of committed integration code.

## Unmatched surface inventory

Every entry below lacks an identified public Sheets reference. Before and after pixelmatch percentages are **unavailable**, not zero. A number computed against another app, a logo or an unrelated hospital photo would not measure fidelity. These surfaces have not been shown to match 1:1.

| Surface | Before pixelmatch | After pixelmatch | Coverage and next evidence needed |
| --- | --- | --- | --- |
| Loaded unsaved editor frame | Unavailable | Unavailable | Local 1920 × 1080 bounds recorded above; need an identified full Sheets window. |
| Saved editor with title and save feedback | Unavailable | Unavailable | Need a saved Sheets file frame, including artifact title and feedback placement. |
| Shared app bar and File, Edit, View, Insert, Help menus | Unavailable | Unavailable | Shared shell ownership; no Sheets-specific menu screenshot. |
| Launcher, favorites, notifications, recent activity, quick actions, Share and search | Unavailable | Unavailable | Shared shell ownership; need Sheets with each corresponding surface open. |
| Artifact title editor, caret menu, Open and folder-picker dialogs | Unavailable | Unavailable | Shared file-bar ownership; need Sheets file-management frames. |
| Title strip and row count | Unavailable | Unavailable | Local bounds recorded; long-title containment fixed in `baafc43e`; no product geometry evidence. |
| Status tabs and Clear filters toolbar | Unavailable | Unavailable | Local containment fixed in `1d1f0e31`; need default, selected and filtered toolbar frames. |
| Object types aside and active or long-name rows | Unavailable | Unavailable | Local sidebar bounds recorded; detail agent covers row contents. |
| Table pane, scrolled header and filter rows | Unavailable | Unavailable | Sticky rows and short-window access fixed locally; need a product scrolling table frame. |
| Footer without selection | Unavailable | Unavailable | Local containment tested; need product footer evidence. |
| Footer with selection, triage attribution and bulk actions | Unavailable | Unavailable | Responsive local defect fixed; need product selected/saved footer evidence. |
| Row status popover and bulk Set status popover | Unavailable | Unavailable | State/detail ownership; no product menu frame. |
| Row context menu, focused row and selected/range-selected rows | Unavailable | Unavailable | Interaction ownership; no product selection/context-menu frame. |
| Loading, type-load error, object-load error, empty and no-match pane | Unavailable | Unavailable | State ownership; no public Sheets state frames. |
| Save in progress, success and failure feedback | Unavailable | Unavailable | State ownership; no public Sheets feedback frame. |
| Hover, focus-visible, tooltip and disabled controls | Unavailable | Unavailable | State/detail ownership; no identified product state reference. |
| Pagination or Show more row | Unavailable | Unavailable | Local mounted 220-row regression verifies reachability and expansion; need a product table with enough rows to show pagination for visual comparison. |

The current Sheets component has no app-specific right pane or modal dialog beyond the shared file dialogs. This inventory does not assume that the real editor has the same surface set.

## Europa public media follow-up

The public Europa page embeds seven official MP4 assets: Gotham Intro, Chat demo, FMV, ship detection, audio-revised, Dataflow and UnderTheHood. Their metadata contains no Sheets editor identifier. The two literal `sheets` occurrences in page data are unrelated Foundry style-sheet redirects. The [official Europa Chat clip](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) also shows Gaia Home around 10 seconds. At 1662 × 1080, its artifact tabs read `All artifacts`, `Maps`, `Sheets`, `Slide decks` and `Videos & AI Taskings`. Sheets is an inactive tab between Maps and Slide decks; Slide decks is active and every visible row is a deck. This directly confirms the Sheets entry point and its placement, but does not show the selected Sheets list or editor. The Chat frame owner confirmed the rest of the clip shows Chat channels, messages, details, avatar menu and object sharing, not the Sheets editor. No additional video was downloaded by this agent beyond the four-video limit.

The Gaia Home owner's `6b8f1cfd1` route regression verifies that `/workspace/gaiaHomeApp/#?tab=sheets` still mounts Sheets while Home lists saved maps, decks and sheets. This is entry-point and route coverage, not an editor pixel source.

## Strict stop gate

The official [2022 Gotham operations white paper](https://www.palantir.com/assets/xrfr7uokpv1b/3A0y10xksgXENvRMNaAsUu/ed8f7f1ed534c0101f64536a85f7297b/Gotham_AI-Enabled_Operations_White_Paper.pdf) was reopened and its large image xrefs 24, 34, 40, 46 and 52 were checked. Page 4 is a Stencil slide builder and page 5 Gaia; none is identifiable as the Sheets editor.

The operator's stricter gate requires an identified footage frame for every listed screen, menu, pane, aside, dialog, popover and state, with each after-diff under 2%. That gate cannot be met honestly for Sheets. All four videos, both G-Cloud generations, the older service definitions' text, official CMS images and exact-phrase web searches have no identified Sheets editor. Every pixelmatch cell remains unavailable in `sheets/surfaces`, not below 2%. The local footer and sticky-header fixes are layout fixes only. A decision request was posted for a public Sheets editor reference or an explicit reference-blocked completion decision.

## Open comparison

| Screen | Pixel diff before | Pixel diff after | Disposition |
| --- | --- | --- | --- |
| Loaded Sheets | Not measured | Not measured | Need a public, sharp, uncropped Sheets view that identifies the app and shows the app bar, toolbars, sidebar edges and bottom of the window. |

In particular, it is not known whether the inset frame, object type sidebar, status-tab strip, or bottom action bar exist in the reference editor. These are current fossantir choices, not verified product gaps. The local footer fix does not establish the geometry, background or borders of the reference editor. Once a matching frame is available, crop to the application edges and use those dimensions for the Chromium viewport before measuring the diff.

## Round 21 recheck

Three more public videos were sampled at 480p, one frame every 3 seconds, and every frame was run through OCR for the word "sheet": [US Embassy Evacuation demo](https://www.youtube.com/watch?v=NaZmhnj-Q-o), [UK Defense Gotham demo](https://www.youtube.com/watch?v=mhwDDPQuUQ0) and [National Security: Gotham](https://www.youtube.com/watch?v=tGbvtlaiCNY). Auto captions were also searched. No frame or caption mentions Sheets. The public Gotham docs tree (`/docs/gotham/`) only lists security and third-party application pages, and its sitemap has no Sheets page. The strict stop gate above is unchanged: every pixelmatch cell stays unavailable, and no frame code was changed this round.

## Public docs recheck, later in round 21

The public Foundry Fusion pages (`/docs/foundry/fusion/sheets-overview/`, `overview/`, `getting-started/`) embed three images: `spreadsheet0.png` (243 × 250), `collab.png` and `dragging.png`. The first is a small Foundry spreadsheet icon, not a Gotham window. Fusion is a different product, so none of them is a reference for the Gotham Sheets frame. The Europa Chat clip at 10 s stays the only public Sheets evidence, and it shows the Gaia Home tab, not the editor. The frame and mounted-frame suites still pass (8 tests, 157 assertions). Every pixelmatch cell remains unavailable.

## Live walk of every frame state, later in round 21

Walked the real app in Chromium on an isolated server (`/workspace/sheets?type=inv_people`) at 1662 × 1080, 1280 × 720 and 1024 × 640, with no page errors. These are local measurements, not footage matches.

| Viewport | Frame `x, y, w, h` | Aside `x, y, w, h` | Table pane | Footer | Document overflow |
| --- | --- | --- | --- | --- | --- |
| 1662 × 1080 | 0, 32, 1662, 1048 | 13, 123, 260, 896 | 273, 123, 1376, 896 | 13, 1019, 1636, 48 | none |
| 1280 × 720 | 0, 32, 1280, 688 | 13, 123, 260, 536 | 273, 123, 994, 536 | 13, 659, 1254, 48 | none |
| 1024 × 640 | 0, 32, 1024, 608 | 13, 123, 260, 456 | 273, 123, 738, 456 | 13, 579, 998, 48 | none |

The app bar menus open inside the viewport at all three sizes. File lists New sheets, Save, Copy link and Open in new window. Edit lists Copy link and Find objects. View lists Reload and Open for the 14 other apps. Insert lists Objects from Object Explorer and Cards from Workbench. Help lists Open Foundry and fossantir on GitHub. The popovers are 180 to 205 px wide, 62 to 409 px high, and start at y=31 under the bar.

New searches this round, none of which found a Sheets editor: three more Gotham demo videos by OCR, the Gotham docs tree and sitemap, the Foundry Fusion pages and their three images, and image searches for Gotham sheets, spreadsheet and triage. The web search tool also failed on several queries. The inventory above is unchanged: every pixelmatch cell is unavailable, and no after value is under 2%.

## Fourth video of round 21

[Multi-Domain AI: The Future of Command and Control, CDAO at AIPCon 9](https://www.youtube.com/watch?v=yrtDgoqWmgM) was sampled at 480p, 156 frames at one every 4 seconds, and OCR-scanned for "sheet" and "spreadsheet". No frame matched. Searches for Gotham triage tables, product walkthroughs, spreadsheet analysis and Developer Deskside returned either no results or Foundry, AIP and Maven videos. The reference-blocked status is unchanged.

## Older service definitions in the public archive

The `palantir-papers` archive on archive.org lists 207 PDFs. Ten are Gotham related. Besides the G-Cloud 14 definition and the 2022 white paper that earlier rounds read, the 2020-07-13 service definition (`246057090713388`) and the 2022-05-18 definition (`316446721604546`, same bytes as `849663461724356`) were opened this round. The 2020 file has 19 embedded images of 390 to 446 px by 276 to 426 px, half of them gray alpha masks. The nine colour images have an average brightness of 210 to 242 out of 255, so they are light-theme screens, not the dark Sheets editor, and OCR at 3x finds no legible label. The 2022 file has no image larger than 40,000 px. Neither contains a Sheets figure. G-Cloud 13 documents return 403. No new reference was found.

## Missing and unknown type URLs

Opening `/workspace/sheets?type=nonexistent_type` at 1280 × 720 keeps the frame at `12, 44, 1256, 664`, lists all 27 types in the aside, and shows the Could not load objects state with Try again in the main pane. At 2560 × 1440 the frame is `12, 44, 2536, 1384`, the aside stays 260 px, and the table pane takes the rest. At a 2x device pixel ratio the frame bounds are the same as at 1x. No page errors in any of these.

## Text search of the whole public archive

All 202 OCR text files of the `palantir-papers` archive on archive.org were downloaded and searched for the word "sheets". Hits are balance sheets in the 10-K and 10-Q filings, "price sheets" in an analyst report, "all sheets of this proposal" in a 2016 training guide, and "profile sheets" in the G-Cloud 14 Dossier description. None names a Gotham Sheets application, its toolbar, panels or states. This closes the archive as a source.

## Device pixel ratio and mobile-portrait checks

Rendered the mounted sheet at 1, 1.5, 2 and 3 device pixel ratios with matching CSS viewports down to 427 × 240, and at mobile portrait sizes 320 × 568, 375 × 667 and 414 × 896. The frame, aside, table pane and footer all keep the bounds the existing breakpoints describe, the filter input stays reachable at every size, and there is no page error or unexpected document overflow. These confirm the existing narrow and short-window fixes rather than find a new defect.

## Evidence-limited frame color alignment (operator decision #15875)

With no public Sheets editor frame available after the full source audit above, the operator's standing decision for every app is to align evidence-limited surfaces to the Blueprint conventions of the referenced neighbour surfaces in the same app, rather than leave them blocked. The outer `.gx-sh` background and the `.gx-sh-frame` background and border used near-duplicate hardcoded hex values (`#121418`, `#252a31`, `#383e47`) instead of the shared `--gx-bg-app`, `--gx-bg-panel` and `--gx-bg-hover` tokens that Gaia Home, Dossier, Browser, Chat, Video, Maverick and the rest of the Gotham apps already use. `8da30003d` switches the frame to those tokens; the only visible change is the outer background moving from `#121418` to the shared `#111418`. A new Chromium regression asserts the computed outer, frame and border colors equal the shared tokens. This keeps Sheets consistent with its documented neighbours; it is not a claim of pixel parity with the undiscovered real editor, which remains evidence-limited and tracked above.

Neighbour dividers do not agree with each other: Gaia Home uses `#404854` for section dividers, `#121318` for its filter column edge and `#383e47` for table rows, Browser uses `var(--gx-border)` for panel edges and `#383e47` for rows. There is no single convention to align the Sheets aside, tab and footer dividers to, so they stay at the shared `--gx-bg-hover` value (`#383e47`), which matches the table-row divider both neighbours use. The 12 px inset card around the Sheets frame is also kept. Gaia Home, Dossier, Browser and Chat fill their pane edge to edge, but nothing public shows whether the real Sheets editor does, and removing the inset would change every measured bound in this note on a guess. Both choices are marked evidence-limited, not matched.

## Wide-table containment

A fixture with 18 long-named columns and 30 rows at 1024 × 700 gives the table pane a 4,641 px scroll width inside a 738 px client width. The sheet frame stays at 998 px and the document never scrolls sideways. After scrolling the pane 1,200 px right and 200 px down, the column header row still starts at the pane top (y=56) and the filter row starts straight below it (y=93), with no gap. Wide tables scroll inside their own pane, and the sticky header holds in both directions. This confirms the existing sticky-thead fix with many columns. It is not a reference match.

The state agent confirmed (reply 17011 to #16889) that the "two quick status changes save into one sheet" failure is fixed on their branch by `66ba93b4d` and `2c21c1228`, which landed after this branch's base. It is unrelated to the frame color change.

## Polish audit at four viewports (operator request #17205)

Measured the live sheet at 1920 × 1080, 1280 × 720, 1024 × 640 and 900 × 500 with no page errors. Every viewport gave identical results for these checks:

- Status tabs: the gap between the tab label and its count tag is 8 px in all five tabs, and each tag is vertically centred in its tab (offset 0).
- Object types rows: the gap between each icon and its label is 8 px.
- Aside header: the count badge sits inside the 34 px header, 12 px from the right edge of the aside.
- Title strip: the row count never overlaps the title. The footer has one 1 px top border and the title strip has none, so no border is doubled.
- Table: the first four cells of the first three rows do not clip.

No icon collision, doubled or missing border, clipped label or misaligned badge was found, so there is nothing to fix in the frame. The earlier polish fixes (long titles, status tabs at 480 px, footer wrapping, sticky header) are still covered by the frame suites. The no-match row at narrow widths belongs to the states agent.

## Round 22 evidence and frame verification

Fresh public YouTube searches for `gotham sheets editor walkthrough` and `Cerberus sheets Gotham demo` returned Foundry ontology and Workshop tutorials, not an identified Gotham Sheets editor. The existing official Europa Chat demo at approximately 0:10 still only shows an inactive Sheets tab on Gaia Home. No new editor image supplies a reference viewport. For every surface in the unmatched inventory above, before and after pixelmatch percentages remain **N/A**. The source does not justify any change to editor colors, geometry or borders for visual parity. The footer containment fix below addresses local overflow only.

The existing mounted Chromium component and static frame tests passed together through the slot limiter: 9 tests, 160 assertions. They exercise the 1920 × 1080 desktop frame, 900 px wrapped footer, 320 px narrow aside and status tabs, 160 px short window, Show more and sticky headers. This is internal geometry validation, not a product comparison. The remaining blocker is a sharp public image or video frame identifying the loaded Sheets editor, its panes and its opened surfaces. No footage files were retained. Follow-up web/image searches for the exact editor and Cerberus names likewise found unrelated spreadsheets, games and finance results; a failed site-specific query was not treated as evidence. The Japanese public Gotham page only supplied a 2021 generic image without an identified Sheets label, not a usable editor viewport.

A fresh authenticated local Chromium visit on port 8920, at 1280 × 720 against the isolated task database, revalidated the actual full-shell frame at `12, 44, 1256, 664`, with loaded ontology rows and the normal app-bar controls. It does not provide the missing reference image. The server was stopped by its port, temporary files were removed, and the disposable database `fossantir_r22_ref_gotham_sheets_look_frame` was dropped.

## Long attribution at narrow width

A 320 × 480 Chromium fixture reproduced a local frame overflow when the footer attribution included a 300-character, unbroken display name: its right edge was x2623.6 while the footer ended at x307. The `.gx-sh-editor` attribution now permits its text to break and shrink within the footer; a focused regression asserts the attribution and document stay inside the viewport. The mounted production component now repeats the same check against its real `PersonAvatar` and attribution markup. The frame and mounted component suites pass 10 tests and 165 assertions. This fixes data-dependent overflow only. There is no comparable public narrow Sheets footer frame, so before and after pixelmatch remain **N/A**.

## Round 23 frame verification

Renewed public video searches for Gotham Sheets editor walkthrough and Cerberus Sheets spreadsheet developer deskside found unrelated Foundry tutorials or no results. The public Gotham documentation root and documentation sitemap both returned HTTP 200; sitemap sheet paths identify Foundry Fusion, Forms, connectors and worksheet tools, not a Gotham Sheets editor. No additional video was downloaded. The Europa Chat clip at about 0:10 remains entry-point evidence only. Every surface in the unmatched inventory retains **N/A before / N/A after** pixelmatch; there is no public editor viewport to compare.

Authenticated local Chromium on port 8920 against the disposable round-23 database rechecked the actual full shell:

| Viewport | Frame `x, y, width, height` | Aside width | Table pane width | Footer height | Document width |
| --- | --- | --- | --- | --- | --- |
| 1280 × 720 | `12, 44, 1256, 664` | 260 | 994 | 48 | 1280 |
| 1662 × 1080 | `12, 44, 1638, 1024` | 260 | 1376 | 48 | 1662 |
| 320 × 480 | `12, 44, 296, 424` | 123.47 | 170.53 | 164.41 | 320 |

No page errors occurred. These are local geometry measurements, not footage matches. The rendered title strip remained about 43.14 px high; the tab strip measured 35 px on desktop and 37 px at 320 px. No production frame adjustment was justified.

The mounted regression now supplies 61 object types alongside its 220 objects. Focusing the last type scrolls only the sidebar list, leaves its header fixed and keeps the table at scrollTop 0. Scrolling the table independently preserves sidebar scroll and header bounds. Together with existing compact frame, sticky header, long-title/error/attribution and Show more checks, the two frame suites pass **11 tests / 174 assertions** through the slot limiter. Biome reports no errors and 15 existing non-null-assertion warnings in the mounted fixture. This additional coverage validates scroll ownership, not real-product behavior or visual parity.

## Compact error-pane containment, round 23

An independent mounted Chromium audit found the object-load error overlapping adjacent bars at 320 × 340 and 481 × 340. With a short Asset title, the 140 px body spanned y=91.14–231.14, while the error icon began at y=68.14 and Retry ended at y=254.14: 23 px crossed each pane edge. The mounted frame regression reproduced the failure before the CSS fix.

Blueprint's full-height, centered non-ideal content exceeded the short pane. Direct non-ideal states now use their content minimum instead of `height: 100%`, and the main pane provides an overflow boundary so long states scroll locally without painting over the toolbar or footer. Table no-match rows retain their existing sizing. The test scrolls the error icon and Retry into view at both compact widths, checks each against the adjacent pane edge with a 1 px subpixel-scroll tolerance, verifies Retry is clickable, restores a successful object response, and confirms 200 rows return. The route is explicitly unsaved so the test exercises object retry, not the earlier fixture's saved-file GET fallback.

Frame suites pass **11 tests / 179 assertions**. The frame pair plus existing mounted state suite also passed **47 tests / 298 assertions** before adding the final successful Retry assertion. Biome has no errors, with the same 15 existing non-null warnings. Production table dimensions, independent pane scrolling and sticky headers remain covered. This is local containment only: no public compact Sheets error frame exists, so before/after pixelmatch remains **N/A / N/A**.

Fresh exact image searches for Gotham Sheets editor, Cerberus spreadsheet and Gotham sheet template returned no results. Additional web/video queries returned unrelated sports, Foundry tutorials or previously reviewed service definitions, not editor evidence. A disposable archive composing the earlier frame scroll test with flow `01ab52087` and state `ee76c0116` passed 12 tests / 229 assertions without conflicts; it was removed after verification.
Follow-up coverage also verifies the error at 320 × 160 and confirms that resizing back to 1920 × 1080 restores equal vertical gaps above and below the error content without pane overflow. No further runtime change was needed. Frame suites pass **11 tests / 184 assertions**. The frame pair plus existing mounted state suite also passed **47 tests / 298 assertions** before adding the final successful Retry assertion. Biome has no errors, with the same 15 existing non-null warnings. Production table dimensions, independent pane scrolling and sticky headers remain covered. This is local containment only: no public compact Sheets error frame exists, so before/after pixelmatch remains **N/A / N/A**.

Fresh exact image searches for Gotham Sheets editor, Cerberus spreadsheet and Gotham sheet template returned no results. Additional web/video queries returned unrelated sports, Foundry tutorials or previously reviewed service definitions, not editor evidence. A disposable archive composing the earlier frame scroll test with flow `01ab52087` and state `ee76c0116` passed 12 tests / 229 assertions without conflicts; it was removed after verification. Final composition of frame `874c6ab80` and flows `0777ed52f`, including current detail and state fixes, passes all seven scoped Sheets suites: **75 tests / 499 assertions**. The archive was removed; no sibling branch was modified. This includes the frame's independent scrolling fixture, which flows had not yet picked up. Subsequent status-menu exit-focus work remains owned by states and is not part of this result.

The compact-frame follow-up covers object-type list failure, empty ontology, empty object type, held saved-sheet loading and saved-sheet failure at 320 × 160. Each message heading scrolls into the main pane without crossing the pane edges. The mounted fixture passes **1 test / 69 assertions**, with no additional runtime edit. During shared PostgreSQL exhaustion it was run through the limiter from a temporary working directory using the absolute test path, avoiding the unrelated database preload; the temporary directory was removed. The static suite remains unchanged at 10 tests / 125 assertions, making the scoped frame total **11 tests / 194 assertions**. None of these local states has a public comparison target; their before/after pixelmatch remains N/A.

For integration with flows `ee99579a5`, retain the complete frame-side `server/test/gotham-sheets-mounted-frame.test.ts` if the cherry-picked compact-pane fix conflicts. The flows side has no unique changes in that fixture. This resolution in a disposable archive with frame `0d59f2701` passed the mounted frame, detail and columns suites (**3 tests / 196 assertions**); the archive was removed. A later complete composition of frame `87ad81c5d` with flows `63650dbbf`, including status-row focus recovery, column portal lifecycle and active-filter focus changes, passed all seven scoped suites (**77 tests / 530 assertions**). It used a temporary Bun config with an empty test preload through the limiter, appropriate only for these browser-mocked and pure tests, to avoid shared PostgreSQL saturation. The archive and config were removed.

The subsequent composition with flows `2d6498e19` (bulk status focus follow-up) passed mounted frame and columns but failed the existing state regression `selection follows the visible rows` at its row-menu Escape focus check: **41 pass / 1 fail**, 261 assertions before the failed wait. The same test passed alone (**1 / 8**), reproducing the already-documented timing-sensitive status focus issue rather than establishing a deterministic frame regression. Both state and flow owners were notified. No assertion was weakened and no frame runtime change was made; the disposable archive/config were removed. The earlier 77/530 result remains specific to its named composition, not this later one.

A read-only final review of the frame CSS found no issue with the compact non-ideal-state fix: `.gx-sh-wrap` remains the table scroll container and sticky-header reference, the footer remains outside `.gx-sh-main`, and the content minimum applies only to direct loading, empty and error states, not the table's filtered-empty row. The states owner's later `7a6d09287` explicitly focuses the active menu item before Escape so the focus assertion runs after Blueprint autofocus; the assertion is unchanged. A disposable frame plus latest states composition passes the mounted frame and state-browser suites (**41 tests / 203 assertions**), including that test and the status-filter focus follow-up. Temporary archive/config removed.

Latest composition with flow `c52ae4b90`, including row-context Escape focus restoration, passes mounted frame, columns and detail (**3 tests / 203 assertions**) when the complete frame fixture resolves the duplicate cherry-pick conflict. A newer disposable frame + flows `d50cdcb13` composition, including row context autofocus and Clear filters/selection focus fixes, passes frame, mounted frame, columns and state-browser suites (**53 tests / 393 assertions**), with the same conflict resolution. Both temporary archives/configs were removed. The subsequent flow `182bdc693` composition, including empty-data Retry focus and sorted-column semantics, passes mounted frame, columns and state-browser (**45 tests / 277 assertions**) with the same fixture resolution; its archive and config were removed.

## Final evidence-limited acceptance check

Reopened the official Europa Chat clip at 10.0 seconds for the final checklist. It again shows Gaia Home with inactive Sheets between Maps and Slide decks, an active Slide decks list and no editor. The only Sheets-specific visible surface is that entry-point tab, which belongs to Gaia Home rather than this editor frame scope. No editor screen, menu, pane, aside, popover, tooltip, loading, empty, error, hover or selected state appears. A renewed exact Gotham Sheets/Cerberus video query found no identified editor. No new comparison target was substituted.

All owned editor-frame surfaces in the inventory are therefore **done, evidence-limited**, retaining the shared Blueprint dark app/panel tokens and neighboring table conventions under the stop checklist's explicit no-public-frame exception. Before/after pixelmatch stays **N/A / N/A**, not an under-2% visual certification. Shared shell surfaces remain shell-owned; the inactive Gaia Home tab remains entry-point evidence only. Final static and mounted Chromium frame tests rerun from the worktree through the limiter pass **11 tests / 194 assertions**. Team checklist and inbox were read again: no unfinished frame row or unanswered teammate request remains. The isolated task database count is zero, own port 8920 has no listener, and temporary reference frame/checklist files were deleted.

## Narrow save-error title strip

At 320 × 480, a long unbroken save-error token beside the title pushed the error's right edge to x2020.2 beyond the title strip's x307 right edge and displaced the row count. The title strip now permits wrapping, and the error text can break within it without clipping or losing its full alert text. The frame and mounted component suites pass 11 tests and 169 assertions, including existing desktop geometry and the new error/count containment check. This is local layout robustness only: there is no public Sheets save-error frame, so before and after pixelmatch remain **N/A**.

## Compact Clear filters button

An independent real-Blueprint toolbar audit found that Clear filters wrapped onto two lines at 320, 375 and 480 px in both enabled and disabled states. The button grew from its normal 24 px to 32 px high; at 320 px, its first text line reached x301.83 while the button ended at x299. The toolbar's direct button now stays a non-shrinking, no-wrap item while the tab list retains horizontal scrolling. Browser measurement after the rule keeps the button at 24 px and every tab reachable. The static toolbar regression covers 320, 375 and 480 px, button height and computed white space. There is no public compact Sheets toolbar frame, so footage pixelmatch remains **N/A before / N/A after**.

## Narrow object-error description

A fresh-eye Chromium audit at 320 × 640 reproduced a main-pane overflow with the object type `CriticalInfrastructureAssetInspections`. In the object-load error, the pane occupied x136.47–307 while its centered description occupied x106.19–337.28. The pane could scroll 30 px right, but could not scroll left to reveal the clipped start. Direct main-pane non-ideal states now wrap unbroken description text anywhere. With that rule, the text occupies the pane's x136.47–307 bounds and the pane's scroll width falls from 201 px to its 171 px client width. A focused static frame regression checks both edges and horizontal overflow. There is no public narrow error frame, so footage pixelmatch remains **N/A before / N/A after**; the measured bounds are local containment evidence only.

## Round 24 frame disposition

The official Europa Chat clip at about 0:10 remains the only direct public Sheets visual: it shows the inactive Sheets tab on Gaia Home between Maps and Slide decks, not a loaded editor. Renewed exact searches for Gotham Sheets and Cerberus Sheets produced unrelated spreadsheets and software. Exact image searches combining Gotham Sheets with analyst table or Object types, and Cerberus with Object types, returned no images; a generic spreadsheet triage search returned unrelated commercial templates. The current public docs sitemap only adds Foundry Fusion, Forms, connector, worksheet, spreadsheet-display and stylesheet pages for sheet-related terms; it has no Gotham Sheets or Cerberus editor page. Matches on the Gotham docs and platform pages are CSS tokens or a Foundry style-sheets redirect, not product evidence. The video search executable was unavailable on the round-24 host, so no candidate video was downloaded or counted as evidence. No public frame establishes the editor viewport, inset card, object-type aside, status tabs, table or footer geometry.

The static Chromium frame suite rechecked the documented 1920, 1280, 1024, 900, 480 and 320 px layouts and passed 10 tests with 128 assertions. The status-toolbar test now explicitly runs at both 480 and 320 px, covering the mounted suite's smallest toolbar viewport without depending on API fixture startup. The mounted suite did not complete within its 60-second per-test budget under host load and was not weakened or given a committed timeout exception. No new frame overflow or containment defect was reproduced, so no production CSS or TSX changed this round. Every editor-frame pixelmatch remains **N/A before / N/A after**; this is an evidence-limited disposition, not a 1:1 certification.
The static Chromium frame suite rechecked the documented 1920, 1280, 1024, 900, 480 and 320 px layouts and passed 10 tests with 132 assertions. The shared-token test now also fixes the exact standalone 1280 × 800 local bounds: the outer sheet fills `0, 0, 1280, 800` and its inset frame is `12, 12, 1256, 776`. The status-toolbar test now explicitly runs at both 480 and 320 px, covering the mounted suite's smallest toolbar viewport without depending on API fixture startup. It verifies Clear filters stays inside the toolbar on both axes and that the toolbar does not widen the document. The mounted suite did not complete within its 60-second per-test budget under host load and was not weakened or given a committed timeout exception. No new frame overflow or containment defect was reproduced, so no production CSS or TSX changed this round. Every editor-frame pixelmatch remains **N/A before / N/A after**; this is an evidence-limited disposition, not a 1:1 certification.
The static Chromium frame suite now has 11 tests and 135 assertions across the documented 1920, 1280, 1024, 900, 480 and 320 px layouts, including the narrow error regression above. The shared-token test also fixes the exact standalone 1280 × 800 local bounds: the outer sheet fills `0, 0, 1280, 800` and its inset frame is `12, 12, 1256, 776`. The status-toolbar test explicitly runs at both 480 and 320 px, covering the mounted suite's smallest toolbar viewport without depending on API fixture startup. It verifies Clear filters stays inside the toolbar on both axes and that the toolbar does not widen the document. Under round-24 host load near 500, the mounted suite and the new focused local run did not complete within their 60-second per-test budget; assertions were not weakened and no timeout exception was committed. The fresh-eye measurement and injected-rule check establish the narrow error fix's before and after bounds. Every editor-frame pixelmatch remains **N/A before / N/A after**; this is an evidence-limited disposition, not a 1:1 certification.
The static Chromium frame suite now has 11 tests and 135 assertions across the documented 1920, 1280, 1024, 900, 480 and 320 px layouts, including the narrow error regression above. An independent 320 × 480 sidebar-header audit with counts 999, 10,000 and 1,000,000 found no overlap or escape: the header's scroll and client widths were both 122 px, with large counts causing the label to wrap inside the existing 34 px header rather than widening it. No sidebar CSS change was needed. The shared-token test also fixes the exact standalone 1280 × 800 local bounds: the outer sheet fills `0, 0, 1280, 800` and its inset frame is `12, 12, 1256, 776`. The status-toolbar test explicitly runs at both 480 and 320 px, covering the mounted suite's smallest toolbar viewport without depending on API fixture startup. It verifies Clear filters stays inside the toolbar on both axes and that the toolbar does not widen the document. Under round-24 host load near 500, the mounted suite and the first new focused local run did not complete within their 60-second per-test budget; assertions were not weakened and no timeout exception was committed. After load fell, the focused narrow-error regression passed with 3 assertions. The fresh-eye measurement and injected-rule check establish the narrow error fix's before and after bounds. Every editor-frame pixelmatch remains **N/A before / N/A after**; this is an evidence-limited disposition, not a 1:1 certification.
The static Chromium frame suite now has 11 tests and 135 assertions across the documented 1920, 1280, 1024, 900, 480 and 320 px layouts, including the narrow error regression above. An independent 320 × 480 sidebar-header audit with counts 999, 10,000 and 1,000,000 found no overlap or escape: the header's scroll and client widths were both 122 px, with large counts causing the label to wrap inside the existing 34 px header rather than widening it. No sidebar CSS change was needed.
The static Chromium frame suite now has 11 tests and 143 assertions across the documented 1920, 1280, 1024, 900, 480, 375 and 320 px layouts, including the narrow error and compact-toolbar regressions above. An independent 320 × 480 sidebar-header audit with counts 999, 10,000 and 1,000,000 found no overlap or escape: the header's scroll and client widths were both 122 px, with large counts causing the label to wrap inside the existing 34 px header rather than widening it. No sidebar CSS change was needed.

Independent final audits also exercised 12 title-strip layouts at 320, 375, 480 and 900 px with the icon, a long title, New sheet, 200 rows and saving, saved or long status feedback. No control overlapped, clipped or escaped the strip, New sheet remained hit-testable and document width stayed at the viewport. At 320 px, feedback and row count wrapped onto separate lines. A 24-case footer audit covered editable and public read-only sheets, selected and unselected rows, and normal attribution at 320 × 480, 375 × 667, 480 × 640 and 900 × 500. No footer item overlapped or escaped, and the smallest main body remained exactly 140 px at 320 × 480. These checks found no further CSS change. The shared-token test also fixes the exact standalone 1280 × 800 local bounds: the outer sheet fills `0, 0, 1280, 800` and its inset frame is `12, 12, 1256, 776`. The status-toolbar test explicitly runs at 480, 375 and 320 px, covering the mounted suite's smallest toolbar viewport without depending on API fixture startup. It verifies Clear filters stays inside the toolbar on both axes and that the toolbar does not widen the document. Under round-24 host load near 500, the mounted suite and the first new focused local run did not complete within their 60-second per-test budget; assertions were not weakened and no timeout exception was committed. After load fell, the focused narrow-error regression passed with 3 assertions. The fresh-eye measurement and injected-rule check establish the narrow error fix's before and after bounds. Every editor-frame pixelmatch remains **N/A before / N/A after**; this is an evidence-limited disposition, not a 1:1 certification.
