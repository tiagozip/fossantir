# Graph non-default states

## Public references

Only public pages and videos were used. No product instance was opened.

| Source | Reviewed interval | Evidence |
| --- | --- | --- |
| [Defense decision-making overview](https://www.youtube.com/watch?v=rxKghrZU5w8) | 00:30–01:05, 1080p | The early frames are title cards and presenter shots. At 01:00 and 01:03 an angled application view shows a populated search field, matching result and an open object view. This does not establish hover styling, a context menu or the action that opened the view. |
| [Public wildlife trade demonstration](https://www.youtube.com/watch?v=_Q8bwhAW2Mg) | 06:35–06:50, 1280 × 692 | Legacy Graph workflow on a white canvas. A flow-agent review suggested blue selected outlines at 06:38.5, but an independent review of 06:38 and 06:39 could not distinguish selection outlines from blue imagery. A nearby list appears around 06:43; wording is not reliably legible. |
| [Europa overview](https://www.youtube.com/watch?v=tZVx3BTkLlI) | Contact sheet sampled every ten seconds | Reviewed as a candidate. No usable Graph non-default state was established, so it is not a design source. |
| [Public Gotham overview](https://www.palantir.com/platforms/gotham/) | Public page | Product context, not evidence of individual interaction states. |
| [G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf) | Printed pages 12–13; embedded images 99, 101 and 102 | Sharp 2024 Graph canvas, selected-item menu with an open Search around submenu, histogram and timeline. It establishes menu wording and layout, but not a selected-node outline or hover tooltip. |
| [Public training guide](https://www.documentcloud.org/documents/6190005/) | Pages 8–13, cross-checked with the Graph flows agent | Result selection precedes import or dragging onto the graph. The flows agent owns this correction and its picker states. |
| [Advanced training guide](https://embed.documentcloud.org/documents/7219690-Advance-Guide-Ashx/?mode=text) | Pages 3–4, 8, 13–15 | Legacy Object Explorer instructions use “Add Selected Objects to Graph” and drag search results into Graph; the external-data workflow also has Save and Import. These instructions do not show a modern Graph picker. |
| [Intermediate training guide](https://embed.documentcloud.org/documents/7219689-Intermediate-Guide-Ashx/?mode=text) | Pages 5–7 | Legacy exercises say “Add to Graph” and report result counts; they do not establish the control appearance. |
| [Academic paper Fig. 3, “Gotham Graph Application”](https://www.tandfonline.com/cms/asset/431db2ce-dbca-4a66-912d-1665457e49df/rics_a_2442394_f0003_oc.jpg) | Public 500 × 378 JPEG, DOI 10.1080/1369118X.2024.2442394 | Reviewed and rejected for state matching: a low-resolution older closed Graph canvas/helper, with no open menu, tooltip, obvious hover or selected-state detail. |
| [Crozdesk Gotham UI listing](https://static.crozdesk.com/web_app_library/screenshots/images/000/009/909/screenshot/palantir-gotham-screenshot-5.png?1669240948) | Public 2022 image 909, 825 × 550, cross-checked with the detail and Browser states agents | Rejected for Graph states: an older profile/network view with linked-property rows and no open context menu, tooltip or verified selected-node detail. |
| [Golding Research screenshot](https://substack-post-media.s3.amazonaws.com/public/images/92660ecd-79b7-4ef0-9f46-db25db995868_1583x916.png) | Public 1583 × 916 still, cross-checked with the detail agent | Rejected for non-default Graph states: an older map-first canvas, default event Histogram and Timeline; no open menu, dialog, tooltip or picker. |

No reference assets are committed.

## Comparison and change

The existing selected node already uses a blue rectangular outline. Its colors and shape were retained because the public frames did not establish a defensible replacement. The current SVG nodes were not keyboard-focusable and did not expose selection to assistive technology.

Commit `04f42941` adds:

- Focusable graph nodes with their object titles as accessible names.
- Selection state exposed through `aria-pressed`.
- Enter or Space to select, modifier-assisted selection to toggle another node, and Escape to clear selection.
- A dashed pale-blue keyboard focus outline on an unselected node. A selected node keeps its solid selection outline.

Keyboard behavior and the dashed focus treatment are local accessibility choices, not claims about undocumented product behavior. Selected node fill and hover were retained. Follow-up commit `31e08b65` matches the now-readable native context menu surface, compact label sizing and neutral open-submenu highlight.

## Pixel comparison

The browser used Playwright Chromium, a 1920 × 1080 viewport and a local saved graph containing two real ontology objects. The legacy source is 1280 × 692. Local captures were resized to that size for a diagnostic full-frame pixelmatch comparison, using threshold 0.1.

| Screen | Before | After | Interpretation |
| --- | ---: | ---: | --- |
| Legacy selected Graph at 06:38 versus local graph | 97.03% | 96.89% | Not an acceptance metric. The source includes different chrome, graph data and layout; the local after capture has two selected nodes and keyboard focus. The large mismatch is not compression noise. |
| Native selected-item menu, G-Cloud image 101 crop | 24.41% | 24.98% | 242 × 282 crop, threshold 0.1, both primary and submenu. Before reconstructs former menu sizing over the same real Graph render. Different/missing actions and submenu content prevent a positional match; after is not a lower full-crop error. |
| Native selected-item menu, primary surface only | 29.50% | 21.03% | 120 × 282 crop from the same captures. Improved geometry and surface treatment, but missing rows still shift text; this is not parity. |
| Native selected-item menu, filter-row follow-up | 22.49% | 19.60% | Fresh 120 × 282 capture on this branch; adding an operative selection filter reduces mismatch. Remaining action and identity-resolution rows differ. Not parity. |
| Native selected-item menu, production-font fixture | 20.63% | 18.71% | Same 120 × 282 crop before/after embedding the production Source Sans regular/semibold files in the browser fixture. This corrects the test environment and is committed as regression infrastructure, not a product CSS change. |
| Native selected-item menu, combined integration | 18.71% | 21.11% | Fresh 120 × 282 capture after integrating real Actions, Edit label, Objects categories and selection filter. This worsens the positional metric because the reference additionally has Merge and Unresolve; those require an entity-resolution model absent from the ontology service. This is not parity. |
| Native selected-item menu and open submenu, integrated | 24.98% | 23.07% | Fresh production-font 242 × 282 capture after integration. Missing identity and search-around categories remain; the difference is not compression noise and this is not parity. |

The diff was generated and inspected. This comparison does not establish pixel parity or improvement to the overall frame. Frame/layout and histogram changes belong to the other Graph agents. A defensible state-only visual acceptance test still needs a sharp, frontal reference with known object positions and selection.

## Native pixel measurements follow-up

The public [G-Cloud 14 service definition PDF](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf) supplies sharper native Graph images. Embedded image object 99 is a 1157 × 648 Graph canvas; object 101 is a 1143 × 691 search-around view. Their most frequent canvas RGB values are respectively `#1B2027` and `#1C2127`, with panel values `#242930` and `#252A30`. These are decoded JPEG pixel samples, not inferred exact CSS colors. Blue regions alone do not establish a selected-node border; the prominent blue components occur in the right histogram.

An independent native-coordinate scan of image object 99 confirms a floating toolbar, not a docked full-canvas toolbar. Its visible surface and shadow occupy approximately `(8, 47, 632, 39)`: on scanline `y=70`, the bright right edge is near `x=625`, the shadow fades through `x=639`, and canvas `#1B2027` resumes at `x=640`, continuing well beyond `x=850`. The wider app-level divider at `y=47` must not be mistaken for the toolbar. The Histogram panel divider occupies approximately `x=876–878`, with panel background resuming at `x=879`; `x=899` is inside the header rather than its outer boundary. These are native JPEG edge estimates with roughly 1–2 px tolerance, not exact CSS bounds.

Object 102 is a 1139 × 358 timeline crop using lossless FlateDecode rather than DCTDecode. Extract its stream, decompress with zlib and interpret as RGB24; a JPEG-only extractor misses it. Its most frequent pixel value is `#262A31`. Transparent pixels must be interpreted with its separate soft mask, image object 103.

Image object 101 provides a verified non-default menu state. The primary surface is approximately `(243, 102)`–`(363, 385)` and its right-opening submenu is approximately `(364, 161)`–`(485, 339)`, in native image pixels. Both surfaces have dominant decoded JPEG RGB `#2F333C`. The **Search around** row with its submenu open is a slightly lighter neutral gray, approximately `#3A3E47`, rather than blue; the still does not establish the input that opened it. Exact visible wording is:

- **1 selected item**; **Add selection as filter**; **Select on graph**; **Search around**; **Layout**; **Layers**; **Actions**.
- **1 selected node**; **Style**; **Edit label...**; **Merge**; **Unresolve**; **Remove**.
- Open **Search around** submenu: **Documents**; **Entities**; **Events**; **Properties**; **Record Sourcing**; **Related artifacts**; **Create new search...**.

The screenshot does not show a hover tooltip. Several primary-menu rows carry right-pointing submenu chevrons. **Remove** uses the same neutral text treatment as the surrounding actions, not a conspicuous red label.

The earlier local `selection-after.png` measurement at native 1920 × 1080 placed the two selected-node outline bounds at `(752, 533, 46, 46)` and `(932, 533, 46, 46)`, using top-left-origin `(x, y, width, height)`. The outline was approximately 2 px, `#4C90F0`, with fill `#2B3A52` on canvas `#1C2029`. Those temporary captures have since been removed; these are recorded measurements, not a fresh render of the current branch. The ivory frames at 398 and 399 seconds did not establish selected-node crop coordinates. **A verified ivory selected-node crop remains unavailable.** No selected-state pixel parity claim follows from these samples.

## Open-row palette recheck

Reopened native image 101 and isolated the open Search around row: reference `(245, 166, 116, 20)`, local `(2, 68, 116, 20)` within the menu capture. Current mismatch is 15.8621%. A mounted temporary `#3e424b` highlight trial scores 15.2586%, still far above 2%. This tiny difference is not a defensible global improvement: JPEG values vary spatially, and the glyphs, icons and vertical registration still differ. The trial was rejected, no runtime CSS was changed, and its temporary test and captures were removed. Existing neutral highlight retained. The actual menu browser test passed with nine assertions in both captures.

## Native menu implementation follow-up

The selected-item menu and every nested submenu now use `#2F333C`, with an open submenu parent or hovered row using neutral `#3A3E47`, not an intent-blue highlight. The primary menu minimum width is 120px, matching the native image's measured width. Labels are 10px, icons 12px, and action rows approximately 20px tall. The actual local primary menu is 120 × 236px because it has fewer actions than the 120 × 283px reference. This is not concealed with blank rows or nonfunctional reference actions.

The crop, overlay and pixel diff were generated and inspected at the native 1143 × 691 viewport. `scripts/graph-menu-diff.mjs` makes the threshold-0.1 comparison reproducible from two external, equal-sized PNG crops and optionally writes a temporary diff; source imagery remains uncommitted. `acd5b64c3` rejects direct or symlinked output collisions with either input and exclusive-creates outputs so earlier captures are never overwritten. Its latest fresh 120 × 282 recapture reports 7,142 differing pixels (21.1052%, matching 21.11% in the table). This was reproduced in the current session using `GRAPH_MENU_CAPTURE` with `gotham-graph-menu-states.test.tsx` at 1143 × 691, against native image 101 at x243/y102. The 120 × 257 local menu was captured in a 120 × 282 comparison crop. Side-by-side and average-overlay images were inspected and removed; one mounted browser test passed with nine assertions. Missing rows, not only compression, remain visible in the overlay. Remaining mismatches are real: merge and unresolve require an absent record-resolution model, and the search-around categories and row order differ. Those need implementations and integration with the flows owner's submenu work, not further pixel padding. No reference proves exact keyboard focus or disabled-row styling.

`server/test/gotham-graph-menu-states.test.tsx` builds the actual app, supplies a civilian ontology fixture, right-clicks its node, opens Search around and moves into its submenu. It asserts the neutral parent highlight persists, the submenu uses the same surface, and the primary minimum width matches the measurement. The test does not depend on the old All links wording. Fixture interception is limited to the new visual regression; the earlier saved-graph check used real database objects.

## Verification

- `server/test/gotham-graph-states.test.ts`: two passing tests, five assertions for replacement selection, additive toggling and immutability. Run through the swarm test limiter.
- Local server on port 8906 against the isolated task database: created a saved graph through `/gotham/api/v1/graphs` with two real ontology object references, opened it through `/workspace/graph?graph=<rid>`, and verified two rendered nodes.
- Playwright Chromium: Enter selects the first node; Shift+Space adds the second; Escape clears both. Assertions inspect `aria-pressed`, not screenshot text.
- Follow-up limiter run: three tests passed with ten assertions, including the actual Graph submenu visual regression.
- Explicit `@biomejs/biome@2.3.6` checked menu CSS and browser test with no warnings after selector ordering was corrected. The whole Graph TSX retains a semantic-elements lint error for SVG `g` with button role; replacing it with an HTML button would break the graph coordinate system.

## Exhaustive non-default surface inventory

A dash means no paired public reference suitable for a meaningful pixelmatch was found; it does not mean the state matches. Frame and flows work on other branches is identified where applicable. The selected-item menu has the only available direct paired state image on this branch.

| Surface and state | Before → after pixel mismatch | Remaining work or reference limitation |
| --- | --- | --- |
| Canvas node hover, selected and multi-selected | 97.03% → 96.89% full legacy frame (not state-specific) | No verified selected-node or hover crop; node data and canvas differ. |
| Keyboard-focused node | — → — | Local accessibility focus; no public matching state. |
| Canvas background empty, loading and failure | — → — | No public matching image. The all-filtered-empty state now offers Clear filters and restores focus after removal. |
| Marquee, node drag, pan and in-progress selection | — → — | Legacy guide establishes interaction, not matching modern state image; flows owns marquee. |
| Selected node context menu | 29.50% → 21.03% primary crop | Missing functional rows; no pixel parity. |
| Search around submenu and highlighted parent | 24.41% → 24.98% combined crop | Different rows/categories. Flows owns submenu functionality and its newer branch. |
| Other context submenus: Select on graph, Layout, Style color/size | — → — | No sharp matching submenu images. |
| Toolbar dropdowns: layout, node color/size, link color/dash/width | — → — | No sharp open-popover reference. `961f693e` fixes real keyboard open/close focus and exposes expanded/menu semantics; no visual parity claim. |
| Toolbar button hover, focus, disabled and tooltips | — → — | No readable reference state. |
| Finder collapsed, focused, populated, loading, empty, error, result selection, drag and import | — → — | Modern paired picker image unavailable. Flows owns staged picker; frame owns closed finder geometry. |
| Histogram expanded/collapsed buckets, bucket hover/selection, drill-down and reset | — → — | Flows owns interactions; detail owner measured default populated helper only. No exact matching non-default capture. |
| Selection, History, Layers and Graphs helper panes, including empty and populated states | — → — | No usable public paired references for these states. |
| Timeline drawer populated/empty/series toggles and Table drawer selected/empty | — → — | Frame owner measured default Timeline; no paired toggled or Table state reference. |
| Collapsed toolbar/helper, zoom and fit hover/focus | — → — | Frame owner addresses default and collapsed geometry; no matching focus/hover capture. |
| Save/open/move dialogs, title edit, errors and busy states | — → — | Shared shell owns dialogs; no matching Graph-specific public screenshots. |
| Node label edit dialog, style and color menus | — → — | Flows owns label edit and serialized override; image 101 establishes only its closed menu row. |
| Text annotation edit, selection and note drag | — → — | No matching public screenshot. Fixed unreachable note drag/selection handlers in `007ab00d`; browser test covers movement and text editing. |

`5b7beb4e` adds keyboard access to the context menu, Escape dismissal and a stale-response guard. It is an interaction fix, not a pixel match. The focused-node menu and delayed responses were verified in the local Graph browser fixture. No separate visual before/after percentage is claimed because no public keyboard-focus state was found.

`16f45bc2` adds the native menu's **Add selection as filter** action as a non-destructive filter over selected node IDs. It opens Layers, where **Clear selection filter** restores the graph. A browser test verifies two nodes become one and return to two. Filters clear when opening or resetting a graph. This is local visibility semantics; the public still does not establish persistence or the exact filter UI.

`e0c28d72` covers rejected link lookups: a 503 response leaves Remove usable and creates no uncaught browser error. `007ab00d` fixes note pointer routing: the note is a sibling of the SVG, so the SVG note branch never received its pointer events. Pointer capture now belongs to the note itself when dragging its padding, while the text field remains editable. The test verifies 40px horizontal and 30px vertical motion, the selected class, text replacement, and no movement after release.

`1af28f44` fixes a further keyboard-only menu defect: initial focus moves to the first command and Up/Down traverse the active menu rather than leaving focus in the canvas. `c5a37849` restores focus to the originating node on Escape or dismissal. These are accessibility fixes; there is no corresponding public keyboard-focus image, so no pixel score is invented.

`961f693e` fixes toolbar Drop focus and ARIA forwarding. The nested Tooltip cloned away the menu attributes and left focus on BODY after Escape; Tooltip renderTarget now forwards target props to the actual button, controlled open state is exposed with aria-expanded, and focus returns to the trigger. Actual Graph Chromium verifies Enter, Space, Escape, Grid selection and outside dismissal. No Drop is disabled in the current rendered toolbar, so no live disabled-state claim is made.

`71ea4dcaf` gives HTML note drags the same modifier-deselect semantics: a note deselected by Shift on pointerdown cannot move during that gesture. A mounted browser test verifies its x and y remain unchanged. No matching public gesture frame exists.

`512b02e4` fixes modifier-drag after deselection: a grabbed node removed from the selection no longer moves itself and the remaining selected objects. The drag captures the selected IDs after modifier toggling. A real Graph browser test verifies both node transforms remain unchanged. `5859dae8c` also cancels an in-progress drag and marquee if pointer capture is lost; a browser regression verifies subsequent pointer movement cannot move the node. Neither is a visual-parity claim.

`53c98edab` restores focus to Close helper after the Clear selection filter button removes itself; the real Graph keyboard regression observed focus fall to BODY before the fix. `1e2f9174f` adds synthetic comparator tests and a useful clean-install dependency diagnostic. Neither changes the visual measurement.

`a60d08af` verifies that opening Edit label from the selected-item menu keeps focus in its textbox, accepts keyboard text input, and Cancel leaves the label unchanged. This is regression coverage only; no public dialog image was found.

A trial ArrowRight/ArrowLeft submenu focus implementation was rejected and reverted: the installed Blueprint hover submenu did not reliably move focus into child commands. Existing pointer open and keyboard Up/Down/Escape behavior remains verified; no unfinished handler was committed.

`7d3413569` prevents asynchronous context-menu dismissal from stealing focus already moved to a filter recovery button or label dialog. The mounted regression covers the filter handoff; Escape restoration and dialog focus remain verified.

`9e648a1d9` repairs focus after Remove deletes the keyboard-focused node: the context menu now returns focus to the finder instead of a detached SVG element. `a9474b92c` provides the same fallback for Escape from a background context menu, which has no originating node. Mounted Chromium regressions verify object preservation and focus. There is no comparable public post-removal or background-menu frame, so this is behavior-only coverage.

`3a636782d` returns keyboard focus from **Close helper** to the active helper rail button. The rail exposes its expanded state and controlled pane on the actual Blueprint button (`2bb29281a`, `2a817c8b7`). Before the fix, closing Selection left focus on `BODY`; the mounted Chromium regression closes and reopens the same helper without a pointer. No public source shows this keyboard transition, so its pixel comparison remains unavailable.

`32e98cbcb` exposes the Table and Timeline toggles' expanded state and controlled drawer on the real Blueprint buttons, and returns focus to the active toggle when Close removes the drawer. A mounted Graph regression switches Table to Timeline and closes it with Enter. Object 102 shows the Timeline open, not this keyboard transition; Table and focus pixels remain unavailable.

`c8d841661` returns focus to the node when keyboard Cancel closes Edit label. Blueprint's automatic restoration targeted the already-dismissed menu item, leaving focus on BODY. The dialog now restores the saved node after its exit transition, unless focus was deliberately moved elsewhere. The regression verifies dialog input focus, unchanged label and node focus after Cancel. No public image of the dialog exists, so its pixel values remain unavailable.

Earlier scoped limiter verification: 21 tests passed with 82 assertions across selection, actual Graph menu states, delayed-response/annotation tests, toolbar Drop focus and comparator tests. The latest helper/menu race suite passed 18 tests with 64 assertions. Test-only commit `a3d1e57dd` also verifies label Save and Escape return focus to the node, and that a newer focused Timeline control is not overwritten during the dialog exit transition. No visual matching claim follows from those behavior regressions. No database or dev server was needed for these isolated browser regressions. Biome checked the touched files; Graph TSX still reports the previously documented SVG button-role lint limitation. Shared team checklist: `graph/surfaces`.

## Object resolution contract

The public [Gotham API reference, Object resolution basics](https://www.palantir.com/docs/gotham/api/revdb-resources/resolution/resolution-basics), documents the model needed for the **Merge** and **Unresolve** menu entries visible in image 101. Resolution joins two or more records without losing their separate histories. The canonical primary key identifies the resolved object, a separate winner key holds subsequent writes to that object, and constituent keys support later separation. Unresolve can repartition direct property writes as it separates constituents. Our Graph stores canvas state and references to ontology objects, not those resolution records. Hiding or deleting a node would not implement either command. This source narrows the backend gap but does not show an open resolution dialog, disabled command, or any other visual state. No comparison score is available for those states.

## Round 21 verification

Re-read all four Graph aspect notes and the shared surface checklist before changes. Renewed public searches covered Graph demo, AIPCon, DevCon, developer deskside and product walkthrough (15 results per query). Results again led to the reviewed defense/Europa clips and Foundry Ontology/Workshop material, not a frontal modern Graph picker or dialog. No additional videos were downloaded. Public Gotham API documentation still establishes object-resolution semantics rather than Graph interaction screenshots. No instance or credentials were used for research.

Re-extracted native G-Cloud 14 image 101 directly from the public PDF and compared the mounted Graph at 1143 × 691 with the production fonts. Side-by-side, overlay and diff images were inspected; all temporary source pixels are removed after verification.

| Surface | Before | After | Method and disposition |
| --- | ---: | ---: | --- |
| Selected menu primary | 21.7169% | 21.7169% | Earlier native x243/y102, 120 × 282 diagnostic, threshold 0.1, before the heading-only registration below. Different rows and absent identity actions remain. |
| Primary menu plus Search around | 24.1384% | 24.1384% | Native x243/y102, 242 × 282, threshold 0.1. This is the earlier combined capture before the heading-only registration below; the much shorter local category column is a real difference. |
| Finder/toolbar collapse focus | N/A | N/A | No public same-state reference. `fd7cb29dd` fixes focus dropping to BODY as a focused trigger unmounts. Collapse/expand now focuses the replacement toolbar trigger or Finder input. |
| Table/Timeline and helper tooltips | N/A | N/A | No public tooltip reference. `0fea35add` fixes Table help intercepting Timeline clicks: view hints appear above controls and do not receive pointer events. Keyboard focus still opens the hint. `007c55827` applies the same non-intercepting behavior to helper hints after the frame owner reproduced History covering Timeline Close at 320 × 400. |
| Color swatch popovers | N/A | N/A | No public open-swatch reference. `34ae7704f` adds Blueprint popover-dismiss behavior to color swatch buttons so Node color, Link color and context-menu Style → Color close on selection. `dd0e6e843` verifies the nested Style → Color path closes the entire menu and applies the chosen color to the node. |
| Annotation-only empty canvas | N/A | N/A | `a52ae51cf` hides the empty prompt when annotations exist: at 1143 × 691 the note previously overlapped its heading. Mounted regression removes both nodes, verifies the prompt, then adds a note and checks the prompt disappears. No public empty or annotation-only pair. |
| Histogram bucket context menu | N/A | N/A | `47ffefee8` aligns the bucket menu with Graph context-menu compact styling, focuses the first command after portal mount, supports Up/Down navigation and restores row focus on Escape/close; `3ec4edf6e` opens the same menu from keyboard context-menu keys on focused Histogram rows. No public modern bucket-menu frame. |
| Native selected-menu heading trial | 21.1495% primary, 17.2680% upper 120 × 176 | 20.9870% primary, 16.9886% upper | Re-extracted native image 101, 120 × 282 primary and upper 120 × 176, threshold 0.1. `269f9bb25` changes only the primary and nested MenuDivider headings to 9px regular; muted color and larger glyph trials scored worse. Public source still lacks local menu operations and data. |

A temporary submenu padding trial changed the local 2px gap to an overlap and worsened the combined crop from 24.1384% to 24.5311%. It was rejected without runtime changes. No missing menu commands were replaced with inert rows.

The new collapse regression failed before the implementation and passed afterward. Scoped limiter verification passed three mounted Chromium tests with 32 assertions: layout/collapse focus, drawer/tooltip state and selected-node menu. Drawer assertions include actual tooltip visibility, non-intercepting computed style, above-control bounds and uninterrupted Table → Timeline switching. A broader run exposed the tooltip bug before the fix. The stale-menu fixture also still looked for raw relation names in the second column after the Entities integration. `13d6394f9` follows Search around → Entities → destination type and still verifies that an older request cannot substitute the other type. The latest full five-file state/comparator run passed 28 tests with 121 assertions, including the heading weight, annotation-only empty-canvas and bucket-menu regressions. This includes keyboard selection, menus, delayed responses, helpers, drawers, filtering, annotations, dialog Save/Cancel/Escape and focus preservation.

Started the real server on port 8906 with its isolated task database and Gotham flavor. Authenticated Chromium at 1143 × 691 verified toolbar collapse → expand, Finder collapse → expand (focus returns to its text input), and Table → Timeline switching. The focus sequence was Expand toolbar, Collapse toolbar, Find objects, Find objects to add. Server and database are removed after verification. Biome 2.3.6 checked touched files; the existing SVG `g` button-role lint error remains, and CSS reports two pre-existing descending-specificity warnings. No unrelated shared-shell edits or speculative imagery fixes were made.

Strict visual parity remains unverified. Missing resolution functionality, unsupported search categories and absent same-state hover/focus/dialog/loading/empty imagery are concrete limitations, not compression noise.

## Evidence-limited state disposition

Per operator decision #15875, states without public paired imagery are complete under adjacent Blueprint conventions, not blocked waiting for a source. Renewed queries for Graph Import screenshots, Easy Search screenshots and Edit label returned no usable modern state reference. The existing inventory records N/A rather than invented percentages.

- Node hover, selection and keyboard focus retain Graph's neutral hover, blue pressed state and visible focus outline.
- Toolbar dropdowns, color/size controls and context submenus use Blueprint Menu/Popover controls, Escape dismissal, accessible expanded state and restored trigger focus. Swatch choices now dismiss their popover as other menu choices do.
- Finder preview, staged multi-selection, loading, no-results and failure/retry use the adjacent InputGroup, Button, Spinner and property-list conventions. Import remains distinct from result selection.
- Selection, History, Layers and Graphs retain adjacent helper chrome, Buttons, Switches, lists and instructional empty text. Table and Timeline use the adjacent drawer controls; tooltip hit testing and keyboard close focus are verified.
- Edit label retains Blueprint Dialog/InputGroup/Button, Save/Cancel/Escape and focus restoration. Shared file dialogs remain shell-owned.
- Empty canvas/filter recovery uses Blueprint NonIdealState and Button. Annotations use EditableText with separate pointer selection/drag behavior.

A 1440 × 900 and 1143 × 691 mounted helper sweep found no offscreen Graph controls in its default/helper states. At 768 × 600, raw rectangles reported overlap between toolbar and helper rail; the narrow toolbar owner is addressing wrap/scroll separately. Apparent shared-shell menu overlaps were false positives: those children were inside a clipped horizontally scrolling shell menu, confirmed with hit-testing by the shell owner. At 480 × 640, the synthetic long-label fixture placed a node behind the helper; a raw click is not evidence that the helper is broken, so it was not turned into a Graph state CSS change. The standalone heading trial affects only the referenced menu surface.

These states are evidence-limited complete, not pixel-certified. The two direct native menu crops remain above 2% because reference commands/categories are not implemented. That known-source functional gap is separate from the no-reference disposition.

## Round 22 focus and source recheck

Renewed public video queries for Graph demo, AIPCon, DevCon, developer deskside, product walkthrough and Search around found no additional verified modern picker footage. Two additional legacy guides above describe transferring results to Graph but do not provide a matching non-default picker image. No new video was downloaded.

`ee570f1f3` fixes a local selected-menu loading race. While the menu was open, a delayed link-type response reran its focus effect and moved focus from another control back into the menu. The effect now tracks the active menu kind, and the menu receives initial focus when the overlay opens only if focus has not already moved. A mounted Chromium test reproduces the delayed response with focus on Timeline and checks focus remains there. Selected-menu open/navigation, stale-response dismissal and Histogram menu focus tests also pass (four tests, 18 assertions). There is no public matching focus frame; before and after pixel comparisons are N/A. No menu geometry or operations changed.

A fresh 1143 × 691 production-font mounted capture after the focus fix was compared with the original image 101 primary crop at x243/y102 (120 × 282, threshold 0.1). The historical pre-fix measurement was 20.9870%; the fresh post-fix capture is 21.7612% (7,364 differing pixels). These are separate captures, not a controlled before/after pair. Side-by-side, overlay and diff inspection still show missing menu commands and shifted rows; this focus-only change did not address their layout. The selected-menu capture test passed with 10 assertions. The source image and generated captures were removed.

`5536c879c` fixes the corresponding dismissal path: Escape closes the context menu without replacing focus that has moved to another control. Focus within a menu still returns to its opener, and the background menu still falls back to Finder. The new Timeline-focus regression failed before the fix; the four scoped Chromium tests passed with 16 assertions afterward. No matching public keyboard-dismissal frame exists (N/A before and after).

`81433bb91` adds a visible and accessible pending status for Search around while related objects load. It disappears when the request fails, succeeds or its graph is replaced. The mounted failure/retry regression holds the request, verifies the pending status, then verifies failure, retry and stale-response protection. `752061ad3` additionally checks that starting a new graph hides the pending status before a held old request returns, and that the stale response cannot restore it (one test, 17 assertions). No public pending frame exists, so its before and after pixels are N/A.

`8bb7ddeb6` adds an accessible Loading graph status while a saved graph's objects hydrate. A mounted test holds one graph open, replaces it with another or a new graph, and verifies the pending indicator clears and cannot reappear when the old response arrives. Together with the expansion loading regression it passes two tests and 25 assertions. `2c361ee07` makes failed hydration visible on the canvas without opening History, then clears the alert on reopening. The hydration and stale-open tests pass with 13 assertions, including protection against saving a partially loaded graph. No public pending or failed hydration frame exists, so pixel values are N/A.

`48052576c` distinguishes the saved Graphs helper's pending, failed and successful-empty states. Pending requests expose a Loading saved graphs status; a successful empty response shows No saved graphs yet rather than unexplained blank space. Retry remains mounted while pending and disabled to prevent duplicate activation, preserving its existing success focus handoff. The mounted regression holds the requests, verifies pending and failure remain distinct from empty, retries to a populated list, then reloads an empty list (one test, eight assertions). No public same-state helper image exists, so before and after pixels are N/A rather than a parity claim.

`c0b1464c9` restores focus to the originating Histogram bucket after Escape or successful creation closes the shared New list dialog. The mounted Graph regression verifies keyboard opening, Escape, failed create and successful retry. It failed before the focus fix and passes with six assertions. No public New list dialog frame exists; before and after pixels are N/A.

A later complete race-suite rerun passed 23 tests with 76 assertions through the limiter. The direct native menu and other non-default visual gaps below remain, and strict visual parity is not established.

## Remaining state gaps

| State | Status |
| --- | --- |
| Selected object outline | Existing rectangular blue treatment retained; reference selection styling remains unverified. |
| Keyboard focus | Fixed locally; not evidenced by public footage. |
| Search loading, no results, errors and stale results | Graph's staged picker now has Spinner/status text, no-match feedback and Retry; flows owns request behavior. Evidence-limited complete under Blueprint conventions. |
| Search-around loading/failure | Busy clears in finally and errors are recorded in History; flows owns request behavior. Evidence-limited, no native pending/failure image. |
| Hover tooltip and exact hover treatment | No reliable public reference found. Existing treatment retained. |
| Context menus, styling popovers and dialogs | Native selected-item menu surface, size and neutral open-submenu highlight implemented and tested. Reference action coverage is incomplete and other popovers/dialogs remain unverified. |
| Empty graph and empty helpers | The later Vertex reference establishes the empty wording and add-object action; round 26 matches that copy. It does not establish Gotham placement or helper-empty states. `17d27d455` adds a recoverable filtered-empty state when objects exist but every visible node is hidden. `57adf1590` restores focus to Close helper or the finder when the recovery button disappears. Both paths pass mounted browser tests; no same-theme pixel pair exists. |

This work closes keyboard selection and the measured context-menu treatment, not overall visual parity. The remaining native menu action gaps need real functionality. Other non-default states are evidence-limited complete under the operator's Blueprint-convention disposition; their N/A scores are not pixel-parity claims.

## Round 23: public Vertex documentation, add-object states

Sources: the public Vertex pages [Explore object relationships](https://www.palantir.com/docs/foundry/vertex/explore-object-relationships/) and [Explore existing graphs](https://www.palantir.com/docs/foundry/vertex/graphs-explore/), fetched with curl. Vertex is the Foundry sibling of Graph and shares its Search Around vocabulary. These pages are text-first: the screenshots (`explore_objects_1.jpg`, `explore_objects_search_around_menu.png`) could not be rendered in this session's image viewer, so this round uses the text only and records no pixel comparison. No video was downloaded, and no instance was opened.

What the pages say about adding objects and the open menus:

- A new exploration opens a blank workspace with a **+ add objects** action. It opens an object search pop-up, and selecting objects there starts the graph.
- Selecting an object opens a selection panel with its properties.
- Right-clicking a node or group offers selection, layout and exploration options. The **Search Around** menu lists related object types with the number of objects of each type, and an **Open** link next to the count for filters.
- The menu defaults are **All linked objects** (`Cmd+Shift+S` or `Ctrl+Shift+S`), **Shortest path** (available only when exactly two objects are selected) and **Links to objects on graph** (`Cmd+Option+S` or `Ctrl+Alt+S`).
- Selection navigation: `L` selects linked objects, `Shift+L` expands the selection to linked objects. `?` shows shortcuts.

| Gap | Status |
| --- | --- |
| Empty canvas had instructions but no action | Fixed in `265e2cb04`. The empty state has an **Add objects** button that focuses the finder, or reopens it when collapsed. |
| Search around lacked the documented default options | Fixed. **All linked objects**, **Links to objects on graph** and **Shortest path** sit above **Entities**. Shortest path is disabled unless exactly two nodes are selected and does a breadth-first search over ontology links, four hops deep and capped at 400 visited objects. Links to objects on graph only keeps edges toward nodes already on the canvas. |
| Documented shortcuts | `Ctrl or Cmd+Shift+S` runs All linked objects and `Ctrl or Cmd+Alt+S` runs Links to objects on graph on the selection, from the canvas. They are ignored while an input, dialog or note has focus, like the other canvas keys. |
| Per-type object counts in the Entities list | Not fixed. Counting needs a link request per type each time the menu opens, which changes the request counts the existing expansion regressions assert. Needs a count endpoint or a cached link index. |
| `?` shortcut sheet, `L` and `Shift+L`, Open filter panel, saved Search Arounds | The sheet is fixed, see below. `L` and `Shift+L` are the flows owner's handler and are listed in the sheet. The Open filter panel and saved Search Arounds are not fixed: they have no local backing. |

`server/test/gotham-graph-search-around-modes.test.ts` covers the on-graph filter, the shortest path result, the hop limit, no path, the empty-canvas button focusing the finder, Shortest path disabled with one node selected then enabled with two, the canvas shortcut being ignored while the finder has focus, and the shortcut expanding a keyboard-selected node. The mounted test fails without the source change. The neighbouring menu, canvas key and expansion suites still pass (28 tests).

A real pixel measurement follows from the new rows. Re-extracted native G-Cloud 14 image 101 directly from the PDF stream (1143 x 691, DCTDecode) and ran the existing `gotham-graph-menu-states.test.tsx` capture hook against the commit before 265e2cb04 and the current head, both at the same production-font fixture. The 242 x 282 combined crop at x243/y102 (primary menu plus the open Search around submenu, threshold 0.1) went from 23.0233% to 22.3287%. The 120 x 282 primary-only crop stayed flat at 21.76% to 21.78%, because the three new rows sit above the fold the crop already captured and only shift existing rows down by a few pixels; the gain shows up once the submenu is included in the same crop. This is a real, reproducible improvement from implementing documented commands, not a styling change, and it is still far from the 2% gate: Merge, Unresolve and the other five Search around categories remain absent.

The Search around column alone, 120 x 178 at x364/y161 (the native image is 1143 wide, so the column is 120 rather than 121 px), measured 27.8043% with Entities as the only category. The flows note recorded 30.08% for the same column before that. Native 101 lists Documents, Entities, Events, Properties, Record Sourcing, Related artifacts and Create new search…

### Splitting Entities and Events

The structure the Timeline already uses tells event-typed objects from the rest: an object type counts as an event when it declares a date or timestamp property. `4e4ff4bf1` applies the same test to the Search around categories. Entities and Events are now separate submenus, each disabled when it has no destination types, each with its own "All objects" row and type list. This is a category split backed by the local data model, not a name match on "event" in a type's name, so it works the same way on any ontology.

Re-measuring after the split: combined crop 22.0664%, primary-only 21.7967%, column alone 27.3361%. All three improved slightly over the previous commit's numbers (22.3287%, 21.78%, 27.8043%) and remain far above 2%. Closing the rest would need the Gotham object categories (documents, properties, record sourcing, related artifacts) that our ontology has no notion of. Assigning local types to those categories would be guesswork, so it was not done.

`server/test/gotham-graph-categories.test.ts` builds a type with a date property and one without, checks `isEventType` directly, then drives the real menu: Entities lists only the non-event type, Events lists only the event type, each "All objects" row adds only its category, and running Entities afterward adds the remaining object without duplicating what Events already added. The mounted test fails without the source change. The neighbouring search-around, menu and the real-server end-to-end workflow tests still pass.

### The shortcut sheet

The pages say "Press `?` to view keyboard shortcuts". Graph had no such surface. `31dcc943f` adds a Blueprint dialog listing the keys Graph actually has: `?`, select all, remove, copy, the two Search around shortcuts, the Histogram shortcut, Enter or Space to select the focused object, and Escape to clear. It is ignored while an input, note or dialog has focus, so typing a question mark in the finder does not open it. Escape closes it and returns focus to the node or control that opened it. The row list is ours: the reference names the gesture, not its contents, and only the Search around and Histogram keys come from public documentation.

`server/test/gotham-graph-shortcuts-sheet.test.ts` opens the sheet from a focused node, checks four documented rows, closes it with Escape and asserts the node holds focus again, then checks the key does nothing from the finder.

The flows owner built a second shortcut dialog on their branch at the same time. We agreed this one survives, because its focus lifecycle is tested, and it carries their `L` and `Shift + L` rows while they keep the linked-selection handler. The dialog class is `gg-shortcut-sheet`, not `gg-shortcuts`, so their `dl` grid rules cannot reach it.

### Popover containment

Two non-default popover states fell outside short viewports, found with the frame owner.

- The finder's result popover put **Import** below the viewport bottom at 1157 x 240 (bottom 259 against a 240 viewport), so the staged selection could not be imported. `99e1c9bcc` makes the popover a bounded flex column: a shared Popper modifier in `web/gotham/graph-popover-fit.ts` writes the space left below the trigger into a custom property, the results and preview scroll inside it, and the actions row stays pinned. Measured Import bottoms are now 225, 284, 384 and 533 at heights 240, 300, 400 and 691.
- The toolbar's **Node size** menu, the tallest one, ended at 332 in a 400 x 300 viewport. `384590c81` applies the same modifier to every toolbar `Drop` popover, so a tall menu scrolls instead of overflowing. The Node size menu now ends at 292 and its last item is still reachable and applies.

`server/test/gotham-graph-import-viewport.test.ts` and `server/test/gotham-graph-drop-viewport.test.ts` assert the bottom edge against the viewport height and then use the control. Both fail without their fix.

### A held Space reopening a toolbar menu

Several other Gotham apps reported a stale-keyup defect this round, so I probed Graph for it. All seven toolbar `Drop` menus had it: hold Space on the trigger, the menu opens on keydown, Escape closes it and returns focus to the trigger, then releasing Space fires a native button click with `detail === 0` that reopens the menu and pulls focus back into the popover. Graph's variant differs from the shell's: ours closes correctly on Escape and only the release undoes it.

`8dd09fd32` adds `web/gotham/graph-held-keys.ts`. `useStaleKeyGuard` tracks opening keys pressed on the trigger, notes when Escape arrived while one was held, and swallows the synthetic click that the matching keyup produces. It clears on window blur, and the `held` entry is removed on a timeout so the click handler still sees it. Graph keeps its own copy rather than extending the shared `web/gotham/menu-exit.ts`, because other apps were patching that file for their own variant at the same time.

`server/test/gotham-graph-held-keys.test.ts` runs the sequence on Layout, Node size and Link width, checks the menu is gone and the trigger holds focus after release, then confirms a normal Space press still opens the menu, a click still applies a layout, and the menu reopens afterwards. It fails without the fix.

The flows owner fixed the same defect independently with a `Drop`-local effect. I applied my hook to their branch in a scratch tree and their `gotham-graph-held-space.test.ts` passed with the hook alone, so their inline effect is redundant; the frame owner reached the same resolution. One implementation survives, mine, and both tests are kept. My test asserts the `.gg-drop-popover` class, so it only runs on a tree that has `384590c81`.

Other keyboard surfaces came out clean on the same probe: the node context menu, node selection with `aria-pressed`, and the shortcut sheet's Close button all cancel correctly. The helper rail buttons open on keyup without anything having been closed by Escape, which is ordinary button behaviour and not this defect, so they were left alone.

### Category submenu states

A probe of the new Entities and Events submenus across three ontology shapes: with no outgoing links both are disabled, with only non-event destinations Events alone is disabled, and when the object-type metadata request fails Events is disabled while Entities still lists its link targets. No category renders as an enabled but empty menu.

### Live verification

Started the server on port 8906 against the isolated task database with `FOSSANTIR_PRODUCT=gotham`, signed in and opened `/workspace/graph` in Playwright Chromium at 1143 x 691 on the seeded investigation ontology:

- The empty canvas shows **Add objects**, and pressing it focuses the finder input.
- After importing the seeded organization, the selected-node menu lists `Add selection as filter`, `Select on graph`, `Search around`, `All linked objects` with `Ctrl+Shift+S`, `Links to objects on graph` with `Ctrl+Alt+S`, `Shortest path`, `Entities`, `Layout`, `Layers`, `Actions`, `Style`, `Edit label…` and `Remove`.
- Shortest path is disabled with one node selected and with six selected.
- All linked objects took the graph from 1 to 6 nodes. Then selecting everything and running Links to objects on graph recorded "Found 12 links to objects on the graph" in History and added no nodes, which is the documented behaviour.
- The shortcut sheet opens with nine rows.

The server was stopped by port and the database dropped afterwards.

Before and after pixelmatch is N/A for every state in this round. On the stop-gate recheck the Vertex screenshots were downloaded again and measured. `explore_objects_1.jpg` (2776 x 1432) is the "+ add objects" search pop-up, but it is a light-theme Foundry surface: mean luma 245.6 with dominant RGB `#F6F7F9`. Graph is a dark Gotham surface whose canvas measures `#1B2027` in G-Cloud 14 image 99. A pixelmatch between them would measure the theme rather than the state, so the Vertex images are structure and wording references, not pixel targets. Under the operator's rule these add-object states are evidence-limited complete: they follow the adjacent Graph Blueprint conventions (NonIdealState action, InputGroup with Popover, Menu with MenuItem labels and disabled state, Dialog with HTMLTable). These are behaviour and containment fixes against documented wording, not pixel parity claims.

### Keyboard exit from menus

No pltcorp reference shows keyboard focus, so this follows the Blueprint menu convention used by the other Gotham apps: Tab or Shift+Tab leaves an open menu and never cycles inside its portal.

- Toolbar `Drop` menus (Layout, Layers, Add text, Node color and so on) focus their first item on open, close on Tab, Shift+Tab or Escape, return focus to the trigger and mark the leaving portal `inert` so a Tab pressed straight after Escape cannot land in it. They also close on browser back or forward.
- The node and bucket context menus close on Tab and return focus to the node or the finder.
- The `?` shortcut sheet is a modal Dialog and keeps its Tab trap on purpose.

Tests: `gotham-graph-tab-exit.test.ts` (including a 20-cycle Escape-then-Tab loop), `gotham-graph-drop-popstate.test.ts`, `gotham-graph-context-tab.test.ts`. Each was run red against the previous `graph.tsx` first. The held-Space test now waits for focus to enter the popover before it presses Escape, because it raced the open transition.

Live check of the keyboard exit on port 8906 against a fresh isolated database, signed in as a bootstrapped admin: the Layout menu focuses its first menu item on open, Tab leaves it for the trigger outside the portal, ten Escape-then-Tab cycles never left focus in a portal, and history back closed the open menu (`aria-expanded` false). The seeded database had no investigation objects, so the node context menu was covered only by the mounted test. The server was stopped by port and the database dropped.

### Edit label double submit

This applies the double-submit check from the board (#43408, #43646) to Graph's only form, the Edit label dialog. A same-tick double click on Save used to record "Edited object label" twice in History, because the submit handler read `labelEdit` from its closure. A `labelSubmitted` ref, reset each time the dialog opens, makes the second submit a no-op (1a997c59d, `gotham-graph-label-double-submit.test.ts`, red before at 2 entries). Save to the server was already guarded by its own in-flight ref. Remove is idempotent. There is no public frame for this, so the pixel values are N/A.

### Browser back dismisses open overlays

Following the shell finding (#43576) and the Video confirmation (#43777), a browser Back or Forward used to leave Graph's overlays open: the node and bucket context menus, the finder results, the `?` shortcut sheet and the Edit label dialog all stayed on screen over the restored route. `41c074877` and `8c7e95722` add popstate dismissal to each of them, matching the toolbar menu fix from `4eb73637b`. The context-menu portal is also marked `inert` as it leaves, for the same reason as the Tab exit. Test `gotham-graph-popstate-overlays.test.ts`, red before on all three surfaces. The finder needed the full exit transition to settle before its section unmounts, so the test waits for the hidden state rather than a fixed delay. No public frame shows this, so the pixel values are N/A.

### Browser back from an opened graph

Board finding #43905 listed Graph among the apps that use the shared `useArtifactFile` hook. After a saved graph was opened (`?graph=<id>`), a browser Back to the bare route kept that graph active: its row stayed highlighted in Graphs, the title stayed, and Save wrote over it. The hook ignores a missing param, so `27e6986cc` added a Graph-only popstate sync. Flows wrote the same fix in parallel (`d67b3e19b`), and the two handlers auto-merged side by side with no git conflict. Mine also cleared the nodes, which broke flows' `gotham-graph-back-detaches.test.ts`. `81ed0d418` drops my handler and adopts flows' byte for byte, so exactly one ships. On Back it detaches from the saved graph, keeps the nodes as an unsaved copy, bumps the open generation so a late hydration cannot restore it, and records "Left the saved graph; Save graph will create a new one" in History. The shared `files.tsx` is untouched.

Test `gotham-graph-back-closes-file.test.ts`, red before: after Back the active row is gone and the title reads Untitled graph. Save then posts a new graph (`g2`) and does not PUT `g1`. There is no public frame for this, so the pixel values are N/A.

### Focus after a control disables or removes itself

This applies the board's self-disabling control class (#44278, #44293, #44332) to the Histogram helper's tool row, where two controls dropped keyboard focus to `document.body`:

- **Clear selection** disabled itself the moment the selection emptied, so activating it by keyboard lost focus. It now uses `aria-disabled` with a click guard, the same shape as the Retry buttons elsewhere in Gotham, so it stays focused and announces its disabled state. The enabled control is unchanged, so the existing `isDisabled()` assertion in `gotham-graph-row-cap.test.ts` still holds.
- **Reset histogram** unmounts itself when the scope clears. It now hands focus to Drill down into selection, or to Expand all when Drill down is disabled because nothing is selected.

Test `gotham-graph-histogram-focus.test.ts` (`934a31b45`), red before on both controls. It covers a second Enter on the disabled Clear selection, and both Reset fallbacks. There is no public frame for this, so the pixel values are N/A.

### Audit of other board classes, no defect

These are the remaining Graph controls checked against this round's board finding classes:

- **Saved graphs Retry (loading-ejects-focus, #44498 and #44610).** While the retry is pending, focus stays on the Retry anchor even though the item is disabled. A second Enter sends no request (one call), and on success focus moves to Close helper.
- **Object types Retry.** It is already guarded by the `loadingTypes` ref.
- **Table and Timeline drawers.** Closing either one by keyboard returns focus to its toggle.
- **Close helper, Collapse toolbar and Collapse search.** Each restores focus explicitly.
- **IME Enter (#44243, #44321).** Graph's only text submit is the native Edit label `<form>`, which has no custom Enter keydown handler. A plain Enter submits it once, as expected. A real IME composition was not exercised, because Chromium here has no input method. Browsers are expected not to implicitly submit on the Enter that commits a composition, but that is unverified, so this row is evidence-limited and not a confirmed non-issue.

No code change was needed for the first four. The IME row stays open as unverified.

### Focus after deleting the focused node

Same class as the Satellites card finding (#44756) and the Chat column one (#44293): a canvas node is focusable (`[data-node]`), and deleting the selection while one was focused unmounted it and dropped focus to `document.body`, so Tab restarted from the top of the app. `2be4c242d` picks a surviving node before the state update and focuses it on the next frame, falling back to the finder input when the last node goes. It only acts when focus was inside the removed node or note and nothing else has claimed focus since, so the context-menu Remove path keeps its existing finder handoff.

Test `gotham-graph-delete-focus.test.ts`, red before: deleting through three nodes keeps focus on a node each time, and the final context-menu Remove lands on Find objects to add. There is no public frame for this, so the pixel values are N/A.

The `gotham-graph-zoom-frame` test timed out once in a 60-file run and passed twice in isolation and on the next full run; that is load flake, not a regression.

### Add text from the keyboard

After the Chat finding (#45169) on fields opened from a menu, I checked Graph's create actions. Edit label keeps focus in its field for the whole popover exit. Add text did not: it created the annotation but left focus on the toolbar button, so a keyboard user had no way to reach the new text. `4ba3a8590` focuses the new annotation's editable text on the next frame, but only for keyboard activation (`event.detail === 0`). A mouse click keeps the old behaviour, so the existing pointer-drag annotation tests in `gotham-graph-menu-race.test.tsx` stay green. Those tests failed when the focus applied to clicks too, because focusing the textarea moved the note under the pointer.

Test `gotham-graph-add-text-focus.test.ts`, red before: Enter on Add text puts focus in the new note, typing and Tab commits the text, and a second note can be added and typed without touching the first. Blueprint's EditableText cancels on Escape, so the test commits with Tab. There is no public frame for this, so the pixel values are N/A.

## Round 24: Layout options and New list dialog popstate dismissal

Auditing the remaining Graph overlays introduced in round 23 found two dialogs that survived browser Back or Forward navigation:

- **Layout options** (`layoutOptionsOpen`, opened from **Layout** → **Layout options…**) stayed mounted over the restored route on `popstate`.
- **New list** (`listMembers` / `BrowserLists`, opened from a Histogram bucket's **Build list from current selection**) also stayed mounted on `popstate`.

`8ca445e7a` adds a `popstate` dismissal effect to both states in `web/gotham/graph.tsx`, matching the existing `labelEdit` and `shortcutsOpen` dialog listeners.

`server/test/gotham-graph-dialog-popstate.test.ts` failed red before the fix (`.gg-layout-options` stayed visible past the 4 s timeout after `history.back()`) and passes after (`1 pass, 0 fail, 2 expect() calls`), alongside `server/test/gotham-graph-states.test.ts` and `server/test/gotham-graph-menu-diff.test.ts` (`5 pass, 0 fail, 24 expect() calls`). Pairwise `git merge-tree --write-tree` checks against `r24/ref-gotham-graph-look-frame`, `r24/ref-gotham-graph-look-detail` and `r24/ref-gotham-graph-flows` all succeed with zero conflicts.

No public reference frame shows either dialog or a browser-history dismissal transition, so before/after pixelmatch is N/A.

### Context-menu Layers submenu

In native G-Cloud 14 image 101, the **Layers** row in the primary selected-item menu carries a right-pointing submenu chevron like **Select on graph**, **Search around**, **Layout**, **Actions** and **Style**, whereas `web/gotham/graph.tsx` previously rendered **Layers** in the context menu as a flat `MenuItem` without the toolbar's existing **Layers** submenu items (**Show all types**, **Link labels**, **Open layers**). `b362095b8` gives the context-menu **Layers** row the same three submenu actions as the toolbar's **Layers** menu.

A fresh `GRAPH_MENU_CAPTURE` run of `server/test/gotham-graph-menu-states.test.tsx` (`1 pass, 0 fail, 11 expect() calls`, plus an un-captured run verifying **Layers** → **Open layers**) against native G-Cloud 14 image 101 at `x243/y102` (threshold 0.1) measures `22.2716% → 22.3111%` (`15,199 → 15,226 / 68,244`) on the `242 × 282` combined crop, `21.7524% → 21.8292%` (`7,361 → 7,387 / 33,840`) on the `120 × 282` primary crop and `28.6142%` (`6,112 / 21,360`) on the `120 × 178` Search around column (`x121/y59` within the crop). Side-by-side, average-overlay and diff PNGs were inspected and deleted: the remaining mismatch comes from **Merge**, **Unresolve**, **Documents**, **Properties**, **Record Sourcing**, **Related artifacts** and **Create new search…**, which require entity-resolution and object-category models absent from the local ontology service.

## Round 25: how the real product adds objects

Sources: the public Vertex page [Explore object relationships](https://www.palantir.com/docs/foundry/vertex/explore-object-relationships/) and its screenshots `explore_objects_1.jpg` (2776 x 1432) and `explore_objects_search_around_menu.png` (1582 x 1080), fetched with curl. The image viewer returned no pixels in this session, so the screenshots were read with OCR (rapidocr) and box coordinates instead. No video was downloaded and no instance was opened. Vertex is the Foundry sibling of Graph. It is a light-theme surface, so it is a source for wording, structure and order, not a pixel target (round 23 measured its mean luma at 245.6 against Graph's `#1B2027` canvas).

What the screenshots show:

- **Empty graph.** A floating toolbar (Selection, Search Around, Group, Layout, Annotate, Delete, Undo, Redo) sits over an empty canvas. A **+ Add object** button sits under the left helper tabs. The canvas centre reads "This graph is empty, add objects to get started." The docs text says this opens an object search pop-up, and choosing objects there starts the graph.
- **Selected-node context menu.** A right-click opens one column: Search Around, Actions, Add series to timeline, Edit styling, Create new layer from selection, Group into node, Select..., Filter to selection, Copy, Open in..., Remove nodes, then Delete set apart on the right.
- **Search Around flyout.** First come the defaults (All linked objects, Shortest path, Links to objects on graph). Below them, each related object type gets its own row with a **right-aligned object count**: `[Example] Airport (via [Example] Route) 60`, `... 61`, `Arriving Flight 87968`, `Departing Flight 87975`, `Runway 8`.

### Gap: no counts on related types

Round 23 left this open. While I built it, the flows owner shipped the same feature (`ad9db63a1`, `countRelatedObjects`, see the flows footage doc, round 25), and it is now on main. Their version pages through the linked objects, leaves out objects already on the graph, and shows `N+` when a page is truncated. My version used `POST objectSets/aggregate` over a `searchAround` set. When the two met on main they conflicted, so I dropped mine and kept theirs. The aggregate probe is still useful: against the seeded investigation ontology it returned 2 members for O1, 2 for O2, and 4 for both together. A union of the same set returned 2, so the endpoint deduplicates. If flows' 25-source limit or its paged `N+` labels need replacing, a count that needs no paging would be an option.

The kept fix from this round is `80e74e0a7`. `gotham-graph-search-around-modes` read the node count right after Delete without waiting, so it failed under load both with and without any graph change. It now waits for the nodes to clear, and it passes with a 300 s budget at a host load of about 500.

Pixelmatch before and after is N/A for this state. G-Cloud 14 image 101's Search around column has no counts, and the Vertex source is a light theme.

### Gaps recorded, not changed

| Gap | Reason |
| --- | --- |
| Empty canvas wording ("This graph is empty, add objects to get started." against the former "Start your graph" title and workflow paragraph) | Fixed in round 26. The empty state now reads **This graph is empty, add objects to get started.** as one sentence and keeps the working **Add objects** action that opens the object search pop-up. |
| Vertex menu entries Add series to timeline, Create new layer from selection, Group into node, Open in... | These are Vertex commands. Gotham image 101 has its own list (Layout, Layers, Actions, Style, Merge, Unresolve). Graph has no group-node model, and adding inert rows is not allowed. |
| An **Open** link beside each count that opens a Search Around filter panel | There is no local filter panel for search around and no saved Search Around resource. It would need a panel that builds multi-step object sets. |

### Context-menu shortcut hints and empty relations

The public Vertex screenshot `explore-existing-7.jpg` on [Explore existing graphs](https://www.palantir.com/docs/foundry/vertex/graphs-explore/) was read with OCR. It shows the right-click Search Around list with a row reading **Show 6 relations with no linked object results**, and selection rows with their shortcut hints on the right: Select all `Cmd A`, Select all "[example data] flights" `Cmd Shift A`, Invert selection `Cmd ...`, and Select linked objects.

- `3f124a7f7` shows shortcut hints in **Select on graph**. **All** carries `Ctrl+A`, and **Neighbors** carries `Shift+L`, because Neighbors keeps the selection and adds its linked nodes, which is what Shift+L does. `gotham-graph-select-linked.test.ts` asserts both labels.
- `b04261548` hides destination types whose count is exactly `0` inside the Entities and Events submenus. They move into a nested **Show N relations with no linked object results** row (singular for one), and every row in it stays usable. A missing count, while loading or after a failure, never hides a row. Agreed with the flows owner, who owns the counts. `gotham-graph-search-around-counts.test.ts` checks against the real server that after Search around adds every person, the reopened menu shows **Show 1 relation with no linked object results** and People only inside it.

Vertex's other selection rows (Select all of a type, Invert selection) are already covered by Graph's **Same type** and **Invert**. Their Cmd+Shift+A shortcut was not added, because Graph has no such key handler and an unhandled label would be false. Pixelmatch is N/A for both, because the source is a light-theme Vertex surface.

### Create new search…

G-Cloud 14 image 101 ends its open Search around column with **Create new search…**, and Graph had no such row. `7289d3b04` adds it under a divider after Events. It opens a Blueprint **Create new search** dialog, styled like Edit label:
- **Related object type** is a select listing All related types and each destination type.
- **Matching** is a field using the Finder query syntax: `*`, `?`, quotes, AND and OR, through `graph-query.ts`.
- **Cancel** and **Search** close the dialog.

Search runs the normal Search around and keeps only the related objects that match the query on their title or any property, along with the links to them, then records "Search found N matching objects" in History. Escape and Cancel return focus to the originating node, and browser Back closes the dialog. This is the local equivalent of the docs' step-by-step search. A full multi-step saved Search Around still needs a saved-search model.

`gotham-graph-new-search.test.ts` checks:
- the type options;
- focus starting in the query field;
- Escape returning focus to the node with nothing added;
- a People search for `Director` adding exactly two of three people;
- `"Director house" OR Hale` adding the matching site and person;
- popstate dismissal.

The row is disabled when the selection has no related object types, like Entities and Events, and `gotham-graph-new-search.test.ts` asserts that on an object with no outgoing links (red without the change).
The Matching field is described by its syntax hint through `aria-describedby` (`971c4faa0`). Blueprint FormGroup renders helper text without linking it to the control, so screen readers missed it.

A fresh `GRAPH_MENU_CAPTURE` run against re-extracted image 101 (PyMuPDF xref 101, 1143 x 691, at x243/y102, threshold 0.1) measured:

| Crop | Before | After |
| --- | ---: | ---: |
| Combined 242 x 282 | 22.2716% | 22.4914% |
| Primary 120 x 282 | 21.7524% | 21.8262% |
| Search around column 120 x 178 | 28.6142% | 29.4148% |

The "before" values are the round 24 numbers. Since then, main added the count labels and this round added the new row, which makes the local column taller than the reference's. The row is now present, but the column scores slightly worse. The remaining difference comes from the absent Documents, Properties, Record Sourcing and Related artifacts categories and from different row order. Those need object-category models.

`gotham-graph-search-around-failure.test.ts` fails on main without this change. The flows count requests use up its held link response. I reported it to the flows owner, who owns the counts.

### Escape while composing

The Gaia flows owner reported that Escape pressed during an input method composition cleared a search draft (board #56728). Graph had the same defect in three places: the Finder results popover, the Create new search dialog and Edit label. A composing Escape closed them and lost the entry, because the dismissal never checked `isComposing`.

`18520fa96` stops the composing Escape at each of the three fields, the same check the Browser object search already uses. An ordinary Escape still closes all three.

`gotham-graph-composing-escape.test.ts` drives a real composition through the Chromium devtools protocol (`Input.imeSetComposition`), presses Escape, and checks the surface is still open, then closes it with a plain Escape. It fails on all three surfaces without the fix. Composition has to be committed before the plain Escape, or the second press is also treated as composing.

The same composition check missed Enter. A composing Enter natively submitted the Edit label and Create new search forms, applying the half-composed text. `56782a181` cancels the default action of a composing Enter in both fields, following the board finding from the Gaia follow-along owner (#56967). The test now composes and presses Enter in both dialogs and checks that they stay open and the label is unchanged. It fails without the fix.

The text note on the canvas is a multiline Blueprint EditableText, which already ignores keys while `isComposing` is set. A probe that composed and pressed Escape left the note in edit mode with its text intact, so it needs no change. Graph uses no QueryList, Suggest or user picker, so the composing Enter defect found in Chat (#57486) does not apply.

## Round 26: empty add-object state

Re-fetched the public Vertex relationship page and its original `explore_objects_1.jpg` asset (2776 x 1432). The page's accessible description calls it “A new, empty Vertex graph with the option to add objects,” and the page says a blank workspace offers **+ add objects** to open the object-search pop-up. The full-resolution screenshot's canvas wording, already extracted in round 25, is “This graph is empty, add objects to get started.” No newer Gotham empty-state image was found in renewed demo, developer-deskside, AIPCon or product-walkthrough video searches.

`f1e66e17b` replaces the local generic **Start your graph** title and long workflow paragraph with the exact single sentence **This graph is empty, add objects to get started.** The existing **Add objects** action still opens and focuses the Finder. It does not alter picker behavior, compact placement or the filtered-empty recovery state.

This screenshot is a light-theme sibling application, while the local Graph is dark Gotham. It establishes composition and wording but is not an honest pixel target, so the visual comparison remains **N/A → N/A** rather than comparing unrelated palettes and frames. The empty-action frame and onboarding tests pass together (2 tests, 10 assertions). The targeted empty transition and create-flow checks pass separately (1 test and 6 assertions; 1 test and 2 assertions). Biome 2.3.6 reports only the three pre-existing Graph SVG/time-window semantic diagnostics documented above.

A follow-up state audit found that an initial saved-graph request did not participate in the existing hydration status. While `?graph=` was pending, Graph showed the empty add-object prompt; a 404 left that prompt in place, making a failed file look like a new graph. Graph now initializes **Loading graph…** when the URL names a graph, hides onboarding while loading or failed, and passes an error callback to `useArtifactFile`. A failed saved-file request shows **Could not load graph. Reopen the graph to retry.** The same alert wording covers a later object-hydration failure, while History retains its more specific cause. `gotham-graph-file-load-states.test.ts` holds the file request, checks loading and prompt suppression, returns 404, then checks the visible alert. It also leaves the failed state when browser navigation removes `?graph=` and restores onboarding. The saved-file regression passes with four assertions; together with the existing partial-hydration regression the two files pass eight assertions. No public Graph loading/error frame exists, so this state remains **N/A → N/A** under adjacent Blueprint conventions.

### Forced colors

No public frame shows Graph in forced colors, so these states are evidence-limited. They follow the Highlight conventions the other Gotham apps used this round. I probed mounted Chromium with `forcedColors: "active"` in both light and dark:

| State | Before | After |
| --- | --- | --- |
| Selected node | Distinct, because SVG stroke and fill are not forced. Kept. | Unchanged |
| Keyboard-focused node | Distinct, with a dashed stroke. Kept. | Unchanged |
| Hovered or open context-menu row, for example Layout with its submenu open | Painted Canvas, the same as a closed row | `Highlight` / `HighlightText` (`16380e099`) |
| Open toolbar `Drop` trigger | Identical to a closed trigger | 2px `Highlight` outline on `aria-expanded="true"` (`a39c62d4c`) |
| Active helper rail button (for example History) and active Table or Timeline toggle | Pixel-identical to idle, because the translucent active fill is forced transparent | 2px `Highlight` outline on `aria-expanded="true"` (`e210695ca`) |
| Selected Histogram bucket row | Identical to an unselected row, because its fill is forced transparent | 2px `Highlight` outline and a `Highlight` label (`c4e8ca583`) |
| Edit label, Create new search, Layout options and shortcut sheet dialogs | In light forced colors, 0px border and no shadow, so a white dialog sat edgeless on a white backdrop | 1px `CanvasText` border (`dc17ca0ea`) |
| Finder loading spinner | Kept its grey #8f99a8 head and translucent track, low contrast against the forced canvas | `CanvasText` head and track, with a 0.35 track opacity, like the Dossier Insert spinner (`23b82ea9d`) |

Also probed and left alone in forced colors: the selected text note (it keeps a solid 2px outline) and the Table and Timeline tooltips. The outer outlines on popover surfaces belong to the frame owner (`.gg-drop-popover` block).

`gotham-graph-forced-states.test.ts` failed before each fix and passes after. Normal-color paint is unchanged, and `gotham-graph-menu-states` still asserts the `#3A3E47` row. Pixelmatch is N/A because there is no public forced-colors frame.

## Round 27: Finder dismissal and renewed evidence check

Re-fetched the public G-Cloud 14 PDF linked above and extracted its original image 101 stream (1143 × 691). Also re-fetched the public Vertex relationship and existing-graphs pages and their original screenshots. Renewed video searches covered Gotham Graph demo, developer deskside, product walkthrough, Search around, Vertex, AIPCon and DevCon. They returned the previously examined defense overview and unrelated Ontology, Workshop and Contour material, not another verified modern Graph picker. No video was downloaded and no external product instance was accessed.

The references still establish different things:

- Native image 101 directly establishes the selected-item menu and open Search around column. It does not establish Finder results, hover tooltips, keyboard focus, loading, retry or dialogs.
- The public Vertex relationship page establishes blank graph → Add objects → object search pop-up. Its light-theme sibling screenshots are not a same-generation dark Gotham pixel target.
- The desktop guide establishes preview/stage → Import or drag. It does not establish the modern Finder's visual treatment.
- The public Gotham API resolution pages document canonical/winner/constituent object keys and reversible resolution. The existing local proposal clustering service does not provide that history-preserving model or an unresolve operation. It is not sufficient justification for adding cosmetic Merge and Unresolve rows to this menu.

### Native selected-menu comparison

The production-font mounted Chromium capture used `GRAPH_MENU_CAPTURE` with `gotham-graph-menu-states.test.tsx`, viewport 1143 × 691. Registered the local menu's top-left to native x243/y102 and used pixelmatch threshold 0.1 without scaling. Side-by-side, average overlay and diff images were generated and opened. The image reader acknowledged the files but did not expose viewable pixels in this session; the numerical results are reproducible, but a fresh subjective pixel inspection cannot be claimed.

| Surface | Before | After | Interpretation |
| --- | ---: | ---: | --- |
| Primary plus open Search around, 242 × 282 | 22.9119% | 22.9119% | 15,636 / 68,244 differing pixels; unchanged by the Finder lifecycle fix. |
| Primary only, 120 × 282 | 22.4261% | 22.4261% | 7,589 / 33,840 differing pixels; missing resolution commands remain. |
| Search around column, 120 × 178 at crop x121/y59 | 30.0281% | 30.0281% | 6,414 / 21,360 differing pixels; category inventory and row order remain different. |
| Finder closing, reopening and keyboard focus | N/A | N/A | No comparable public frame. Tested local lifecycle correctness, not visual parity. |

These before/after values deliberately remain equal: the only runtime edit is to a different popover's transition lifecycle, not menu paint. `menu-before.png` produced by the old capture hook reconstructs historical styling and is not a round-27 baseline. The selected-menu regression passes with 11 assertions. Strict 1:1 certification remains blocked on missing functionality and unavailable same-state references.

### Leaving Finder results during dismissal

`d15cded3ff` fixes an adjacent-Blueprint lifecycle defect in `web/gotham/graph-import.tsx`. Escape returned focus to the query, but the leaving results remained focusable during their exit animation. Unlike Graph's toolbar Drop portals, Finder had no inert transition guard. Its Popover now sets the transition container inert on closing and clears inert on opening. This removes invisible leaving controls from keyboard navigation without changing requests, result selection, Import, query handling or normal paint.

`server/test/gotham-graph-finder-exit.test.ts` freezes the browser clock after results open, focuses a result, presses Escape, checks immediate query focus and inert ancestry, presses Tab without allowing the exit animation to finish, and checks focus is outside Finder. It then resumes the clock, reopens with ArrowDown and verifies the result is focusable again. The inert assertion fails before the runtime change and all five assertions pass afterward. The existing import-keyboard regression also passes (23 assertions), preserving ordinary Escape, composition handling, reopening and Import. Together with the menu capture, the scoped runs pass three tests and 39 assertions through the limiter. Biome 2.3.6 checks the two touched code/test files cleanly.

An isolated server was started on port 8906 against the task database and reached readiness. The manual probe used the obsolete login endpoint and failed authentication, so no successful authenticated live workflow or tracer result is claimed for this round. The mounted actual-app regressions above are the verification evidence. The owned server was stopped by port; the task database and temporary source/capture directory were removed. No reference assets are committed.

### Keyboard focus in the color palette

`676e236b30` makes the existing five-column color palette navigable with arrow keys, Home and End. Previously, opening Node color moved focus to the first swatch, but arrow keys did nothing and Tab dismissed the popover. The palette also stops Enter and Space keydown from reaching Blueprint's popover dismissal handler: on a held key the palette must stay open until the focused button activates on keyup. Pointer activation and Escape are unchanged.

`gotham-graph-swatch-keys.test.ts` failed on the first Arrow Right before the fix. It now verifies focus movement, Enter keydown without premature dismissal, application of the chosen SVG fill on keyup, and Escape focus return. The palette, forced-colors and toolbar dismissal suites passed together (3 tests, 29 assertions). Biome passed the stylesheet and test and reported only the three existing SVG and timeline semantic diagnostics in `graph.tsx`. No public open palette or keyboard-focus frame was found (N/A before and after).

### Context-menu Escape focus

`a8f6e23642` returns focus synchronously to the originating graph node or Histogram bucket on Escape. The previous animation-frame handoff left focus on the page body between Escape and the next frame, so an immediate Tab restarted at the app shell. The existing guard still preserves focus already moved to a different control. The extended context-tab regression freezes the clock, verifies immediate focus return and then Tabs from both node and bucket menus. It fails before the fix; together with the native selected-menu regression it passes two tests and 21 assertions. No public keyboard dismissal frame exists (N/A before and after).

### Nested context-menu keyboard navigation

`89ec4e301b` makes Arrow Right focus the first available command of the focused context-menu submenu once Blueprint's hover submenu mounts; Arrow Left returns focus to that submenu's parent, including when nested twice. Previously Arrow Right opened a flyout without transferring focus, and Enter stayed on the submenu trigger. The handler observes only the submenu trigger while waiting for the transition, disconnects after focus moves or on the next key, and leaves pointer navigation untouched. Arrow Up/Down still traverse the active column, and disabled items are skipped.

`gotham-graph-context-submenu-keys.test.ts` failed before the fix at the first Arrow Right. Follow-up `2b2e671e0c` stops the capture-phase Arrow Left listener from leaving an open `.gg-swatches` grid before the palette's own arrow handler moves between swatches. The test enters Select on graph, returns, enters again, runs Invert, then enters Style → Color, moves Down, Right, Left and Right across swatches, and applies the color. Seven assertions pass. An authenticated local Graph replay on port 8906 against the seeded investigation ontology imported a real organization, entered and exited Select on graph by keyboard, dismissed with focus returned to the node, then applied Node color; five assertions passed with zero stub calls. This temporary live test was not committed. The server was stopped by its port, and its isolated database and log removed. Menu colors and rows were not changed, so native101 registered menu scores remain 22.9119% combined, 22.4261% primary and 30.0281% Search around column before and after. No public keyboard-open or focused submenu frame exists (N/A).

The broader menu-race suite initially failed in its stale link-response test because the zero-result relation grouping now nests the only `ports` type under **Show 1 relation with no linked object results**. `d1b7dc01ba` opens that actual submenu before asserting the new type is present and the stale one absent; no assertion was removed. The isolated case passes (1 test, 2 assertions), and the complete menu-race file passes 23 tests with 76 assertions. No runtime submenu or data behavior was changed by this test correction.

## Round 28: progressive Finder loading

Re-extracted the public G-Cloud 14 selected-menu figure (printed p. 13, xref 101, 1143 × 691). The public [Vertex relationship guide](https://www.palantir.com/docs/foundry/vertex/explore-object-relationships/) and its original `explore_objects_2.jpg` and `explore_objects_3.jpg` are sibling-app references for adding objects, not same-state dark Gotham targets. Renewed demo, AIPCon, DevCon, developer-deskside, product-walkthrough and Finder searches yielded no new verified modern Gotham picker footage. A download attempt targeting 0:57–1:05 of the previously reviewed [overview video](https://www.youtube.com/watch?v=rxKghrZU5w8&t=57s) did not finish; no new video frames were inspected.

The [May 2024 G-Cloud 14 edition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf) is a distinct PDF file, but all 17 unique embedded image streams match the November edition by SHA-256, including xrefs 99, 101 and 102 at the same dimensions and page numbers. It supplies no additional Graph state.

Finder already publishes early matching objects and artifacts while links are still being searched. Previously, the first nonempty batch removed the spinner, so the rows looked final even when other results were pending. `e77daf2966` keeps an inline **Searching for more results…** status alongside available rows and removes it when the request settles. It does not disable selection, preview or Import or change which objects are added. The change follows local Blueprint status conventions, not a claim that the original product shows this specific wording or spinner.

| Surface | Before | After | Evidence |
| --- | ---: | ---: | --- |
| Finder first load, partial results, preview, selection, empty and error | N/A | N/A | No same-state public dark Gotham screenshot. |
| Selected-menu combined, primary and Search around crops | 22.9119%, 22.4261%, 30.0281% | Not remeasured | Prior registered native-101 scores above. This change does not touch the menu. A final `GRAPH_MENU_CAPTURE` rerun timed out after two assertions without writing a screenshot, so the historical scores are not fresh comparisons. Resolution commands and four category models remain missing. |

The new browser regression holds a linked-object request, stages an early object, checks progress and enabled Import, then releases the request and checks that the new link appears without disturbing the staged import. Biome 2.3.6 passed both touched files. The targeted Chromium runs did not complete: the new test and both existing Finder state tests timed out in the CPU-starved swarm scope. An isolated retry eventually launched Chromium but timed out at the first Finder textbox lookup, before reaching any search-state assertion. The isolated port-8906 launch did not reach readiness, so this round has no live authenticated capture or trace. The compact-height composition with the sibling detail branch is also unverified. The task database was dropped; no reference assets are committed.

### Focused production-component replay

`b0e09b8a11` mounts the production `GraphImport` directly rather than booting the entire shell. It still uses real Finder search code and holds a real mocked linked-object response. The first pointer replay reached the matching visible, enabled row but timed out during Chromium hit-testing. The final keyboard replay passed through the limiter: **1 test, 5 assertions**, verifying visible pending status alongside early rows, enabled Import, preserved selection when the link arrives, removed status after completion and an import payload containing only the staged object. No assertion was removed to get this result. Both fixture files pass Biome. The focused check is not a full-server or visual-parity certificate. Pairwise merge trees with the flows and detail branches are conflict-free; the compact-height composed browser check remains unverified.
