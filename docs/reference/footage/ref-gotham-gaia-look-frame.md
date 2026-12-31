# Gaia frame reference audit

## Scope

`/workspace/gaiaHomeApp`, specifically the app bar, side-panel boundaries and toolbar geometry. No map rendering, layer details, drawing interactions or operational workflows changed. The implementation is our own Blueprint app, not the unmodified client.

## Round 27: native-frame revalidation

Re-downloaded the public [Maven demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ) at 1080p and extracted 0:15 at its native 1920 × 1080 viewport. Also rechecked the public [CDAO talk](https://www.youtube.com/watch?v=yrtDgoqWmgM) at 6:45–6:55: its first frames replay the same map, then show a different right-side pane, not a second view of the Q5 Selection state. The official [Foundry Map interface image](https://www.palantir.com/docs/resources/foundry/map/map-interface-overview.png) and the G-Cloud figures described below have different generations or states, so they cannot substitute for a paired Gaia editor frame. No external tenant or sign-in page was accessed.

An authenticated local server on port 8900 with an isolated database and Chromium at 1920 × 1080 produced a fresh default-map screenshot. External tiles were blocked to isolate frame paint; the map imagery and the reference's selected entity still differ. Pixelmatch threshold 0.1, `scripts/apps/compare-gaia-frame.ts`, native registered crops, unchanged implementation before and after this evidence audit:

| Surface and rectangle | Before | After | Disposition |
| --- | ---: | ---: | --- |
| Full `(0,0,1920,1080)` | 59.639% | 59.639% | Different imagery, data and Selection state |
| App bar `(0,0,1920,32)` | 10.651% | 10.651% | Height and seam aligned; menu/title glyphs differ |
| Left tabs `(0,32,328,42)` | 12.021% | 12.021% | Source has a third Tools tab, with no documented current contents |
| Search `(0,74,328,46)` | 2.757% | 2.757% | Text and glyph mismatch remains |
| Left pane `(0,32,328,1022)` | 5.097% | 5.097% | Source has more layers and Weather footer |
| Basemap footer `(0,1000,328,54)` | 13.437% | 13.437% | Weather/data missing and source bottom cropped |
| Floating buttons `(328,32,72,85)` | 17.745% | 17.745% | Anchors align, glyphs and map beneath differ |
| Drawing toolbar `(328,820,90,234)` | 8.898% | 8.898% | Moving it into source's cropped footer would make buttons unreachable |
| Right map controls `(1850,800,70,254)` | 10.934% | 10.934% | Source's last group is cropped; compact local controls remain reachable |
| Status `(0,1054,1920,26)` | 6.328% | 6.328% | Source status text begins at y1071 and continues beyond the cropped frame |

Local browser geometry confirms app bar 32px; left pane x0–328, y32–1054; search x6/y84/315×30; map x328–1920; basemap button x332/y38/49×28; drawing column x332/y838/32×212; right controls x1882/y902/32×150; status y1054/26. The default screenshot has no Selection pane, so its measured Selection/rail crops are **not** a before/after comparison of the selected state. The previously recorded selected-object crop remains the appropriate Selection comparison. The modern source only pictures one populated Map and Selection state; open menus, empty/loading, collapsed/narrow, Globe Filters/Board and clock still have no matching same-state public frame (N/A → N/A). Their geometry and reachability have local tests but cannot be called 1:1 pixel matches.

No CSS edit was supported by the evidence. Earlier sweeps already rejected fake Tools content, clipping footer controls and changing pane backgrounds merely to fit different objects. The current focused frame, toolbar, clock and comparator run passed eight tests and 312 assertions through the test limiter. Before/after percentages deliberately remain equal rather than claiming a visual improvement. A complete match needs a current uncropped same-state Gaia reference with real pane data, Tools inventory and footer, not invented styling.

### Round 27: Gaia Home source check

Reopened the official public [Europa Chat demo](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) at 10.0s (1662 × 1080). It shows a resource browser behind a drag overlay, not the default map editor. The local authenticated `?home=1` screen at a registered 1662 × 945 viewport places its bar y0–32, Home header y32–104, preview y104–565, tabs y565–615, filters x0–274 and table x274–1662 starting y615. The source is compared with the same 135px vertical offset recorded previously, so an unregistered full screenshot comparison would be invalid.

At pixelmatch threshold 0.1, with no product change: registered Home full `(0,0,1662,945)` **23.242% → 23.242%**, tabs `(0,565,1050,50)` **9.600% → 9.600%**, table `(0,615,1050,300)` **9.184% → 9.184%**, left `(0,615,300,300)` **15.402% → 15.402%**, and filter seam `(200,780,95,145)` **0.457% → 0.457%**. The drag overlay, map preview imagery, artifact data and browser title/classification strip differ, so neither the low seam score nor an invented placeholder would prove 1:1 parity. The previous Home boundary and short-height fixes remain; no new CSS edit is justified by this different-content state. The full public source and temporary screenshot were kept outside the repository.

### Round 27: Globe clock at intermediate short heights

An independent read-only audit found a local frame defect between the existing 240px and 480px viewport tests. At 1280 × 320 in Globe mode the 96px clock leaves map y32–198, but the vertical 212px drawing tool column starts at y−18. Its first action is behind the shared bar and unreachable. Extending the production-style Chromium clock regression to 1280 × 320 reproduced the failure (`expected top ≥32`, actual −18). The normal Map mode at that height has no clock and enough space for the vertical column.

`web/gotham/gaia-frame.css` now reuses the existing horizontal drawing/control rows for clock-present Globe mode at viewport heights 281–370px only. At 371px the existing vertical layout remains reachable; at 280px the existing compact rule still applies. The regression probes 1280 × 371, 370 and 320, 640 × 371, 370 and 320, 320 × 320, and the original desktop/narrow extremes, asserting map/clock separation, toolbar containment and trial pointer clicks on first/last tools, last map control and Go live. Final boundary checks at 281 and 280px also pass. The focused clock test passes 1 test and 80 assertions; combined with the default 1080p frame and Home tests it passes 3 tests and 162 assertions. Biome passed on the two touched code files. No modern public Globe clock or 320px-tall frame exists, so the source pixel score for this responsive state is **N/A → N/A**, not 0% or a claimed 1:1 match. The documented 1920 × 1080 Map frame and its measured crops do not change.

A follow-up probe added the real Collapse control to the clock fixture and found the new horizontal row overlapped its old short-height anchor at 1280 × 320. The added non-intersection assertion failed before the fix. Clock-present 281–370px layouts now place Collapse immediately beside the drawing row (left 220px on desktop, right 4px on narrow screens), using the existing 34px bottom-row gap. The extended clock/default-frame regressions pass together (2 tests, 170 assertions), including trial clicks on Collapse and both tool groups across the viewport sweep. This remains a local reachability fix with **N/A → N/A** public pixels, and does not change the registered desktop Map layout.

The same fixture now opens Selection at desktop widths with the clock visible. At 1280 × 480 the previous pane extended to y274, past the right map-control stack's y176 top. The new pane/control separation assertion and first map-control trial click reproduce that obstruction. For clock-present desktop layouts above 370px high, Selection now reserves the clock's additional 96px below it (276px instead of 180px total reserve). Narrow overlay rules and compact short-height rules are unchanged. The focused clock sweep passes 1 test and 114 assertions, with first/last map controls and Collapse pointer-reachable. This is another local overlay correction, **N/A → N/A** against absent same-state Globe footage; the 1920 × 1080 Map-mode pane stays 288 × 748.

### Round 27: intermediate short Map frame

A third independent production-build audit found that Map mode at widths 641–1199px and short intermediate heights lets the bottom drawing column rise into the wrapped floating buttons. At 1199 × 340 the tool column intercepts both Basemap and Drawing tools; at 641 × 371 it intercepts Drawing tools. Extending the production-style toolbar regression with the real seven-button column reproduces a Basemap trial-click timeout at 1199 × 340. The responsive frame now uses the existing horizontal lower tool/control rows for widths 641–1199 at heights ≤385px, and moves Collapse beside that row. It does not affect the registered ≥1200px desktop arrangement or narrow ≤640px overlay. Basemap, Drawing tools, first/last lower tools and Collapse are pointer-reachable at 1199 × 340, 641 × 371, 1199/641 × 385, and the 1199 × 386 normal-layout boundary; toolbar plus default-frame tests pass 2 tests and 98 assertions. No public matching short frame exists, so this responsive state's product pixels are **N/A → N/A**.

### Round 27: Gaia Home at 601–735px viewport height

A second independent mounted Chromium audit found that Gaia Home's artifact table collapses just above its old 600px compact-height breakpoint. At 1280 × 601, the preview occupies y104–551, the 50px tab strip occupies y551–601, and `.gx-gh-table` is 0px high while its first deck row begins at y637. The row is inaccessible by pointer. At 1280 × 600 the old compact rule makes the row reachable. Extending the existing Home production-style frame regression to 1280 × 601 reproduced `table height 0`, failing its ≥120px assertion.

The existing compact Home treatment now starts at heights ≤735px instead of ≤600px. It limits the preview and keeps the artifact table ≥120px tall and pointer-reachable at 1280 × 601, 615, 720 and 735; 736px uses the normal layout and is also reachable. The focused frame regression probes these boundaries plus the old 360px/240px cases (1 test, 24 assertions). The registered public Europa Home target is rendered locally at 1662 × 945, above this breakpoint, so its full/tabs/table/seam percentages remain those recorded above. No public 601px Home frame exists; its pixel score is **N/A → N/A**. This is a local layout/reachability correction, not a visual parity claim.

### Round 27: like-for-like chrome crop audit

Following the operator's same-content guidance, re-opened the original public [Q5 0:15](https://www.youtube.com/watch?v=Q5uVckUvGcQ&t=15s) at 1920 × 1080, captured a fresh authenticated local default map at the same viewport, blocked external map tiles, and ran pixelmatch threshold 0.1 on additional chrome-only regions. The default screenshot has no selected object, so the Selection region, bounded rail, selected text and property rows are explicitly excluded rather than misrepresented as comparable.

| Comparable crop (native coordinates) | Before | After | Meaning |
| --- | ---: | ---: | --- |
| App bar flat band `(700,0,700,31)` | 0.000% | 0.000% | Same empty upper chrome, means RGB14/18/20 source vs17/20/24 local |
| App bar bottom row/map top `(0,31,1920,2)` | 0.182% | 0.182% | Thin shared bar/map rule; content elsewhere differs |
| Blank search-to-tree band `(8,120,312,6)` | 0.000% | 0.000% | Same empty layer-pane fill |
| Empty gap beyond Selection boundary `(1630,32,2,120)` | 0.000% | 0.000% | The local frame has no Selection; a coincidental dark background match only |
| Left/map vertical seam `(324,32,8,1000)` | 16.300% | 16.300% | Map imagery and variable footer contaminate this seam; **not** a like-for-like matched crop |
| Map/status boundary `(400,1050,1100,4)` | 78.045% | 78.045% | Source contains map imagery and local rendering differs; **not** a valid footer geometry proxy |

The first three flat/boundary comparisons are registered under 2% and may be considered matched only for those exact same-content pixels. The full app bar (10.651%), left tabs (12.021%) and floating tools (17.745%) still compare **different glyphs or controls**, while the pictured tab labels and Basemap button are not below 2% as entire surfaces. No inference that the whole Map frame matches is made. The direct operator instruction distinguishes content-only differences from actual same-content chrome; none of the contaminated regions is used to claim parity. No styling change was justified by these cropped measurements.

### Round 27: layer-label rename integration

A detached merge of frame `1c97490cb0` and flows `425fb5621e` merged `gaia-frame.css` without conflicts. The mounted layer-rename regression passed alongside the default 1080p frame, toolbar, Globe clock and Home frame regressions (5 tests, 254 assertions). The test run verifies the registered frame bounds and rename behavior, including transparent hover and active button backgrounds; it does not establish a public pixel match for inline rename. No sibling commits were imported into the frame branch, and the temporary worktree was removed.

## Round 26: app bar seam and map top rule

Reopened the [public Maven demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ) at 0:15 (1920 × 1080) and added the public [CDAO AIPCon 9 talk](https://www.youtube.com/watch?v=yrtDgoqWmgM) at 1920 × 1080. A grayscale signature search over the talk found that 6:45–6:47 is the same Q5 clip (score 1.1 against Q5 0:15 at 96 × 54), and our default frame registers against 6:46 at the same numbers as Q5. 6:48–6:55 shows the same Gaia session with a different right-hand state: a dark overlay spanning roughly x=1500–1910 with rows at y≈80–280 and y≈740–940, different from the 288px Selection pane. 7:00–7:11 is a flat `(20,26,28)` screen with a centred 1106 × 180 dialog, not the map editor. Neither alternative supplies a paired local state, so their before/after is N/A → N/A.

Row scans of Q5 0:15 show the app bar's last row (y=31) at `(12,18,24)`, with no lighter divider, and a bright 1px rule at y=32 spanning the whole body: about `(52,61,75)` over the map, `(54,58,60)` over the tab strip and `(48,54,60)` over Selection. Locally y=31 was the shared bar's `#252a31` bottom border and the map had no top rule. `web/gotham/gaia-frame.css` now sets the bar's bottom border to `#111418`, but only when the body contains `.gx-gaia`, and draws a 1px `#343d4b` non-interactive rule along the top of `.gx-map-area`. The bar height, the 328px pane, Selection at `(1632,32,288,748)`, the rail and all control anchors are unchanged. Alternative bar/rule pairs `#0c1216/#343d4b` and `#0e1216/#2f3742` scored the same or worse (seam band 3.555% against 3.516%).

Mounted Chromium at 1920 × 1080 with external tiles blocked, threshold 0.1, `scripts/apps/compare-gaia-frame.ts`:

| Crop | Before | After |
| --- | --- | --- |
| Full | 51.109% | 50.965% |
| App bar `(0,0,1920,32)` | 13.564% | 11.038% |
| Floating tools `(328,32,72,85)` | 19.248% | 18.105% |
| Right rail `(1865,32,55,120)` | 14.606% | 13.803% |
| Selection header only `(1632,32,288,34)` | 15.135% | 12.214% |
| Selection header/rail `(1600,32,320,34)` | 20.358% | 17.436% |
| Registered Selection `(1600,32,320,748)` | 33.461% | 33.328% |
| Left tabs, left pane, search, status | 12.101 / 5.282 / 5.044 / 6.434% | unchanged |

This mounted fixture has no selected object, so its Selection crops compare map against pane and cannot be mixed with the live selected-frame numbers above. `server/test/gaia-frame.test.ts` now asserts the bar's bottom border colour and the rule's offset, height, colour and `pointer-events: none`. With the old stylesheet it fails on the border colour and with the new one it passes (2 tests, 66 assertions together with the follower frame test).

A rejected trial changed the map's empty background from `#0e1013` to `#141a1c`. It lowered Q5 full to 49.76% only because tile-less fallback colour is closer to the average of the source imagery. That is map content, not frame paint, so it was not shipped. The remaining gaps are unchanged: map imagery and entity data, the missing Weather footer cell, the different Selection content, and the uncropped status strip.

The official [`promote-annotation.png`](https://www.palantir.com/docs/resources/foundry/object-link-types/promote-annotation.png) (3940 × 1744), raised by the flows agent, is a light-theme figure with two side-by-side white panes showing the older Edit shape editor. It has no dark Gaia frame to register against, so its frame before/after is N/A → N/A. The control differences it shows belong to the flows and detail owners.

The public Titanium 1420 × 904 screenshot supplied by the states agent is a mostly white composite with a large light left panel and a darker right area. It is not a standalone Gaia frame at a registrable viewport, so its frame before/after is N/A → N/A.

### Round 26: Selection pane edges and header baseline

A mounted 1920 × 1080 capture with a dropped `places/Amsterdam` object opens the real Selection pane: 288 × 748 at x=1632, with a 34px header, Object type/Primary key/Layer/Links rows, and Links, Details, Properties, Enhancements and Appearance sections. Column and row scans against Q5 0:15 found two frame differences:

- **Pane edges.** The source has no bright left or bottom pane edge: luminance at x=1632 is 23–30 with no step, and the bottom edge falls off smoothly from y=776. Locally the left edge (x=1632) and bottom edge (y=779) were a 1px `#303638` line at luminance 53. `d7a5f3879` sets both borders to the pane fill `#1c2127`, keeping the 1px box geometry. Forced-colors borders are unchanged, and `gaia-rail-forced-colors.test.ts` still passes.
- **Header baseline.** The source "Selection" title ink spans y=47–56 and the right-hand icons y=45–57. Locally they were y=44–52 and y=41–56. `7a8d5c004` adds `padding-top: 6px` to the 34px header, placing the title at y=47–55. Header buttons stay inside the header at y=40–64 and remain hit-testable at their lower edge. A sweep over 2, 4, 5, 6, 7 and 8px found the lowest header error at 6px.

| Crop (selected, mounted, tiles blocked) | Before | Edges | Edges + baseline |
| --- | --- | --- | --- |
| Selection pane `(1632,32,288,748)` | 28.078% | 27.621% | 27.526% |
| Selection header `(1632,32,288,34)` | 10.069% | 9.743% | 7.649% |
| Lower pane `(1632,717,288,63)` | 9.265% | 7.336% | 7.336% |
| Upper pane content `(1632,66,288,400)` | 38.468% | 38.148% | 38.148% |
| Full frame | 50.209% | 50.161% | 50.151% |

A darker pane fill `#151b1d`, matching the source's empty-area `(21,27,29)`, was rejected: the pane worsened to 29.059% and the upper content to 39.596%. The remaining pane difference is the source entity's content: different rows, a thumbnail and a different property list. Layer tree rows already match the source's 28px pitch (source rows y=131, 159, 187, 216, 244, 272, 300; local rows at 28px from y=157), so their residual is row content. `gaia-frame.test.ts` asserts the blended border colours and the 6px header padding.

### Round 26: missing Tools tab

Q5 0:15 shows three left tabs: Map layers (ink x=21–96), Data sources (x=136–222) and Tools (x=261–308), with ink at y=48–62. Locally only Map layers and Data sources render. Commit `e41cf42f1` removed the Tools tab when its Save, New map, timeline, altitude and saved-maps rows moved to the File menu and status bar, while `gaia-frame.test.ts` still declares a Tools tab in its static fixture. An in-page trial cloned the Data sources tab as a third "Tools" tab. It worsened the tab crop `(0,32,328,42)` from 12.101% to 13.008% and the third-tab region `(240,32,88,42)` from 5.952% to 8.902%, because local tab pitch and glyphs differ from the source. No public page lists the modern Tools tab's contents, and the geospatial guides only mention Tools as an unrelated product page. Restoring it would mean either an empty tab or duplicating File menu actions, so it remains a documented gap. A real fix needs the Tools tab's actual tool inventory.

### Round 26: floating button caret spacing

In Q5 0:15 the Basemap button's icon ink spans x=342–355 and its caret x=361–365. Locally the icon was x=341–356 and the caret x=365–368, because the 4px flex gap sat between icon and caret. A re-download of the same 1920 × 1080 stream was byte-identical to the earlier frame. `gaia-frame.css` now sets the Gaia floating buttons to `gap: 0; padding: 0 10px 0 8px`, which keeps the 49 × 28px box at `(332,38)` and `(332,70)` and puts the caret at x=361–364. Paddings `0 9px`, `0 9px 0 8px` and `0 8px 0 9px` and a 1px gap scored worse.

| Crop | Before | After |
| --- | --- | --- |
| Floating tools `(328,32,72,85)` | 18.105% | 17.745% |
| Basemap button `(332,38,49,28)` | 10.933% | 10.131% |
| Drawing tools button `(332,70,49,28)` | 9.548% | 8.746% |

The frame test asserts the gap and padding and fails on the previous stylesheet.

A footer-height sweep re-checked the status strip. Viewport heights 1088, 1092, 1096, 1100 and 1104 trade the basemap footer crop `(0,1000,328,54)` (11.935% at 1080, 11.032% at 1088, 9.925% at 1092) against the status strip `(0,1054,1920,26)` (6.434% at 1080, 14.4% at 1088, 19.1% at 1092). Both cannot improve together at one viewport, which confirms that the source's footer is cropped and the bottom rows cannot be matched honestly.

### Round 26: right map control pitch

Row and column scans of Q5 0:15 at x=1880–1916 place the right control groups at x=1882–1914, the same 32px width as ours. Their vertical layout differs. The first group spans y=905–967 with icon ink at y=914–927 and y=944–958, a 30px button pitch. The second group starts at y=972, and a third starts at y=1058, continuing past the cropped bottom edge of the frame. Locally three 46px groups with 22px buttons sit at y=902, 954 and 1006, ending at y=1052 above the status bar. A trial with 31px buttons and 4px gaps had to start the stack at y=852 to stay above the status bar, and worsened the right-controls crop `(1850,800,70,254)` from 10.984% to 19.179% and `(1868,895,52,159)` from 23.125% to 24.891%. Matching the source pitch at the source position would place the third group behind the status bar, the same clipping that the drawing-column trial rejected. The 22px pitch therefore remains. This is another consequence of the cropped source footer, not a matched surface.

### Round 26: Selection header icon row

With the native baseline committed, the Selection header's first three action icons already register against Q5 0:15 within a pixel: source ink x=1809–1822, 1834–1848, 1859–1873, local x=1807–1822, 1833–1848, 1859–1874. Only the trailing close glyph differs, source x=1895–1903 against local x=1899–1908, and the source shows no divider before it, while ours draws a `#404854` 1px rule at x=1885. A 10px right padding moves the close glyph onto the source position (x=1895–1904) but drags the other three 4px left, so the header crop `(1632,32,288,34)` worsens from 7.649% to 9.140% and the icon strip `(1790,36,130,30)` from 9.128% to 12.872%. Darkening the divider as well still gives 8.967% and 12.436%. The source entity has a different action set, so one shared padding cannot place four icons at once. The current padding stays, and the header icon row remains above 2% on content, not on measured geometry.

### Round 26: bounded rail with Selection open

A mounted capture with a dropped object selected scores the bounded rail `(1598,38,32,92)` at 15.523% and the registered rail `(1600,32,32,120)` at 12.604%, against 56.963% and 41.406% when no object is selected (the earlier crops then compared an empty map to the rail). The 32 × 92px box at `(1598,38)` and its three 30px buttons at y=39, 69 and 99 match the source stack, which runs from the bright top edge at y=38 to y=130. Icon ink differs by glyph: source y=46–60, 79–89 and 108–122 against local y=46–62, 77–90 and 109–118. The second source glyph is shorter and the third is taller, so these are different icon shapes and not offsets. No spacing change is justified.

### Round 26: status strip text position

A rescan of the bottom rows of Q5 0:15 over x=400–1500 shows map colour (median luminance 32–33) down to y=1070. Status text ink starts at y=1071 and is still rising at y=1079, the last row of the frame: label runs at x=335–367, 536–666 and 1799–1905. The source strip's text therefore starts about 17px below where ours does, at y=1054 plus padding, and its bottom is outside the recording. This agrees with the viewport-height sweep above: the source frame is the top 1080 rows of a taller window, so its footer and status geometry cannot be registered. The status strip stays a documented evidence gap.

### Round 26: Globe Filters and Board panes

Q5 0:15 and the other Gaia sources show the map editor in Map mode only. Globe mode's Filters (240px) and Board (320px) panes and its bottom clock still use the navy palette from the earlier globe build (`#092437` fill, `#0f3866` Filters header, `#203c5f` borders), while the pictured Map-mode panes use neutral `#252a31` and `#1c2127` fills with `#111418` borders. No public frame shows Globe mode, so restyling these panes toward the Map-mode palette would be a guess and could not be scored. They stay as built, marked N/A → N/A. If a Globe frame appears, the Map-mode seam, header and fill values measured above are the first things to compare.

### Round 26: left tab indicator

At x=40 the Q5 0:15 Map layers indicator is brightest at y=72–75, with antialiased edges at y=70–71, so it is about 4px tall and ends where the tab strip meets the search area. The local Blueprint indicator was 3px at y=71–73. A sweep of heights 3, 4 and 5px with downward offsets 0–3px found the best match at 4px with `margin-bottom: -2px` (y=72–75):

| Crop | Before | After |
| --- | --- | --- |
| Indicator band `(0,64,120,16)` | 17.500% | 7.604% |
| Left tabs `(0,32,328,42)` | 12.101% | 12.108% |
| Left search `(0,74,328,46)` | 5.044% | 3.851% |
| Full frame | 50.965% | 50.955% |

Neighbouring trials: 4px/−1px gave 12.344%, 3px/−2px 12.708%, and 5px/−1px 16.563% on the band. The forced-colors rule still paints the indicator in `Highlight`, and its test passes. The frame test asserts the 4px height and −2px offset and fails on the previous stylesheet.

### Round 26: left tab label baseline

The Q5 0:15 tab label and icon ink spans y=48–62, while the local labels spanned y=45–60. A 2px top padding on the Gaia tabs moves them to y=46–61. Because the tabs stretch to the strip height, the 42px strip, the indicator at y=72–75 and the search box are unchanged. Paddings of 3px and 4px scored worse.

| Crop | Before | After |
| --- | --- | --- |
| Left tabs `(0,32,328,42)` | 12.108% | 11.556% |
| Label band `(0,40,328,26)` | 18.117% | 17.226% |
| Full frame | 50.955% | 50.952% |

The remaining tab difference comes from the missing Tools tab and different label glyph widths. The frame test asserts the 2px padding and fails on the previous stylesheet.

### Round 26: Selection body rows

Row-run scans of the source Selection body (x=1640–1910, ink above luminance 110) give text bands at y=84–116, 139–151, 160–169, 182–193, 202–213, 223–232, 269–278, 310–321, then a large image block at y=332–489 and further bands at 500–514, 534–548, 578–592, 610–617, 636–644, 657–668, 685–692, 722–735 and 755–769. The source object has a title block, six property rows, two headings, a 157px thumbnail and a long properties list. The local selected object (a dropped Place) has a 34px title block, four property rows, Links, Details, Properties, Enhancements and Appearance sections and no thumbnail. Heading and row positions therefore differ by content, not by spacing, and registering them would only fit our layout to a different object. This is recorded as the Selection content gap; the header baseline and pane edges above are the only parts of the pane that are object-independent.

### Round 26: menu word baseline in the shared bar

Menu word ink in Q5 0:15 spans y=9–22 and the local words y=8–23. A top padding of 1, 2 or 3px on the shared bar buttons moves the local ink to y=9–24, which overshoots at the bottom, and improves the bar crop `(0,0,1920,32)` only from 11.038% to 10.970%, 10.921% and 10.841% respectively. The menu strip `(350,0,350,32)` moves from 14.750% to 14.116% at best. Those differences come from glyph size and weight, not offset, and the bar is shared shell markup owned by the shell agents, who have agreed that the Gaia bar differences are title and action content. No change was made to the shared bar beyond the Gaia-scoped bottom border.

### Round 26: source noise floor

To check whether the remaining crop differences could be compression noise, the 0:14 and 0:16 frames of the same Q5 clip were compared with 0:15 at threshold 0.1. Against 0:16 every frame crop scored 0.000% (full frame 0.592%, from the moving map). Against 0:14 the crops scored: app bar 0.907%, left tabs 1.416%, search 0.106%, Selection header 1.420%, floating tools 0.539%, rail 0.849% and status 0.040%. The source's own frame-to-frame variation is therefore at most 1.4% on any frame crop and usually 0%, so the local residuals (app bar 11.04%, tabs 11.56%, Selection header 7.65%, floating tools 17.75%, rail 15.52%) are glyph, icon and content differences, and cannot be dismissed as noise. This is also why none of them is claimed as matched.

### Round 26: G-Cloud 15 page 17 proportions

Extracting image 110 (1203 × 616) from the G-Cloud 15 PDF with PyMuPDF and scanning edges gives a top bar that ends at about y=33 of 616, a left pane edge at x=244 and a light-grey content region near the bottom. Scaled to a 1920px width these become a 53px bar and a 389px left pane, against the modern 32px bar and 328px pane in Q5. The page is a different product generation at a different density, so its proportions cannot be used to re-derive frame sizes, and its frame before/after is N/A → N/A. The earlier detail notes reached the same conclusion from OCR.

## Round 25 revalidation

The primary public frame remains the Maven demonstration at 0:15, 1920 × 1080. The current measured anchors still agree with that source: a 32px app bar, 328px left pane, floating Selection at x=1632 with width 288px and height 748px, bounded right rail at x=1598, and the first floating map action at `(332,38)` with size 49 × 28px. Reopening the official 2900 × 1762 `map-interface-overview.png` found a Foundry Map screen with a taller top bar, catalog at left, inspector at right and a timeline along the bottom. It is a useful related geospatial reference but not the Gaia frame or a reason to alter these Q5 registrations.

No new same-state public frame was found for Filters, Board, open menus, Globe clock, narrow or short viewports. Their visual comparisons remain N/A rather than invented parity scores. The current diagnostics therefore remain the prior paired results: rail fixture 24.896% → 11.849%, Selection header 9.824% → 8.017%, Home full crop 23.300% → 23.095%, Home tabs 11.006% → 9.752% and Home table 10.067% → 9.299%. The live Q5 diagnostics are unchanged at 60.758% for the default full frame and 55.598% for a different-data selected frame. No further product CSS change was evidence-backed.

A later public engineering article, [Redefining Real-Time Map Collaboration](https://blog.palantir.com/frontend-engineering-at-palantir-redefining-real-time-map-collaboration-8845ebb928d1), supplies a direct 854 × 480, 29.25-second Follow Along GIF and two interaction diagrams. It describes followers tracking cursor, viewport and selection and explicitly says Follow Along hides many map controls and accessory side panels to avoid distraction and accidental interaction. Follow Along is now implemented for authenticated saved maps: a leader shares camera, geographic cursor and selection snapshots, can hand control to a follower, and expires after 15 seconds without a leader heartbeat. The follower frame removes the left and accessory panels and ordinary map controls, makes the GL and SVG map surfaces inert, and retains a keyboard-reachable Leave control; forced colors preserve the control and selection boundaries. The published GIF is a different size and data state, so its pixel comparison remains N/A → N/A rather than a Q5 baseline. Focused controller, camera, session and authenticated API verification passes 23 tests with 453 assertions. The authenticated two-user Chromium fixture also passes 1 test with 33 assertions: it grants a second account map access, synchronizes selection, camera and geographic cursor, fits the follower after resize, checks the reduced desktop, 320 × 568 and forced-color frames, leaves by keyboard and rejoins for handoff. Sessions are process-local and intentionally ephemeral; multi-instance deployment still needs shared ephemeral transport.

Another public engineering article, [Building a Backend-less Cross-Application API](https://blog.palantir.com/), embeds four direct modern 2562 × 1260 Gaia/Workshop GIFs. They show a split-app frame in which Workshop selection updates Gaia, Gaia Controller buttons change the map viewport and filter, Shared State synchronizes a selected building before a Draw Circle command opens Gaia annotation, and an agent navigates and annotates the map. These establish real side-by-side and command-driven Gaia states, but the Gaia half has a narrower embedded viewport, different app shell and different workflow content from Q5. They are therefore N/A → N/A as frame pixel comparisons, not valid full-screen resize targets. The local workspace handoff and annotation flows cover only part of this behavior; a general Shared State/Commands cross-app framework is a separate functional gap and cannot be represented by frame-only styling.

The frame, Home and toolbar regressions passed. The clock and narrow status reachability tests initially timed out while Playwright waited only one second for stable trial clicks on the loaded host; all preceding geometry assertions passed. Their existing click budgets are now five seconds, consistent with the other frame fixtures, and the focused rerun passed 2 tests with 34 assertions. This changes no product pixels. A later independent read-only audit found no additional source-backed frame correction, and a concurrent eight-file browser sweep saturated Chromium rather than reporting a geometry failure; four fixtures passed and four timed out under host load. No assertion or product change followed that batch. The official reference, downloaded frame and all other temporary material remained outside the repository.

## Public sources

Four videos were downloaded at 1080p or below. Searches covered Gaia demo, Gaia developer deskside, Gotham product walkthrough, Gaia AIPCon/DevCon and Gaia 2025 map demo.

| Source | Timestamps examined | Use |
| --- | --- | --- |
| [Public Maven demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ) | 0:05, 0:12, 0:15; ten-second sampling of the remaining video | Primary reference: at 0:15 the full 1920 × 1080 frame contains Gaia with Map layers, Data sources, Tools and an open Selection panel. Other portions show video and other apps. |
| [Gotham defense decision-making demonstration](https://www.youtube.com/watch?v=rxKghrZU5w8) | 0:00–5:20 sampled every ten/twenty seconds; 1:40 and 3:40 extracted separately | Older app chrome, often filmed at an angle or composited with other content. Not used for geometry changes. |
| [Embassy evacuation demonstration](https://www.youtube.com/watch?v=NaZmhnj-Q-o) | 0:15–3:45 sampled every thirty seconds; 1:50 extracted separately; map at 2:45 and 3:15 | Older map workspace includes a title/sharing block above the tabs. Not evidence that the modern app needs that extra block. |
| [Ivory-trade investigation](https://www.youtube.com/watch?v=_Q8bwhAW2Mg) | 0:15–6:45 sampled every thirty seconds | Older desktop toolbar and Selection views. Rejected as a current Gaia geometry reference. |

The [public Gotham product page](https://www.palantir.com/platforms/gotham/) was fetched without authentication. Its Europa CMS also exposes [`Group_31_copy.png`](https://images.ctfassets.net/xrfr7uokpv1b/4qybiLQUeeCmeWnGlClyel/db470435ed7680de21c77d304cedb1b9/Group_31_copy.png), a 1546 × 1081 older Example Map still with browser chrome, File/View/Support, classification, Map layers/Data/Tools, Find, live entities and Weather. The official Europa intro video was sampled at one second and contains branding plus oblique Graph, not a directly comparable Gaia interaction. The still is useful historical evidence for tabs and Weather but is not a current Q5 geometry target. The product page provides product context, not sufficiently precise frame dimensions. Follow-up research also checked the public [G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), whose Gaia figure is embedded as JPEG object 105 at 1153 × 591, and the official Foundry Map documentation images [`map-interface-overview.png`](https://www.palantir.com/docs/resources/foundry/map/map-interface-overview.png) and [`map-overview.png`](https://www.palantir.com/docs/resources/foundry/map/map-overview.png). A later [G-Cloud 15 Gotham service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) also contains a 1203 × 616 Gaia map with neighborhood layers and drawing at page 17. These are useful high-resolution detail references, but they show different app generations, states or Foundry Map rather than the exact modern Selection frame. No instance, stack or sign-in page was opened on an external service.

## Round 24: frame borders and fills

Reopened the [public Maven demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ&t=15s) at 0:15 (1920 × 1080, no crop) and the [public Europa Chat demonstration](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) at 0:10 (1662 × 1080, registered to the existing `(0,135,1662,945)` Home crop). The latter is the older artifact browser, not the map editor. The full-resolution geospatial guide stills linked below show a different shell or map state. They corroborate the tab and Weather surfaces, but are not substitutes for the 1080p frame.

The native map frame shows a bounded three-button rail beside Selection. Its outer edges are approximately x=1598–1629 and y=38–129. It also shows a thin upper rule on the left tab strip and Selection header, and subtler borders around the floating controls. The existing rail had gaps between buttons with no enclosing border. `db1d3d24e` groups them in a 32 × 92px frame, retains the 2px gap beside Selection, and adjusts the Gaia-only tab, Selection and control paint. It preserves the 32px app bar, 328px left pane, 288 × 748px Selection pane and 34px header, as well as the Basemap anchor and drawing/control sizes. No shared JSX or workflow changes were made.

Paired 1920 × 1080 Chromium **CSS fixture** comparisons against the native map source, pixelmatch threshold 0.1. The fixture holds content constant with production styles, but uses a flat map and simplified controls. These are not live-app parity scores:

| Surface and crop | Before | After |
| --- | ---: | ---: |
| Rail `(1600,32,32,120)` | 24.896% | 11.849% |
| Selection and rail `(1600,32,320,748)` | 24.549% | 24.314% |
| Selection header `(1632,32,288,34)` | 9.824% | 8.017% |
| Left tabs `(0,32,328,42)` | 12.848% | 11.418% |
| Floating tools `(328,32,72,85)` | 11.928% | 10.131% |
| Drawing tools `(328,820,90,234)` | 6.956% | 5.774% |
| Right controls `(1850,800,70,254)` | 6.670% | 5.776% |

A local server capture on port 8900 at 1920 × 1080, before the change, scored 51.093% full-frame, 13.429% app bar, 13.836% tabs, 3.857% search, 12.173% basemap footer and 6.328% status. That capture has no selected entity and external tiles were blocked; it cannot be paired with the fixture numbers. A fresh live Selection before/after could not be captured reliably under host load and remains unmeasured this round. For Home, the earlier dark-fill trial (`#101114`/`#2a2f3a`/`#16171c`/`#1d1e25`) worsened the live crop from 23.450% to 25.300% and was rejected. A subsequent scan of the native Europa Chat 0:10 still identified the `#121318` tab-strip bottom divider (matching the sidebar seam) and `#242830` table-body surface. `b43533191` applies both in `web/gotham/gaia-home.css`, verified with `scripts/apps/compare-gaia-frame.ts --home` at 1662 × 945 against the native 1662 × 1080 frame (`yOffset = 135`, threshold 0.1, paired CSS fixture with bundled Source Sans Pro fonts): `full` 23.300% → 23.095%, `tabs` `(0,565,1050,50)` 11.006% → 9.752%, `table` `(0,615,1050,300)` 10.067% → 9.299%, `left` `(0,615,300,300)` 15.547% → 15.461%, and `filterSeam` `(200,780,95,145)` 0.457% → 0.457%. `server/test/gaia-home-frame.test.ts` passes 18 assertions. The drag overlay, map preview and artifact data still differ, so this is partial improvement, not parity.

The focused frame, toolbar, clock, Home and comparator suites passed 8 tests with 275 assertions. Globe, pane focus and long-menu fixtures passed; the narrow status fixture passed on isolated rerun. The mounted Basemap popover rerun timed out after one assertion. Biome passed for the touched code. The missing Weather surface needs a real data and interaction contract; matching the footer needs an uncropped reference. Unpictured open states and Filters/Board remain N/A, not matched.

### Forced-colors rail and Home

The bordered map rail clipped Blueprint's outward keyboard focus outline. Chromium also rendered pressed and idle rail controls with identical colors in forced-colors mode, and suppressed the inset shadows used for the tab and Selection header seams. `3efada70d` moves the rail focus outline inside its bounds, uses system highlight colors for the pressed button and its focus outline, and substitutes system-color borders for the missing seams. The rail regression failed on the original positive outline offset, then passed with six assertions. The ordinary frame regression passed alongside it.

The same forced-colors check found that Gaia Home lost its selected tab underline and active filter fill. `2c9765f36` adds a bottom border to the active tab and a left border to the active filter in forced-colors mode only. The Home frame regression verifies both markers along with the existing desktop bounds and narrow tab access (11 assertions). Both changes pass Biome. Neither reference shows forced colors or keyboard focus; before/after product pixels are N/A → N/A for these states. The ordinary reference measurements above are unchanged by these checks.

`d2ddcf750` extends the rail check to grouped drawing and map controls. Chromium reported the same outward 2px focus offset inside their clipped containers and lost active paint in forced colors. The controls now use inset focus outlines, and system highlight colors distinguish the selected map tab and active Globe rail, drawing, floating and status controls. The scoped Chromium fixture failed on the original drawing tool focus offset, then passed all 12 assertions after the change. Biome passed. Neither source shows these focus or forced-colors states, so the product comparison is N/A → N/A.

`d2fbeae1e` extends the forced-colors rules to Gaia's map, Filters, Board and Home search inputs. In forced colors, `.gx-left-search` and Home's `.gx-gh-tabs .bp6-input` lost both their resting boundary and focus ring (relying on background fill and `box-shadow`), while `.gx-fp-find` and `.gx-bp-search` lost their focus rings. Resting `1px solid CanvasText` and focused `2px solid Highlight` outlines now preserve all four inputs without changing default dark-mode pixels. Both regressions failed on `0px` outline before the change and pass together (2 tests, 29 assertions). Biome passed. Forced-colors product pixels remain N/A → N/A.

`742057643` keeps the map notice boundary visible in forced colors, including when the notice hosts an Undo action. The CSS fixture failed with no outline before the fix and passed with a 1px system-color outline afterward (17 assertions). Normal colors and Undo behavior are unchanged. No matching public notice frame is available (N/A → N/A).

`574fca1bb` insets keyboard focus rings (`outline-offset: -2px`) on scrollable Gaia tree rows (`.gx-tree button.gx-tree-row`), Selection/Object list rows (`.gx-sel-scroll .gx-sel-linkrow`) and Home artifact rows (`.gx-gh-table .gx-gh-row`), preventing left/right/top clipping by their `overflow: auto` scrollports without changing idle paint. Both regressions failed on `outlineOffset: 2` before the fix and passed afterward (`gaia-rail-forced-colors.test.ts` + `gaia-home-frame.test.ts`: 2 tests, 35 assertions; Home isolated rerun after selector tightening: 1 test, 16 assertions). Biome passed. Public focus pixels remain N/A → N/A.

`6606fc18c` extends the same inset focus ring (`outline-offset: -2px`) to scrollable Globe Filters rows (`.gx-fp-scroll .bp6-button.gx-fp-row`) and portaled Legend rows (`.gx-legend .gx-legend-row`), and adds a `1px solid CanvasText` forced-colors outline on `.gx-draft-hint` so the drawing prompt keeps a visible edge in forced colors. The CSS fixture failed on `outlineOffset: 2` before the fix and passed with 22 assertions afterward (verified with `--config` empty preload to skip unneeded DB setup under host load). Biome passed. Public focus/forced-colors pixels remain N/A → N/A.

The flows branch adds an Undo control inside the notice. `3047c1813` preserves its pointer access without making the surrounding notice intercept the map. The forced-colors fixture passed an Undo pointer-actionability check via the limiter with a temporary DB-free preload and a 90-second timeout. After the notice outline moved to a separate CSS block in `2b90198ac`, the first rerun hit a transient 5s trial-click timeout under host load, and a clean follow-up rerun passed all 22 assertions including the rail and Undo trial clicks. Pairwise merge-tree checks are clean against the detail, states and flows branches. This integration check has no paired public notice frame (N/A → N/A).

Final focused verification after the notice integration: frame geometry, Home frame, registered crop and output-safety tests passed together (7 tests, 258 assertions via the limiter, temporary DB-free preload). The real mounted Basemap popover fixture still timed out during initial localhost navigation before checking menus on the saturated host. No assertion was removed or weakened.

A final independent read-only review found no further evidence-backed frame correction. It confirmed the measured Selection bounds, bounded rail, header seams, floating controls and Home registrations in the current CSS. It also identified the stale footer-match claim and the older x=1600 rail crop: the latter omits two pixels at the left of the newer x=1598 bounded rail. The findings table now distinguishes local footer geometry from established reference geometry; `boundedRightRail` remains available for tighter comparisons. A pointer-hover probe in forced colors retained selected cues on rail, Globe rail, floating buttons, drawing tools, status controls and Home controls, so no additional CSS change was justified.

### Short Gaia Home

At 1280 × 360 and 320 × 240 the preview consumed the available height and left the artifact table with a 0px scrollport. `15b562a50` makes Home vertically scrollable on short screens and reserves space for the artifact table. The Chromium frame fixture now follows the viewport height: it failed on the zero-height table before the fix and verifies that the first artifact row is reachable at both sizes afterward (15 assertions). The 1662 × 1080 geometry assertions still pass. The Europa reference shows no short viewport, so this is a usability fix with N/A → N/A product pixels.

## Earlier frame replay

I reopened [the public Q5 demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ) at 0:15 at 1920 × 1080 and sampled every five seconds across its 112-second duration. The Gaia screen is a brief map/Selection cut; the surrounding scenes are other applications or video content. It shows the shared app bar; Map layers/Data sources/Tools tabs; map search, expanded layers, Weather and basemap footer; floating upper basemap/drawing actions; lower drawing tools and compass; right rail; open Selection with entity/property/links sections; map controls and bottom status labels. It does **not** show open basemap, drawing, Legend or Bookmarks menus, loading/error/empty map states, tooltips, dialogs, narrow layout, or collapse/reopen interactions. Those frame states remain N/A → N/A against this source. The open Selection control was independently exercised in authenticated Chromium by expanding Airport and choosing Amsterdam. The video does not reveal the preceding click, so identical flow is not claimed.

A fresh authenticated 1920 × 1080 Chromium run against an isolated database and the exact original video frame gives the following *current-state diagnostic*, pixelmatch threshold 0.1. These are not before/after styling trials; earlier before/after changes remain documented below. Current default map: full 60.758%, app bar 13.055%, left panel 5.192%, tabs 14.634%, search strip 6.151%, bottom status 6.442%, drawing column 10.209%. Current selected-map frame with a different selected object: full 55.598%, Selection `(1600,32,320,748)` 32.920%, Selection header `(1632,32,288,34)` 11.601%, rail `(1600,32,32,120)` 29.818%, right controls `(1850,800,70,254)` 11.839% and bottom status 6.442%. The selected map has different imagery and entity labels; no crop except the previously isolated seam is under 2%. All captures and source frames remained in disposable `/tmp` only. No color/geometry edit is supported by the new comparison.

## Round 23 frame disposition

The current audit re-read all four Gaia footage notes, replayed the primary Q5 0:15 measurements and reviewed the frame stylesheet and mounted geometry fixture against the current merged app. No additional reference-sized paint change is justified. Later local probes did justify the compact viewport and globe-clock occlusion fixes described below; those are usability corrections, not footage parity. At 1920 × 1080 the tested frame still places the app bar at 32px, the left pane at 328px, the floating Basemap control at `(332,38)` with its measured right edge at x=381, Selection at `(1632,32,288,748)`, its header at 34px and the adjacent rail at x=1600. These are the source-backed anchors established below. The remaining large differences are map/data/glyph content or surfaces for which the selected footage has no matching state.

The exact current diagnostics remain: default full frame 60.758%, app bar 13.055%, left pane 5.192%, tabs 14.634%, search 6.151%, status 6.442% and drawing column 10.209%; selected full frame 55.598%, Selection 32.920%, Selection header 11.601%, rail 29.818% and right controls 11.839%. These values are unchanged rather than a new before/after pair. The map-only rectangle still supplies a 5.474% lower bound on the full-viewport mismatch with external tiles disabled, so changing frame geometry cannot honestly produce a sub-2% full-frame result in that fixture.

The initial scoped frame, toolbar, menu, status and comparator suites passed eight tests with 235 assertions. The extended Home, globe and production Tracks frame sweep passed another three tests with 28 assertions after removing a stale fixture database, for 11 tests and 263 assertions total. After the compact frame and globe-clock fixes, the final focused frame, toolbar, globe, clock and real mounted Basemap suite passes five tests with 126 assertions. Basemap and drawing controls, the last drawing action, narrow controls and short-height controls remain pointer-reachable. No `gaia.tsx` or `gaia-panels.tsx` lines were changed, avoiding overlap with the detail, states and flows owners. Public footage still does not establish the open menus, narrow/short layouts or Filters/Board pane geometry; those remain N/A rather than claimed parity.

## Round 22 revalidation

Repeated public video searches for Gaia map demo, AIPCon/DevCon, developer deskside and product walkthrough. Re-downloaded the primary Q5 clip at 1080p and extracted 0:15. Also sampled the public [NGA AIPCon 5 presentation](https://www.youtube.com/watch?v=XzKnUt6NAbw) at 0:15, 1:00, 2:00, 4:00, 6:00, 8:00 and 9:00; its sampled frames did not supply a directly comparable modern Gaia menu or Selection frame. The official geotemporal guide image was fetched again. Image reads still returned attachment metadata only; no visual inspection of these new images is claimed.

An authenticated live server on port 8900 used `fossantir_r22_ref_gotham_gaia_look_frame`, Chromium at 1920 × 1080 and a real Amsterdam selection from Object list. External tile requests were aborted to avoid indefinite screenshot waits, so full-frame/map-content metrics are diagnostic only. Current selected-frame replay: full50.246%, app bar13.049%, tabs14.634%, search3.857%, left pane5.253%, basemap footer12.173%, drawing tools10.209%, right controls11.839%, registered rail29.818%, registered Selection25.635%, Selection header11.601%, Selection seam0%, status6.442%. Before=after for this revalidation, not a styling improvement. The isolated seam does not establish whole-frame parity. Different entity/map data and absent Weather remain.

This replay did expose the authoring-toolbar frame regression corrected below. Nine existing scoped frame/comparator tests initially passed218 assertions; the final eight-file rerun passes10 tests and254 assertions after adding the authoring grid and fixture corrections. The mounted Basemap portal test separately passes at1920,1280 and1200px. A pointer audit checks transparent grid whitespace, which now passes through to the map while controls remain clickable. Biome completes successfully on the touched code files. Every open-state row without public evidence remains N/A, not zero. Scratch footage and screenshots were deleted and the port8900 server was stopped after the measured runs.

### Map-only lower bound on the full-frame score

In a separate 1920 × 1080 Chromium capture using the toolbar test's mounted app and blocked external tiles, the rectangle `(800,300,400,300)` lies entirely inside the map canvas, away from all frame controls. Counting the threshold-0.1 mismatch mask from the **full image** at Q5 0:15 gives 113,509 mismatches inside that rectangle. Those pixels alone account for 5.474% of the 2,073,600-pixel viewport. Even exact agreement everywhere else would not bring this capture below 2% while that map content stays unchanged. This bound is specific to this fixture, not a styling score or an estimate for the same scene rendered with matching imagery. The separate floating-toolbar crop remains measurable regardless of that bound.

## Official geospatial image follow-up

The public [Add Ontology data to Gaia guide](https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/) links two further full-resolution map images: [`add-function-backed-enterprise-map-layer2.png`](https://www.palantir.com/docs/resources/foundry/geospatial/add-function-backed-enterprise-map-layer2.png) at 2794 × 1454 and [`gaia-map-geotemporal-series-sync.png`](https://www.palantir.com/docs/resources/foundry/geospatial/gaia-map-geotemporal-series-sync.png) at 2788 × 1442. I inspected both original PNGs and extracted their visible labels. They show the Map layers/Data sources/Tools tab strip and the Weather/basemap footer, corroborating the already-recorded missing Weather surface. The geotemporal image additionally opens a Selection pane. Both show an older workspace with Order of Battle and different panel/content arrangements; neither shows the modern Q5 0:15 state at a comparable viewport. Scaling these screenshots to 1920 × 1080 would distort the frame, so the before/after pixel diff for *these two reference states* is N/A → N/A, not 0% or an invented parity score. No CSS or panel change was justified by these images. The remaining modern Q5 frame measurements and their before/after scores are below.

A further public [geospatial example workflows page](https://www.palantir.com/docs/foundry/geospatial/example-workflows/) links [`example_supply_chain.png`](https://www.palantir.com/docs/resources/foundry/geospatial/example_supply_chain.png), a 3264 × 1726 older map with Layers/Search/Histogram/Info tabs, File/View/Help and a right-side legend. Its [`example_cop.png`](https://www.palantir.com/docs/resources/foundry/geospatial/example_cop.png) and [`example_work_planning.png`](https://www.palantir.com/docs/resources/foundry/geospatial/example_work_planning.png) depict Workshop dashboards, not the Gaia editor. The remaining guide screenshots `drag-and-drop-foundry-object-set-to-gaia-v3.png` and `geosearch-search-template.png` show a different-era Appearance editor and a configuration screen respectively. None supplies the missing modern open-menu/footer state. Before/after for those cross-generation proxies is N/A → N/A; they must not be stretched to the Q5 viewport and scored as if equivalent.

The public [Create ontology objects from Gaia guide](https://www.palantir.com/docs/foundry/object-link-types/create-ontology-objects-from-gaia/) supplies another direct Gaia source set: [`select-object-map-tool-bar.png`](https://www.palantir.com/docs/resources/foundry/object-link-types/select-object-map-tool-bar.png) shows an open toolbar chooser with **Annotation / Draw annotation** and **Create object**; [`create-shape.png`](https://www.palantir.com/docs/resources/foundry/object-link-types/create-shape.png) shows Polygon/Rectangle/Line/Ring and a shape-creation form; [`edit-object.png`](https://www.palantir.com/docs/resources/foundry/object-link-types/edit-object.png) shows a left Edit shape pane; [`draw-polygon.png`](https://www.palantir.com/docs/resources/foundry/object-link-types/draw-polygon.png) shows drawn polygon coordinates. The open chooser is a small isolated crop without the 1920 × 1080 frame, and the full-width edit screenshot has older Layers/Data sources and Order of Battle chrome rather than the Q5 modern Map layers/Data sources/Tools pane. Thus these are valid Gaia **workflow and menu-content** references, not comparable geometry/pixel targets for this modern frame. Before/after pixelmatch for this different-generation menu and edit pane is N/A → N/A. The states and flows owners received these links; no inert Create object/shape controls or historic frame widths were added in the frame scope.

## Method and limits

The primary frame has no browser border to crop: comparison rectangle is `(0, 0, 1920, 1080)`. Local Chromium used a 1920 × 1080 viewport at device scale 1. Gaia ran on port 8900 against the isolated `fossantir_r20_ref_gotham_gaia_look_frame` database. The local Selection panel was opened by selecting an actual seeded object from the object list, not by replacing the app with a screenshot.

The image reader returned attachment metadata rather than visible image content in this session, also confirmed by an independent subagent. Consequently this audit uses Tesseract text locations, PNG RGB scans and actual browser bounding boxes. Side-by-side, 50% overlay and pixelmatch diff images were generated and passed to the image reader, but no direct visual inspection is claimed. A human visual pass remains necessary.

Pixelmatch 8 used `threshold: 0.1`, default anti-alias handling and the same reference for both runs. The selected entity, map, video preview, layer contents, title and icons differ. Percentages are diagnostics, not a score of product fidelity.

| Comparison rectangle | Before | After |
| --- | ---: | ---: |
| Full app, `(0, 0, 1920, 1080)` | 61.21% | 60.44% |
| Selection boundary and panel, `(1580, 32, 340, 1022)` | 50.53% | 43.76% |
| Selection header, `(1580, 32, 340, 40)` | 15.59% | 14.26% |

The original geometry-only pass worsened the header crop to 19.15%. A follow-up changed the header/tab surfaces to the darker existing `#1c2127`, which brought the header crop to 14.26%. A later paired same-content pass showed that the left tab crop `(0, 32, 328, 42)` regressed at 15.49%; restoring its original transparent surface improved it to 14.63%. An alternate darker `#181e23` worsened the Selection header to 16.93%, so that trial was discarded. That intermediate live capture was 60.52% full-app and 43.82% Selection; the later corrected floating-frame result is recorded below. The different header controls/text, entity and reference data remain. Differences are substantial, not just compression noise.

Other paired crops used the same local capture with an in-page override restoring the original panel width, header height and backgrounds, avoiding data drift. Coordinates and before/after: left panel `(0,32,328,1022)` 5.24%/5.21%; search `(0,74,328,46)` 6.15%/6.15%; basemap footer `(0,1000,328,54)` 13.44%/13.44%; right controls `(1810,790,110,264)` 84.40%/84.40%; rail `(1865,32,55,120)` 12.55%/9.30%. Neither high differences nor low large-background differences establish parity. The map and Selection entities differ, making the control crops particularly confounded.

## Gaia Home artifact browser

A teammate-provided still from the official public [Europa Chat demo](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) at 10.0s shows a distinct Gaia Home resource browser at 1662 × 1080. It contains All artifacts/Maps/Sheets/Slide decks/Videos tabs, a file table and a map-preview area; an artifact drag preview covers the right side. This does not replace the map editor source. No fifth video was downloaded; the native still was reused from the Chat team's public research.

`?home=1` now opens an opt-in Gaia Home browser backed by real saved maps, sheets, decks and clips, with search and artifact deep links, load-error Retry and empty results. New map returns to the unchanged editor. Plain `/workspace/gaiaHomeApp`, `?map`, `?source` and the Sheets hash alias are preserved. The map editor Tools tab links to Home. This is the first structural implementation, not visual parity.

Initial native 1662 × 1080 local home frame was header y32–104, preview y104–674, tabs y674–724, table headings y724–760. A subsequent browser-chrome registration crops the source at `(0,135,1662,945)` and renders at 1662 × 945. Changing preview basis 570→461px aligns local tabs y565 with source y700 and table y615 with source y750. Paired full crop improves23.69%→23.52%, table11.25%→10.06%, left18.98%→17.15%; tabs10.10%→10.91% worsens. The 461px preview is committed for structural alignment, not a sub-2% result. The source includes browser chrome and a title/classification bar absent from our shared shell. Source table controls start near y700, heading ink y763. Initial mismatches: full 25.81%; tabs `(0,700,1050,48)` 10.40%; table `(0,748,1050,300)` 9.95%; left `(0,700,260,350)` 16.58%; header `(0,100,1662,90)` 22.48%. After adding the source-backed left filter column and selected-tab treatment, same-position current crops are full25.80%, left16.36%, table9.96%. The source/local registered selected-tab crop improves38.25%→27.15%; the broad tabs crop is10.91%. All remain above2% because content and overlay differ. These are initial implementation measurements, not an original-editor before/after pair; the latter would compare different screens. A live browser verified tabs, search empty state and New map navigation. Frame fixture verifies five geometry/reachability assertions. Detail/state teammates are auditing interior tab/row differences independently. A subsequent read-only states audit uses a tighter 77 × 40 crop: reference `(415,712)` against local `(216,577)` at 1662 × 945 gives 32.47%, compared with its original 38.25% diagnostic. Whole 77 × 50 tab crop at source `(415,700)` against local `(216,565)` gives 23.92%. These registrations differ from the earlier 27.15% crop and must not be mixed.

### Home filter-column boundary follow-up

A read-only independent review identified an untested horizontal mismatch in the same public Chat10s still: the filter/table divider is at x=273–274, not the local x=215–216. Native source median colors across y=915–1059 distinguish sidebar `(36,40,48)`, dark divider `(18,19,24)` and table `(29,30,37)`. The source crop `(0,135,1662,945)` does not change x coordinates. Desktop filters now use width274px, background `#242830` and border `#121318`; the narrow116px width remains unchanged. No row content, height or behavior changed.

Paired authenticated Chromium at1662×945 with a real stored deck: full registered app23.545% →23.532%; filter/table boundary source `(200,915,95,145)` versus local `(200,780,95,145)` 0.486% →0.457%; source table `(0,750,1050,300)` 10.167% →10.104%; source left region `(0,750,300,300)` 15.941% →15.533%. A width-only274px trial with the original bright border worsened the seam to1.510% and full23.567%, so it was not used. The low seam score reflects mostly uniform backgrounds; full Home remains far above2% and different data/drag preview still dominates. The updated fixture includes the real filter/table flex container, checks table x274, sampled colors and narrow116px filter/button access; ten assertions pass. This supersedes prior horizontal Home header registrations that assumed the table began x216.

## Outstanding surface inventory

Reopened audit: `git log main..HEAD` was empty because main already contains the earlier frame commits; `git log -8` confirms the commits remain on this branch. Previous fixes and overflow checks do not establish a 1:1 match. The following surfaces still lacked a dedicated before/after reference diff at reopening:

| Surface/state | Available evidence | Before / after status |
| --- | --- | --- |
| App bar frame alone | Modern video 0:15 | 13.62% → 13.62%, crop `(0,0,1920,32)` |
| Left layer panel frame/search/basemap footer | Modern video 0:15 | Full panel 5.24% → 5.21%; search 6.15% → 6.15%; basemap footer 13.44% → 13.44% |
| Floating basemap/drawing buttons | Modern video 0:15 | 55.01% → 60.97%, crop `(328,32,120,90)`; map/content differs |
| Bottom drawing tool column, compass | Modern video 0:15 | Earlier 41.60% → 45.55%; current registered capture 10.209%, crop `(328,820,90,234)`; toolbar/footer geometry still differs |
| Zoom/3D/map controls and right rail | Modern video 0:15 | Controls 84.40% → 84.40%; rail 12.55% → 9.30% |
| Full-width footer/status bar | Modern video 0:15 | 6.64% → 6.64%, crop `(0,1054,1920,26)` |
| Selection pane open; headers/properties/links expanded or collapsed | Video 0:15; G-Cloud 15 page 17 is a different authoring state | Open frame diff recorded from video; section state/detail work owned by other Gaia agents |
| Map layers expanded/collapsed, filtered, hidden, loading or empty | Modern video and PDFs show populated layers | Frame for loading/empty/filtered variants has no confirmed reference |
| Data sources and Tools tab contents | Labels visible in reference, contents not shown | No matched reference yet |
| Basemap menu from panel footer and floating button | None among selected modern frames | No matched reference yet |
| Drawing-tool popover, active drawing and completed measurement hints | PDF shows drawing, not our full menu | State/flow agents own interaction; exact menu frame remains unverified |
| Legend and Bookmarks popovers, empty and populated | No matched reference | Scroll fixes tested, not pixel-matched |
| Object list aside and empty list | No matched reference | No frame diff yet |
| Comments rail state | No matched reference; local rail now opens the Comments pane implemented by the flows owner | Frame pixels remain unverified, N/A |
| Timeline open, filtered and empty | No matching modern Gaia timeline frame selected | No frame diff yet |
| Globe workspace clock/altitude strips, paused/playing states | No matched current screenshot among selected sources | No frame diff yet |
| Globe filter aside, facet search/show-more/date range states | No matched current screenshot | No frame diff yet |
| Globe board aside, search/filter/stage/sort menu and selected card | No matched current screenshot | No frame diff yet |
| Selection actions menu | No matched current screenshot | No frame diff yet |
| Add-layer/source menus and dialogs | Shared live-layer component, no matched footage | Outside frame edits; unverified |
| Shared launcher, File/Edit/View/Insert/Map/Tools/Help, share/search and file dialogs | Shared shell, owned by shell agents | Not claimed matched by this Gaia frame audit |
| Tooltips, hover/focus, disabled controls | Generally absent from selected stills | State agent owns; no reference percentages invented |
| Collapsed side panes, both panes open on narrow screens, short-height controls | No narrow/short footage | Geometry tests only; not footage matching |

A missing reference is recorded as unavailable rather than assigning a meaningless zero or comparing a different state. Under the operator's evidence-limited disposition, absent public states use the adjacent Blueprint surface conventions and count as complete after local interaction/layout tests; their pixel value remains N/A, not 0% or a parity claim. Every measured crop below must state its exact rectangle and viewport.

## Selection geometry correction

A reopened pixel registration pass found that the earlier 320px dock measurement had included the right rail and map controls. In Q5 0:15, Selection is a floating pane from x=1632 to 1920 and from y=32 to about y=780; the map, right rail and lower controls continue behind and below it. Gaia now positions Selection absolutely at the top right, 288 × 748 on a 1080p screen, keeps the map full width, and moves the right rail beside the pane.

| Paired crop at 1920 × 1080 | Before | After |
| --- | ---: | ---: |
| Full app `(0,0,1920,1080)` | 60.52% | 56.92% |
| Selection region `(1600,32,320,1022)` | 41.49% | 39.00% |
| Header/rail region `(1600,32,320,34)` | 12.60% | 14.07% |
| Lower right below Selection `(1632,790,288,264)` | 91.66% | 45.01% |
| Right controls `(1850,800,70,254)` | 74.52% | 25.12% |

A follow-up right-controls trial compared a darker group surface alone and a compact control stack. Darker surface alone barely changed the registered right crop (25.12% → 25.08%); the compact stack (24px controls, no decorative dots, bottom inset 2px) improved it to 13.50%. The tight reference-controls rectangle `(1868,895,52,159)` improved 27.41% → 26.87%, and full app 56.92% → 56.82%. The compact controls were committed with a geometry regression test, retaining all six actions. A final size sweep at 20/22/24/26/28/30px found the 22px pitch had the lowest registered error: right region 11.84%, tight controls 25.10%, full app 56.80%. The 22px pitch is committed, preserves all six actions, and positions the stack at y=902 with height 150px. This is partial improvement, not a sub-2% match.

The header/rail crop worsens because the reference rail position and Selection controls still differ. Live Chromium checks after the change covered Zoom in, Legend open and close, Object list, and choosing an object to reopen Selection. This supersedes the earlier 320px dock result. No surface is below the 2% stop threshold.

## Map search frame registration

A fresh 1920 × 1080 Q5 0:15 capture and authenticated local Gaia with the empty Map layers search field were compared at pixelmatch threshold 0.1. The original search container occupied x8–319, y82–112 while the recorded strip's icon and input begin slightly lower and wider. Scoped `gaia-frame.css` changes the search's top/right/bottom/left margins from `8px` to `10px 6px 6px`, keeping the total vertical margin unchanged and the first layer-tree row at y120. In the same-content in-browser trial, registered search strip `(0,74,328,46)` improves **6.151% → 3.857%**, whole left pane `(0,32,328,1022)` **5.192% → 5.089%**, and tabs stay **14.634% → 14.634%**. A fresh restarted-server capture independently reproduces search x6/y84/315×30 and these crop scores. One-pixel horizontal and vertical alternatives were measured: x5 gives4.573%, x7 gives5.256%; y83 gives4.991%, y85 gives4.374%. Restored no other margin or text style. Fixture regression checks search geometry, unchanged tree y120 and pointer action. Remaining 3.857% reflects text/icon/color/data difference, not verified parity. Palette-only tab/header trials toward native modal RGB21/27/29 worsened measured crops, so they were discarded.

## Floating top toolbar inset

A registered Q5 0:15 crop `(328,32,72,85)` isolates the two floating controls more closely than the earlier broad map-content crop. The original 6px left inset scores 29.069%; 4px scores 26.895%, while 3px scores 28.513%. Top offsets 4px/0px and gaps 2px/0px worsen the crop (31.029%/38.170% and 29.248%/31.062%). Only the 4px left inset was committed. The actual Basemap control is at x=332, y=40; a Chromium geometry and pointer-actionability regression covers it. Different glyphs and map content still prevent a sub-2% result.

A round 22 authenticated replay found that the later object-authoring toolbar had been inserted before these two controls in the same vertical flex column, moving Basemap to y84 and Drawing tools to y116. This regressed the registered crop from the prior 26.895% to 54.526%. At desktop widths the toolbar now occupies an adjacent grid column while the filmed controls keep x332/y40 and x332/y72. The same capture improves 54.526% → 26.650%, and full frame 51.129% → 50.956%. Below 1200px the existing wrapped stack remains, avoiding an unsupported fixed desktop arrangement on narrow screens. A mounted Chromium regression covers anchors, containment, pointer access and the expanded object-type selector at 1920, 1280, 1200, 1199, 760, 390 and 320px. This repairs a measured regression but is still not a sub-2% match.

### Floating button border registration

Across Q5 0:14, 0:15 and 0:16 the upper button has a bright horizontal edge at y38, a lower edge at y65 and a right edge at x380. At 0:15 the median RGB intensity across x334–378 rises from 25.7 at y37 to 64 at y38. This resolves the earlier uncertainty between button ink and the upper edge. At 1920 × 1080, Basemap now occupies `(332,38,49,28)` and Drawing tools `(332,70,49,28)`. Reducing the grid gap by 1px keeps the authoring column at x392. Narrow stacking is unchanged.

Using the unchanged `(328,32,72,85)` comparison rectangle, threshold 0.1, a mounted Chromium map with external tiles disabled reproduces the 26.650% baseline. Moving up 1px scores 23.578%; up 2px scores 22.320%; width 49px alone scores 25.637%. Combining the measured y38 top edge and 49px width scores **21.193%**, reproduced from the committed CSS without overrides. This is a toolbar-crop measurement only, not a new full-frame score. The button glyphs and underlying map still differ. The nine scoped frame test files pass 11 tests with 261 assertions, including the focused Basemap menu dismissal at three desktop widths.

## Findings

| Area | Reference and local comparison | Outcome |
| --- | --- | --- |
| App bar | Reference transition at y=32; local 32px on `#111418` | Already matches geometry. No shared shell edits. |
| Left panel | Reference boundary approximately x=328; local 328px on `#252a31` | Preserved. Compression/color shift is not sufficient evidence to replace existing palette. |
| Selection width/position | Later registration showed x=1600 to 1632 belongs to the right rail column, not the pane | Corrected to a 288px floating pane at x=1632, height 748px at 1080p. |
| Selection header | Reference header spans y=32 through about y=66; local height 38px | Fixed to 34px. Live browser reports y=32, height=34. |
| Selection/header backgrounds | Reference tab strip and Selection header have median RGB near 21/27/30; panel body varies with content. | Round 24 uses `#1c2127` for Selection and tabs. Earlier captures rejected dark tabs; the latest paired CSS fixture improved the registered tab crop 12.848% → 11.418%. These fixture scores do not supersede the historical live capture scores. |
| Footer and floating controls | Local footer remains 26px; the recording does not establish that as product geometry. Right map controls use 22px pitch, with reachable 30px drawing tools unchanged. | Registered control crops improved with the floating panel and compact pitch. The later native scan below contradicts the earlier footer-match assumption; no uncropped frame establishes a replacement. Footer trials were rejected. |
| Filter and board panels | No sufficiently comparable current frame among these four videos or the follow-up PDF/docs images | `gaia-panels.tsx` unchanged. Width, header and palette audit still needs a suitable reference. |

## Implementation and verification

- `web/gotham/gaia-frame.css`: scoped Selection width, header height/background, menu scrolling and short-height control positioning. No other apps' panels are resized.
- `web/gotham/gaia.tsx`: stylesheet import and Bookmarks menu class only, leaving other agents' drawing, row and state work independent.
- `scripts/apps/compare-gaia-frame.ts`: reproducible comparator for 20 rectangles at 1920 × 1080 (including `boundedRightRail` `[1598,38,32,92]`, the registered Selection pane and rail, Selection header and seam) plus `--home` / `compareHomeFrame` for the five registered 1662 × 945 Gaia Home crops against the 1662 × 1080 Europa Chat still (`yOffset = 135`, `620a76c1b`); loads `pngjs` and `pixelmatch` dynamically only when invoked, and ships no reference imagery. Pass an optional trailing path to write per-crop before/after diff PNGs there. `gaia-frame-crops.test.ts` and `gaia-frame-diff-safety.test.ts` pass 5 tests / 189 assertions.
- `server/test/gaia-frame.test.ts`: Chromium layout test checks bar height, left width, Selection width/header height, contrasting header/body surfaces, remaining map width and map expansion when the panel is removed. Uses actual styles; no footage required. Set `PLAYWRIGHT_PATH` if Chromium's Playwright module is installed elsewhere.
- `bun test --timeout 60000 server/test/gaia-frame.test.ts`: one test passed, twelve assertions plus pointer-actionability checks.
- Separate live-app browser checks selected an ontology object and measured the resulting panel before and after. The follow-up color change reduced the header pixel diff while preserving geometry.
- Biome was run over touched frontend and test files. No videos, frames or screenshots are committed.

### Short and narrow collapse handle

A live Chromium audit at 640 × 480 found the collapse handle overlapping the tilt and photo 3D controls by up to 13 × 22px. At widths up to 640px and heights up to 500px, the handle now sits beside both tool columns instead of on top of the right-hand stack. The frame regression checks non-overlap and pointer access at widths 640, 480 and 320px, and retains the original 1920 × 1080 position. At 320 × 568, the left-pane tab strip (`278 / 271`) also overflowed its 272px overlay by 7px; compact narrow tab padding brings the live strip to `271 / 271` with Tools selectable and horizontal scroll as a fallback. No public short- or narrow-screen comparison is available (N/A → N/A); both are local usability fixes.

## Footer sweep

On the same 1920 × 1080 public frame, the current 26px footer crop scored 6.44% on the latest live capture (the earlier seeded capture scored 6.64%). A 30px trial improved its isolated crop to 5.69% but worsened the adjacent basemap-footer crop from 13.44% to 14.02% and displaced the map area. A 24px trial worsened footer to 10.28%, `#252a31` to 15.92% and `#182026` to 7.01%. These trials were discarded; the 26px footer remains. The content and labels differ from the reference; no sub-2% claim.

## Further pane and toolbar audit

A separate Chromium geometry audit checked open panes and toolbars beyond the reference-sized screen. At 1280 × 480, the fixed collapse handle overlaps the seven-button tool column by 22px. At 1280 × 460, the handle is completely covered and map tool buttons intercept its clicks. A short-height CSS guard now places the handle beside the tool column; actual pointer-actionability checks pass at both sizes. At 1920 × 1080 the original position remains unchanged. This is a local usability fix, not a claim that footage establishes responsive behavior.

At 680px width, the older two fixed-width side panes left only 32px for the map. A later narrow-screen overlay fix makes the left pane absolute below 641px, constrains it and Selection to viewport width minus 48px, and repositions rail/tool/collapse controls. An authenticated 320 × 480 check now has a 320px map, a 272px left pane and Selection panel at x=48 with Close selection, Zoom in and Collapse panel pointer-reachable. This is a usability fix, not a reference match because no narrow public frame was found. The footer health cell also retains the Map layers width when the pane is collapsed or replaced by Filters/Board; no public reference establishes whether that is intentional, so it was not changed. At 320px viewport width the footer content exceeded its viewport; it now scrolls horizontally, and a Chromium keyboard test verifies Tracks, Objects and Timeline are revealed on Tab. Desktop overflow remains unchanged. No comparable narrow reference exists. State-specific pane treatments remain with the other Gaia agents.

A narrow keyboard regression also found that Tab could focus a Layers/Basemap control behind the Selection overlay. A narrow-only `:has(:focus-visible)` rule now raises a keyboard-focused left/map area, while Selection with focus rises above both. A Chromium Tab and center-hit-test proves Layers, Basemap and selected-object controls are reachable; a real Basemap pointer click also leaves Selection reachable rather than trapping it behind the map. This has no corresponding public narrow-frame reference and is not counted as visual matching.

The narrow overlay also covers Globe mode: when `.gx-side-rail` is present below 641px, Layers, Filters and Board panes overlay from x=36 and leave a 48px map strip rather than collapsing the map to zero width. At 1920 × 1080 their 328px, 240px and 320px widths remain unchanged.

The modern video and official `add-function-backed-enterprise-map-layer2.png` both show a leading `Weather` cell and divider in the basemap footer. Local CSS contains an unused `.gx-basemap-weather` rule, but Gaia has no Weather pane/query behavior. Adding an inert button solely to lower a crop difference would be misleading; the missing Weather surface remains blocked on implementing its data/query contract.

At 1280 × 240, a further responsive regression reproduced a 2px Selection panel with a zero-height scrolling body, and the first drawing control at y=-1 under the app bar. A height-limited rule now uses horizontal drawing/map-control groups below 281px and reserves separate lower rows for them. A later production probe found the same drawing column beginning at y=-2 at 320 × 240 because the compact rule had been limited to desktop widths. The compact frame now applies continuously from 641px down and the narrow short-height frame uses the horizontal groups too. Selection leaves 72px for the two tool rows above 640px and now leaves the same 72px below 640px when the short-height mode applies; drawing controls occupy the 34px row above map controls instead of overlapping them or the pane. A follow-up hit test found the collapse handle inside the horizontal drawing row at 1280, 760 and 641px and behind Selection after moving it out of that row. It now sits immediately to the right of the drawing row and in the 34px gap above map controls, remaining clickable; the narrow handle uses the same vertical gap and its existing right inset. At 320px the drawing frame begins below the 32px app bar, remains below Selection, and ends within the viewport. The mounted regression checks 1280, 760, 641 and 320px bounds and pointer reachability. The 1920 × 1080 layout remains unchanged. This has no corresponding public short-screen frame, so its visual before/after is N/A → N/A and it does not count as matching.

A subsequent open-menu audit found that Legend and Bookmarks popovers could grow past the viewport: the legend renders one 26px row per ontology type, and bookmarks have no item limit. Both now have a viewport-relative maximum height with internal scrolling and contained scroll chaining. A separate Chromium test renders sixty entries for each, verifies the 464px maximum at a 480px viewport height, and verifies that scrolling reaches later content. This is a local menu reachability fix; no claim is made about exact long-menu behavior in the footage. The two frame test files pass twenty assertions combined.

## Globe clock map-control occlusion

A real mounted-app probe found that the globe clock was absolutely positioned across the bottom 96px of the map at z-index3, covering drawing and map controls. At1920×1080 the clock began y958 while the controls continued to y1052; at320×240 it began y118 while controls continued to y212. This is a local frame defect, not a public geometry target. The clock now occupies a non-shrinking96px flex row after the map, and the map may shrink to the remaining space. Neither the ordinary map editor nor the1920×1080 Q5 target has a clock, so their reference geometry remains unchanged. Public clock-state pixel comparison remains N/A → N/A.

`server/test/gaia-clock-frame.test.ts` fails before the change because map bottom1054 is below clock top958. After the change, map bottom equals clock top, tools stay above the clock and first/last drawing controls, lower map controls and Go live are pointer-reachable at1920×1080,1280×480,320×480,1280×240 and320×240. The combined frame, toolbar, globe, clock and mounted Basemap suite passes5tests126assertions.

## Selection header lower seam

A fresh native Q5 0:15 registration isolates the lower Selection header rule at y=65. Source RGB samples near x=1755–1800 are `(48,54,56)`; the local header lacked that lower rule. A 1px inset shadow `#303638` restores it without changing the 34px header height, text position or scrolling body. Paired Chromium crops: header `(1632,32,288,34)` 11.673% → 11.601%; seam `(1634,63,270,5)` 0.296% → 0%; header/rail `(1600,32,320,34)` 13.796% → 13.732%; pane/rail `(1600,32,320,748)` 34.700% → 34.698%. The seam alone is matched at threshold 0.1, not the whole header or pane. A darker `#151b1e` background trial worsens the header to 15.431% and was rejected. The local selected entity is a seeded aircraft, not the source entity. The Chromium regression verifies the inset rule and unchanged geometry and reachability; 24 assertions pass. Biome checks the two touched code files without errors.

G-Cloud 15 page 17, image 110, shows Layers and object authoring. Independent OCR did not corroborate the earlier Search Results or Select/Add to Layer attribution. It is not a comparable Selection or search-confirmation frame. The Selection seam change above uses only Q5 0:15.

## Drawing toolbar registration follow-up

A fresh authenticated 1920 × 1080 capture registers the drawing-toolbar/compass crop `(328,820,90,234)` at 10.209%, superseding the earlier different-content 45.55% diagnostic but not establishing parity. Source pixel boundaries place the tool column at approximately x=332–363, y=846–1063. Local geometry is x=332–363, y=838–1049 because its seven 30px controls stay wholly above the y=1054 status bar. An injected 31px control / -10px bottom trial aligns the source column more closely and scores 5.831%, but its last control extends to y=1063 behind the status bar: center hit testing succeeds while the lower edge is intercepted. That trial was rejected rather than reproduce source geometry by clipping an action. A non-clipping 29px / 2px-bottom trial scores 7.944% by compressing the column, not by matching its source pitch. The existing reachable 30px controls remain. Source/current/rejected side-by-side, overlay and diff images were generated and passed to the image reader, which again returned metadata only. Pixel scans and browser hit tests, not direct visual inspection, support these measurements. None of the images are committed. A further comparator sweep of the compass `(365,1000,75,64)` gives 9.583% baseline and 7.479% for a 42px compass with -6px bottom, but that also crosses the local footer boundary and was not shipped.

The source does not show a full-width solid status strip starting at y=1054. RGB samples at x=328–1600 continue map colors through the bottom of the 1080px frame; text and controls appear around y=1070 and may be cut by the recording. Local status is a solid 26px strip from y=1054. This contradicts the earlier assertion that the source established that exact footer geometry. Neither moving local actions below the viewport nor shrinking controls to fit the capture is a valid correction. Matching the bottom boundary requires an uncropped public frame establishing the complete status strip and its relationship to the map. A source-backed overlay-footer trial preserved all status actions and let the map fill the underlying space, but the same capture worsened full frame 60.992% → 62.631%, drawing crop 10.209% → 11.496% and footer 6.442% → 61.631%; it was rejected. Merely exposing a different local map cannot establish matched frame geometry. The current status remains reachable and unchanged; its 6.442% diagnostic does not establish geometry parity. A separate basemap-bar background trial at the unchanged local `(0,1018,327,36)` box also fails: the registered `(0,1000,328,54)` crop worsens 13.437% → 14.312% with `#1c2127`, and to 14.442% with `#151b1e`. The tighter lower band `(0,1032,328,22)` improves 30.723% → 29.296%, but the complete bar `(0,1018,328,36)` worsens 20.164% → 21.477%. This inconsistent evidence does not justify a background change. An empty background-only `(200,1034,60,20)` crop scores 0% both before and after at threshold 0.1, illustrating why such tiny uniform crops cannot establish whole-surface parity. No production CSS from these trials was shipped. Four scoped frame/comparator tests pass (135 assertions before adding the two last-tool checks); the extended frame regression passes 23 assertions, including the toolbar bounds and last control's lower-edge hit test.

## Round 28: source recheck

Searched the public video index again with the queries "palantir gotham map 1080p demo", "palantir Gaia map workspace layers", "palantir gotham 2025 map targeting demo" and "palantir AIPCon gotham map layers". The 1080p Q5 Maven demo ([Q5uVckUvGcQ](https://www.youtube.com/watch?v=Q5uVckUvGcQ)) is still the only modern uncropped-width Gaia frame. Downloads of jK5k9_Gql-I and 4Uye0Tr8-bw failed with HTTP 403 or an unavailable format, so no new frame was registered. The other results are older, composited or non-Gaia screens that earlier rounds already rejected.

No CSS or layout change was made this round, so every surface keeps its round 27 before and after number (before = after). The surfaces are the full frame, app bar, tabs, search, left pane, footer, floating buttons, drawing toolbar, right controls and status strip. The 2% bar is not reached on any pictured surface because of unlike map imagery, the selected entity and a cropped footer. The gaps stay as recorded: the Tools tab, the Weather cell and an uncropped footer need a modern uncropped public Gaia capture.

The focused frame and toolbar tests timed out under host starvation (0 pass, 2 timeouts at 60s each, before any assertion ran), so this round carries no new test result. The round 27 passes are the last verified state.

### Round 28: official Map guide assets

Fetched five public Map guide screenshots without authentication from `palantir.com/docs/resources/foundry/map/`: `navigation-bar-map.png` (860 × 616), `map-interface-overview.png` (2900 × 1762), `toolbar-draw-button.png` (4185 × 447), `settings.png` (328 × 367) and `control-panel-map-defaults.png` (2225 × 1158). They show the Foundry Map application, an older surface than the Gaia frame in the Q5 demo, and the image reader returned metadata only, so the checks below are pixel histograms.

- `navigation-bar-map.png`: dominant dark fill is `rgb(38,42,49)` (`#262a31`) at 28.9% of the image, with a darker `rgb(31,34,41)` at 3.1%. The local app bar and pane fills `#252a31` and `#1c2127` are within one to seven levels per channel of these. No change is justified: the official page is a different, older application.
- `map-interface-overview.png` and `toolbar-draw-button.png` are light-theme captures (white and `#f6f6f4` dominate). They give no dark Gaia geometry to register.
- `settings.png` is a 328px-wide light settings panel, the same width as the local left pane, but its contents belong to Map settings, not Gaia Tools.

No CSS or layout change followed, and no surface changed its before or after number (before = after). The Tools tab, the Weather cell and the uncropped footer remain blocked on a modern uncropped Gaia capture. Note that the 28.9% fill hits are not an error figure, only a palette check. The images were not committed.

The official layer-editor, time-overview, series-panel and add-to-map guide pages list further Map screenshots (`map-layer-editor-*`, `time-series*`, `series-panel_*`, `add-to-map-*`, `objects-add-*`). They belong to the same older light-theme Foundry Map surface as the assets above and are dialogs and panes owned by the detail and states scopes, so none was registered against the dark Gaia frame.

### Round 28: civilian harm whitepaper screenshots

Extracted the embedded images of the public Civilian Harm Mitigation technical whitepaper (pages 12 and 16, via PyMuPDF). Page 12 xref 41 (1399 × 718) and xref 43 (1037 × 537) are map imagery on a white page, with no app bar, left pane or footer. Page 16 xref 73 (674 × 377) is a dark map crop with rgb(28–38, 32–41, 41–50) panel pixels and no readable chrome edge. Xrefs 71 and 75 are light property panels and xref 77 is a light drawing panel. All are cropped component or map captures, not full Gaia frames, so none can be registered against the 1920 × 1080 frame and no before or after pixelmatch value exists for them (N/A → N/A). No CSS or layout change followed; the image reader returned metadata only, so these are pixel scans.

The surfaces with no modern uncropped public frame stay as evidence-limited per the task rule: Tools tab contents, the Weather cell and the uncropped footer. Every surface that has a registered public frame (Q5 0:15) is still above 2% because of unlike map imagery and Selection content, as tabulated above. Mounted frame tests could not complete this round: `gaia-frame.test.ts` failed at 219s and then did not return under host load near 270, so no new pass is claimed.

Whitepaper xref 33 (1653 × 853) and xref 67 (1519 × 784) were also extracted. Pixel scans show map imagery with no app bar, tab strip, left pane or footer edges (22.2% and 55.3% dark pixels, white left columns), so they are map or panel crops and cannot be registered against the 1920 × 1080 frame. Frame pixelmatch for them stays N/A → N/A and no code changed.

### Round 28: chrome-masked comparator

`scripts/apps/compare-gaia-frame.ts` now has `compareFrameChrome` and a `--chrome reference.png candidate.png` mode. For each registered crop it samples a background pixel at the crop's own edge in both images, drops every pixel within 2px of anything that differs more than 10 luma from that sample in either image, and runs pixelmatch (threshold 0.1, anti-aliasing counted) on the remainder, reporting the kept pixel count. This is the Inbox method, applied so that unlike map imagery and text stop inflating the whole-crop numbers. A synthetic-image test in `server/test/gaia-frame-crops.test.ts` checks that ink is dropped and flat chrome is compared (4 tests pass through the limiter). The existing whole-crop comparison is unchanged.

A live capture to produce the first chrome-only Gaia numbers was attempted on a local server at 1920 × 1080 against Q5 0:15. The server took about 12 minutes to start under host load near 250, and both Chromium launches then closed their target before the page rendered. The Gaia chrome-only percentages are therefore not measured and the whole-crop values above stand. The first run with a healthy host is `bun scripts/apps/compare-gaia-frame.ts --chrome <q5-0-15.png> <local.png>`.

### Round 28: first chrome-masked Gaia measurement

With host load near 210 a live capture finally completed: a fresh isolated local server (demo data off, external tiles blocked), Chromium at 1920 × 1080, `/workspace/gaiaHomeApp`, pointer moved to (900, 400), against Q5 0:15 at 1920 × 1080. `bun scripts/apps/compare-gaia-frame.ts --chrome` gives these chrome-only percentages (pixelmatch threshold 0.1, anti-aliasing counted, kept pixels in brackets):

| Surface | Chrome-only |
| --- | ---: |
| Full (315571) | 0.995% |
| App bar (39963), app bar flat (21000) | 0% |
| Left tabs (8155), search (2906), left pane (10804), basemap footer (7592) | 0% |
| Drawing tools (11383), right controls (11791), right rail (2108) | 0% |
| Selection region (144783), selection header (3228), below selection (69260) | 0% |
| Status (11090) | 0.009% |
| Floating tools (1902) | 17.718% |
| Bounded right rail (796) | 81.658% |

These are **not** a parity certificate, for three reasons found by checking raw values:

- Pixelmatch's threshold 0.1 is lenient on dark colors, so dark chrome reads 0% even where the colors differ. At threshold 0.02 the same crops read 86–100% (left pane 98.95%, drawing tools 100%, selection region 98.10%), and the mean channel difference on kept pixels is 9.6–22. Status samples `23,48,66` in the source against `28,33,39` locally yet scores 0.009%; the app bar samples `14,18,20` against `17,20,24`; the source selection body samples `21,27,29` against `14,16,19`. Part of this is video compression (left pane `37,43,47` against `37,42,49`) and part is real: the source map shows through the status strip and Selection is open in the source.
- The Selection region, header and below-selection crops compare an open pane in the source with the default map locally, so the 0% there is not a same-state result.
- Floating tools (17.718%) and the bounded right rail (81.658%, only 796 kept pixels) are the two surfaces that disagree even at the lenient threshold. The right-rail crop is the Selection rail the default map does not show, and the floating-row differences are glyph and fill positions around the Basemap button. Neither was changed this round, since the evidence cannot separate local geometry from the open-Selection state.

No CSS or layout change was made. The 2% bar is therefore still not claimed for any Q5 surface; the next useful step is a same-state capture with Selection open, then the chrome-only run at both thresholds.
