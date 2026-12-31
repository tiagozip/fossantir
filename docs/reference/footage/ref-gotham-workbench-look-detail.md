# Gotham Workbench component detail

## Sources

- pltcorp, [Safeguarding Freedom](https://blog.palantir.com/safeguarding-freedom-87080c30a712). The article includes a direct, front-on 2256×1264 animated Target Workbench capture, a [2256×1260 lossless Checklist still](https://miro.medium.com/v2/1*fv40a6B0rKootdIZ0IrlTw.png) and a [2256×1293 Activity still](https://miro.medium.com/v2/1*TRpAbwXcBy3ibn0ZkOJ0Tw.png). Both stills have orange callouts, while the unannotated animation and unoccluded still ROIs are the primary component references. They show compact dark cards, small square object glyphs, restrained type labels, square Blueprint controls and a selected-card panel.
- pltcorp, [Autopilot Kanban board view](https://www.palantir.com/docs/foundry/autopilot/workbench-kanban/). The 2846×1154 `autopilot_overview_ia.png` image confirms that cards represent objects and expose object properties and activity indicators. It is a newer light-theme product and is only a structural secondary reference.
- pltcorp, [Autopilot Workbench](https://www.palantir.com/docs/foundry/autopilot/workbench/). The 2928×1530 split-view image confirms the compact card/list treatment.
- pltcorp, [Product Launch: Autopilot, DevCon3](https://www.youtube.com/watch?v=qpkVrAn8UiY). The 14:53 recording was reviewed at 30-second intervals. It establishes the current Kanban vocabulary but does not provide a sharper dark component close-up than the article.
- pltcorp, [Target Workbench product brochure PDF](https://www.palantir.com/assets/xrfr7uokpv1b/1IqzwzpemtBSm98TNCczao/49bbc30cbec4d2d4d189ab27bd07376c/Palantir_Target_Workbench___1_.pdf). Audited four embedded marketing images (objects 16, 25, 287 and 289); none supply a comparable civilian List view, Profile, Links or open-menu capture.

All labels in fossantir remain civilian and generic.

## Component comparison

The direct dark capture uses nearly square object-type badges. Its cards are low-contrast charcoal with a thin outline and 2px corners. Card titles are visually about 13px at the native scale. Object-type labels are muted and aligned with the title content rather than floated at the far edge. There is no horizontal divider through the lower portion of every card.

Before this pass, fossantir used circular badges, a `#30343d` card fill, 14px card titles, far-right type labels and a full-width lower divider. The card detail rules now use 2px square badges, the measured `#2f343c` native fill, 13px titles, content-aligned 10px type labels and no synthetic divider. The focused regression is `server/test/gotham-workbench-detail.test.ts`.

The selected-card panel already follows the reference's dense Blueprint language: 14px tabs and controls, 2–3px radii, compact checklist rows, muted supporting copy and small icons. Its local civilian content necessarily differs from the article capture.

## Pixel comparison

The unannotated article GIF and authenticated fossantir screenshots were compared in an unregistered common top-left 1920×1080 diagnostic with pixelmatch threshold 0.1:

| Surface | Before | After | Result |
| --- | ---: | ---: | --- |
| Full board against direct dark GIF | 11.4331% | 11.4329% | Unregistered diagnostic only; raw score is dominated by different shell height, column widths, labels, card data and GIF compression |
| Unselected card fill, native Activity PNG x=600, y=395, 200×6 | 100% | 0% | Same-size flat-fill ROI, threshold 0.02; mean absolute channel error 5.67 → 0.00 after hover transition settles |
| Unselected card outline, native Checklist PNG x=150, y=322, 200×4 (confirmed in Activity PNG y=433) | 25.25% | 0.25% | Same-size DPR 1.5 top-edge ROI, threshold 0.02 (`25.00% → 0.00%` at threshold 0.1; mean channel error 7.92 → 5.00; `#3c414a` → `#55595d`, left accent `#5f6b7c` and LogX `.gx-lx` preserved) |
| Selected card fill, native Checklist PNG x=140, y=260, 290×24 | 96.58% | 0% | Same-size unoccluded interior ROI at DPR 1.5, threshold 0.02; mean absolute channel error 13.53 → 0.57 (`#8abbff` border, `#32475a → #364b5a → #40585b` gradient; LogX `.gx-lx` preserves its existing selected style) |
| Priority-group heading fill, native Checklist PNG x=250, y=185, 100×6 | 100% | 0% | Same-size flat-fill ROI at threshold 0.02; mean absolute channel error 9.33 → 0.00 (`#252932` → source `#1c2127`; LogX excluded) |
| Checklist row fill, native Checklist PNG x=1900, y=645, 200×6 | 100% | 0% | Lossless flat-fill comparison at threshold 0.02; mean absolute channel error 10.67 → 0.00. The unannotated GIF at the same coordinates improves 88.58% → 7.42% because of GIF dither |
| Checklist row separator, native Checklist PNG x=1900, y=810, 200×2 | 100% | 0% | Lossless same-size flat-fill comparison at threshold 0.02; mean absolute channel error 10.00 → 0.00 with `#252a31` separator paint |
| Activity row fill, native Activity PNG x=1900, y=700, 200×6 | 100% | 0% | Lossless flat-fill comparison, threshold 0.02; mean absolute channel error 10.33 → 0.00 |
| Selected entity header fill, native Checklist PNG x=2050, y=185, 80×6 (confirmed in Activity PNG x=2050, y=204) | 100% | 0% | Lossless flat-fill comparison, threshold 0.02; mean absolute channel error 9.33 → 0.00 (`#1c2127` vs inherited `#252a31`) |
| Selected panel-bar fill, native Checklist PNG x=1900, y=120, 80×6 (Activity confirms `#404854`) | 100% | 0% | Lossless exact-channel comparison (pixelmatch threshold 0); `#414855` was already within the usual 0.02 tolerance, but mean channel error 0.67 → 0.00 |
| Selected tab-strip fill, native Checklist PNG x=2050, y=265, 80×6 | 100% | 0% | Lossless same-size flat-fill comparison, threshold 0.02; mean absolute channel error 9.33 → 0.00 (`#1c2127` vs inherited `#252a31`) |
| Populated Checklist pane, production-font native-width diagnostic | 13.3417% | 13.5864% | Actual Workbench with verified bundled Source Sans Pro 400/600/700, civilian board; 699×1149 at x=1557/y=111, threshold 0.1. Data/configuration differ; this is not parity |
| Populated Activity pane, production-font native-width diagnostic | 9.8394% | 9.8348% | Same 699×1149 native-width crop with production fonts against annotated Activity still (source y=130, local y=111), threshold 0.1. Data/annotation differ; this is not parity |
| Open menus, inputs and pickers | N/A | N/A | No matching public open-state frame was found |

The direct PNGs provide unquantized flat-fill crops: `x=600, y=395, 200×6` in the Activity still for an unselected card and `x=1900, y=645, 200×6` in the Checklist still for an unselected checklist row. Both are `#2f343c` (`rgb(47, 52, 60)`), which confirms the GIF's dithered `#2e363c` / `#2e323c` pixels. The Activity still's row band at `x=1900, y=700` is `#383e47`; Activity log entries now use that separate measured state color. The annotated PNG cannot be used for a whole-board raw score because its orange arrows and labels obscure the board. The official GIF has different data and geometry, so the full-board residual is neither a parity score nor evidence that the component change alone caused the small movement. A strict full-card or full-panel score below 2% requires a public capture with comparable civilian content and the same panel state.

## Evidence-limited completion

Evidence-limited completion applies only to states without a public frame, not to the populated board, Checklist or Activity. A second exact-name image/web search covered Target Workbench screenshots, the public defense SDK demo thumbnail and the Autopilot March 2026 release screenshot. No additional comparable open component state was identified. Existing open controls use Blueprint `Popover`, `Menu`, `MenuItem`, `InputGroup` and the shared `UserPicker`, consistent with neighboring referenced controls. No speculative per-menu styling was introduced. Pixel comparisons remain N/A where the public image does not show the state.

The focused suite also mounts the production card CSS in Chromium and verifies square badges and long civilian type-label containment (originally four tests and 33 assertions; now expanded to nine tests and 111 assertions as documented below).

## Narrow-pane polish

A 320px detail pane exposed an intrinsic-grid overflow: a long civilian linked-object title expanded a `1fr` track so the title ended at x=541 instead of inside the pane's right edge at x=321. The metadata tiles now use `repeat(2, minmax(0, 1fr))`; the assignee input has a constrained width and can shrink in its row. The mounted Chromium regression checks both the title and assignee remain inside the pane at 440×240, while the existing ellipsis remains visible. It also renders a long civilian Activity author and event at 320px and verifies the log row has no horizontal overflow. No matching public narrow viewport exists, so the pixel comparison is N/A under the evidence-limited rule; this is a containment fix, not a source fidelity claim.

## Linked-object row containment

The selected Links pane has no direct public same-state frame; the official animation shows Checklist and the still shows Activity. A mounted 320px pane with a long civilian relationship label and object title exposed horizontal overflow: the production-styled scroll pane measured `scrollWidth=841px` against `clientWidth=315px`, displacing the count and object glyph. Links-only rules now constrain the relationship heading and Blueprint button-text flex children, reserve width for the count and glyph, and ellipsize the two labels. A production Blueprint CSS fixture confirms the pane's scroll width is now 315px, the count stays inside the pane and the glyph retains its 16px width. Before/after public pixelmatch for Links is **N/A**; this is a reproduced local containment correction, not a claim of matching an unpictured state. The focused detail suite now includes the integrated actual Workbench regression described below; the earlier isolated five-test/40-assertion count is historical.

## Narrow-pane tab strip

An actual Blueprint `Tabs` + `Button` mount at 316px exposed horizontal clipping in `.gx-wb-tabs`: the four tab labels, 20px tab gaps, separator and right-side Activity shortcut reached x=342.5px inside a 312px strip. Scoped `<=400px` rules tighten the tab-strip padding and gaps while leaving desktop spacing unchanged. The mounted test also checks that the selected panel bar contains a long civilian title and opens the `Move card` popover cleanly at 316px. No public narrow tab-strip capture exists, so before/after footage pixelmatch is **N/A** (evidence-limited containment fix, not a source visual claim).

## Activity author containment

The populated Activity still shows short author labels, while local directory display names are unrestricted. At 320px, an unbroken civilian author (`CivilianReviewer` repeated 12 times) expanded an Activity row to `scrollWidth=1634px` against `clientWidth=320px`. The Activity text flex row now wraps, permits emergency word breaks and keeps its 16px avatar fixed. The mounted regression retains the full author text and verifies the row returns to 320px. Public before/after pixelmatch for this pathological long-name state is **N/A**; the referenced ordinary Activity row retains its exact measured `#383e47` fill.

## Selected case identity containment

A 320px viewport with a long, unbroken civilian case title expanded the identity row to a scroll width of 2177px inside a 316px row. The identity title and type now ellipsize within that row without changing the toolbar, details pane width or card selection. The regression verifies containment, the full title in the DOM and the More actions button inside the row. No public capture shows this long-title state, so the before/after footage diff is N/A.

## Group-heading containment

Grouping by a long civilian assignee label pushed the count badge to x=597px in a 295px column. Workbench-only rules now constrain Blueprint's button-text flex wrapper, ellipsize the group label and reserve width for the chevron and count. The mounted production CSS regression verifies all three stay inside the column, with the glyph retaining its 16px width. LogX's reused heading classes are excluded. This unusual long-name state has no public equivalent; before/after footage pixelmatch is N/A. The focused suite includes an actual Workbench mount with a civilian persisted-board fixture at 320×640. It verifies no horizontal overflow in the selected header, identity, tabs, metadata, destination, populated Profile, Links and Activity, and opens the real Move card menu. The Profile fixture uses long property display names and unbroken values and retains the full value while the property label ellipsizes. All isolated HTML fixtures now explicitly use standards mode, matching the actual Workbench mount. The actual Workbench fixture now loads and verifies the production Source Sans Pro 400/600/700 fonts rather than silently relying on system fallbacks. The complete detail suite passes nine tests and 111 assertions, including checking that a long custom stage name clamps inside the compact detail footer while keeping its Move now button inside the pane, and that the source-matched neutral group heading retains visible hover feedback. The actual mounted menu test explicitly focuses menu content before Escape and waits for dismissal before changing tabs; merely sending Escape immediately after pointer-open was timing-dependent.

## Metadata assignment row

The actual Workbench mount at 320px showed `Assigned to` squeezed to 53.48px and wrapping into two lines inside the fixed 40px metadata row. A scoped non-wrapping, non-shrinking label rule restores its single-line height. Its first pass left only a 50.64px assignee input, clipping the `Unassigned` placeholder. At viewport widths ≤400px the metadata row uses compact gaps and padding and removes the assignee's redundant left margin, restoring at least 70px input width without horizontal overflow. The mounted regression checks label height, input width and row bounds. No public 320px pane exists, so pixelmatch is N/A.

## Destination control containment

At 316px with the default `Investigations collection` board and `In progress` stage, Blueprint's button-text wrapper expanded `.gx-wb-moveto` from `clientWidth=289px` to `scrollWidth=385px`, pushing the right caret out of the control. The board and stage labels are now wrapped in dedicated ellipsis spans inside `.gx-wb-moveto-btn`, while the icons, diamond and caret stay fixed-size inside the control. The mounted regression verifies zero horizontal overflow, full accessible button text and the 16px caret inside `.gx-wb-moveto`. Public before/after pixelmatch for narrow destination truncation is **N/A**.

## Additional public reference and list view

The public Target Workbench product PDF supplied four embedded images (objects 16, 25, 287 and 289). Object 16 shows a board and selected pane with a different tab inventory. The marketing images do not show a comparable populated List view, Profile, Links or open popovers. They are not substitutes for the lossless Checklist and Activity stills. The Checklist still also shows a full-width primary action. The original local footer exposed a separate icon shortcut; the later primary-footer correction below changes its presentation while retaining the existing civilian action and explanation. No domain-specific action or label was copied.

The Checklist animation's highlighted requirement uses a green-tinted fill in one frame. The still's unoccluded `x=1900, y=735, 200×6` region is `#2d4540`: replacing the local neutral fill in a same-size isolated trial improves 100% → 0% at threshold 0.02 (mean absolute channel error 7.67 → 0.00). The animation does not establish whether this tint represents hover, selection, completion or another workflow-specific state, so no checked-state styling was retained from this trial. The populated Checklist remains unmatched; a same-state capture or clear interaction trace is needed.

In a mounted 640px List view, a long civilian title increased the table's scroll width from 640px to 1148px, moving the Created column offscreen. A wrapping trial brought the table back to 640px but changed row density. The actual Workbench mounted regression now closes details, switches to List view with a long civilian title, verifies the full title remains in the cell, scrolls horizontally to the right edge and verifies the Created cell is entirely inside the viewport. The existing scroll container preserves access to all columns and the full title, so no table styling change was retained without a comparable List view reference. Before/after public pixelmatch is N/A.

## Card cadence trials

Lossless edge scans find Activity card boundaries at physical y=239/329 and y=342/433. The current 66px/11px height/gap was compared with 60px/8px and 61px/8px candidates at DPR 1.5, without changing production CSS. In a fixed 90×204 text-free two-card band (source x=780/y=236), current scores are 15.79% at threshold 0.02 and 3.53% at threshold 0.1; 60/8 gives 5.01% and 4.52%, while 61/8 gives 3.53% and 2.06%. A separate populated 180×200 production-font crop regresses from 5.60% to 6.74% with the 60/8 trial. These partial and inconsistent gains do not establish a matching card component; none of the geometry or padding trials was retained. Card labels and metadata differ, so the text-free band cannot stand in for a full-card score.

## Fresh whole-pane diagnostic

A reusable fixed-crop comparator lives in `scripts/compare-gotham-workbench-detail.ts` (covered by `server/test/gotham-workbench-detail-compare.test.ts`). It validates crop bounds and threshold, writes non-overwriting diff, overlay, and side-by-side PNGs with `--out` (reference on the left, local capture on the right, both at native crop sizes), and enforces exact under-2% pixel arithmetic (`different * 50 < total`) when `--require-match` is passed.

A production-font replay at revision `b7e598639` verifies Source Sans Pro 400/600/700 and measures Checklist 107,154 → 109,119 differing pixels (13.3417% → 13.5864%), and Activity 79,025 → 78,988 pixels (9.8394% → 9.8348%). It uses the same native-width registration and civilian data described below, and supersedes the fallback-font scores for current reporting. All remain above 2%; no whole-pane match is claimed. Each 699×1149 reference crop contains 14,615 exact `#d9822b` pixels (1.8197%). A broader orange-color heuristic finds 15,745 pixels (1.9604%) in Checklist and 15,934 pixels (1.9839%) in Activity. These are reference color counts, not annotation-only mismatch counts: the heuristic can include UI accents, and it was not intersected with the pixelmatch output. No annotation mask was applied to the reported comparisons.

The earlier database-free actual Workbench capture at revision `2d5086054` compared its civilian Checklist against the lossless still at 1504×840, DPR 1.5. The following scores describe that captured revision, not a fresh screenshot after subsequent neutral-card-outline or long-stage-footer changes. That diagnostic harness did not load the production font files, so its typography used a system fallback; the scores are not a production-font parity measurement. Both captures pin the pane to 466 CSS pixels, start it at physical x=1557/y=111, and compare a 699×1149 region at pixelmatch threshold 0.1. With the round-start stylesheet (`52a6a7857`) the region differs by 107,286 pixels (13.3581%); the current stylesheet differs by 109,251 pixels (13.6028%). The whole-pane score worsens by 0.2447 percentage points despite the measured flat-color improvements. The crop also includes different controls, annotations, labels and checklist definitions, so this comparison does not isolate the cause of the regression or establish parity. No mask, threshold relaxation or domain-specific fixture was used to hide those differences. A same-session ablation identifies the Checklist separator paint as the largest contributor to the full-pane increase: reverting only its color returns the whole crop to 13.3655%, while reverting the entity or tab fill yields 13.6023% or 13.5959%, and the panel-bar fill has no effect at threshold 0.1. The source-aligned separator flat ROI itself is 0%, but local checklist rows occur at different vertical positions from the source's configurable requirements; the crop therefore compares some local separators with source row interiors. The source-matched separator remains; no whole-pane improvement is claimed.

The Activity comparison uses the same 1504×840 viewport and source x=1557/y=130, with two civilian log entries and the selected Activity tab: the round-start stylesheet differs by 79,611 pixels (9.9123%), while the current stylesheet differs by 79,601 pixels (9.9111%). The exact pixel denominator is 699×1149=803,151; the source has annotations, and the entries/metadata differ. These measurements do not prove an Activity match. The previously quoted 18.8863% Checklist and 18.5546% Activity states diagnostics used different horizontal normalization and are not interchangeable with these native-width comparisons.

## Round 23 integrated component audit

Renewed public searches covered Target Workbench Kanban, Maven Target Workbench and Autopilot Kanban Workbench. The results again identify the existing Maven and defense-demo sources, not a new readable List, Profile, Links or open-menu close-up. The current public Kanban guide still embeds `autopilot_overview_ia.png`, which remains a secondary light-theme structural reference. The two lossless article PNGs were fetched again at their native 2256×1260 and 2256×1293 sizes. The local image reader returned metadata without a rendered image in this session; numeric color scans confirmed the existing palette, but no further typography adjustment was inferred from those scans.

The integrated branch adds a Linked to filter chip to the toolbar. A real Workbench mount at 320×640 with a long civilian case title reproduced an inner-control defect: toolbar flex shrinking reduced the chip to 30px, its text disappeared, and the 24px Clear button extended 12px outside its container. The chip now reserves its maximum 220px width in the existing horizontally scrolling toolbar, truncates only its text and keeps the Clear button fixed-size. The full label remains in the DOM, and clearing the filter restores the board. This does not change toolbar dimensions or filter behavior. No public capture shows this filter state; before/after footage pixelmatch is **N/A**, not a source match.

The same mounted audit verified both populated Links action rows fit the 315px content area, including the 24px Add/Show card buttons, without horizontal overflow. The Add card search popover measures 272px wide and its 260px search field and Browse button remain within the 320px viewport. A follow-up populated-search probe found that a long civilian case title and type label expanded the nested results menu to 3219px. A Workbench-only `menuClassName` now scopes a viewport bound and a three-track result row that preserves the 16px icon while ellipsizing both labels. The menu is 312px wide at 320px, the full title and type remain in the DOM, and clicking the result adds its card. The original mounted fixture with a long title alone failed at right edge 1826px before the correction. No shared ObjectSearch or other app rules were changed. No public frame shows Add card search results, so before/after footage pixelmatch remains **N/A**.

Verification: `059670c2d` contains the chip correction and mounted regression. Reverting only the CSS reproduces a failed containment assertion (`scrollWidth - clientWidth = 12`, expected ≤1); restoring the fix passes all 10 detail/comparator tests and 139 assertions through the limiter. Biome 2.3.6 passes with shared stylesheet warnings only, and makes no unrelated formatting changes.

Follow-up verification: `cb7ec8db4` contains the Add card result correction. The mounted test now uses both long title and type labels and verifies the icon width and successful selection. Detail/comparator suites pass **10 tests and 146 assertions**. The test and scoped stylesheet pass Biome; `workbench.tsx` retains six baseline findings in its existing keyboard container and effects. Only the agreed ObjectSearch tag changed in that shared file.

Long custom stage labels also made the Move card popover 1191px wide and the Move all submenu 1120px wide at 320px. `e097d0d0b` caps the text wrapper in the four destination menus while preserving the complete accessible label. The direct Move card popover now fits; the nested Move all menu measures 264px wide and fits at desktop, but initially still started at x=-161 at 320px. With the frame owner's approval, `cd097baf8` passes the existing `popoverModifiers` to the Move all and context Move to parent items. Absolute bounds for both nested menus now pass at 320px and 1504px. `b26760326` adds explicit context Move to bounds coverage alongside Move all. The mounted detail and comparator suites pass **10 tests and 166 assertions**. A baseline replay without the label clamp fails at a 1216px text-wrapper width against the 240px maximum. Public same-state pixelmatch is **N/A**.

The states owner verified the four-branch composition with the submenu implementation at `cd097baf8` and the context-menu bounds test at `b26760326`: 43 tests and 256 assertions passed with both the result menu class and opt-in search feedback in place. A later composition exposed a nested dismissal regression when the context-menu wrapper itself became scrollable. Moving scrolling to the root menu in frame commit `fd4f6f9bb` restored dismissal without weakening the bounds assertions: 44 tests and 273 assertions passed. A focused follow-up including the folded-frame correction passed 14 tests and 203 assertions.

An independent read-only check found no additional comparable civilian dark Checklist, Activity, Profile, Links, List or open-menu capture. It rechecked the known public references and ran additional image searches. Some web queries failed, so this is a bounded search result, not proof that no reference exists.

The directly pictured board, Checklist and Activity are **not** evidence-limited surfaces and remain unverified against the strict under-2% target. The last production-font paired native-pane diagnostics remain Checklist **13.3417% → 13.5864%** and Activity **9.8394% → 9.8348%**. These are historical paired captures, not new measurements after the chip fix; the new chip is absent from those comparison states. The unresolved configuration, content and annotation differences still require a comparable civilian capture or a supported workflow model, rather than another flat-color mask or threshold change. The states owner's separate authenticated round-23 fixture reports Checklist 15.8308% and Activity 10.3796% at the same native crop size, with a different civilian case and Activity source y=133. Those newer values are not interchangeable with this audit's historical paired comparison; neither fixture establishes parity.

## Open assignee result containment

Independent mounted review found that a long civilian username could consume the entire 180px Assigned to suggestion row: the menu scrolled to 386px and the display-name wrapper was 0px wide at both 320px and 1504px viewports. `c3c1da854` adds optional presentation props to `UserPicker`, keeping their existing defaults for all other apps, and opts Workbench into a bounded 280px results panel. Scoped two-line rows preserve the 20px avatar, display name and account label; both text values remain in the DOM and ellipsize independently. Desktop and compact mounted regressions check panel bounds, zero horizontal overflow and at least 40px of display-name width. Reverting the new scoped CSS reproduces an out-of-viewport right edge of 609px at a 320px viewport. The final detail/comparator suite passes **10 tests and 178 assertions**. Biome passes the test, scoped stylesheet and shared picker; the six previously documented Workbench findings are unchanged.

A mechanical follow-up, `eba9091e5`, aligns the presentation API with the concurrent Chat implementation: Workbench passes a single optional `popoverProps` object rather than separate top-level width/class props. The standalone 10-test/178-assertion verification still passes with equivalent presentation. The states owner also verified this aligned API in the eight-suite composition: 49 tests and 340 assertions passed.

The states owner verified the assignee fix in a four-branch composition with the held-Space menu fix `26f650264`: 45 tests and 305 assertions passed. The public footage does not show an open assignee picker. Before/after source pixelmatch is **N/A**; this is a verified local containment correction, not a source-fidelity claim.

## Registered metadata paint follow-up

A fresh selected-pane review reused the frame owner's authenticated server and civilian fixture at 1504×840, DPR 1.5, with the 33px tab-height trial already applied. The source property area is flat `#252a31` at physical x1770/1950/2150, y311–465; its assignment strip is `#383e47` at y488–545. Local tiles added a raised `#383e48` card, multiple shadows, a black gradient and separator borders. `4991019de` replaces only those paints with the native flat palette and transparent separators, preserving geometry and current civilian fields.

Same-session, same-crop pixelmatch at threshold 0.1, no masks:

| Region | Before | After |
| --- | ---: | ---: |
| Metadata, x1557/y311, 699×240 | 13.6528% | 8.3655% |
| Body, x1557/y311, 699×865 | 6.6285% | 5.1615% |
| Entire selected pane, x1557/y111, 699×1149 | 11.9509% | 10.8465% |

These are new registered diagnostics on a different fixture, not replacements for historical paired scores. All remain above 2%; flat paint is improved but the source has a different property grid, tab inventory, configurable checklist and footer. No source labels or domain data were copied. Detail/comparator tests pass 10 tests and 182 assertions, including computed tile fill, absence of shadow/gradient and assignment-strip color. Biome reports existing shared stylesheet warnings only.

## Primary footer action

The lossless Checklist still shows a neutral footer and a full-width blue primary button (`#2d72d2` at x1573–2242, y1215–1259). It does not establish that the reference button advances the card. `77c12231c` applies this presentation to the existing civilian Move now action, preserving its handler, accessible name, disabled last-column state and automatic-move explanation.

A paired Chromium capture of the mounted Workbench at 1504×840 and DPR 1.5 uses the same civilian Permit review fixture, bundled fonts, fixed crop origins and threshold 0.1. Both captures include the 33px tab height and selected-tab paint from the other aspects. The final capture uses the production footer CSS and markup.

| Region | Before | After |
| --- | ---: | ---: |
| Entire selected pane, x1557/y111, 699×1149 | 10.0752% | 6.9316% |
| Footer, x1557/y1176, 699×84 | 49.4039% | 5.2166% |
| Primary button band, x1557/y1212, 699×48 | 86.2005% | 3.5795% |

The captures retain different button text and workflow content; none of these comparisons meets 2%. The focused detail, short-frame and comparator suites passed 11 tests and 190 assertions. The real-server footer flow also passed (1 test, 6 assertions), advancing the civilian card and verifying its last-column disabled state. The states owner verified nine suites in the four-branch composition including the metadata/footer paints and 33px tabs: 51 tests and 348 assertions passed. The mounted test also verifies that the full civilian action name remains available when the label ellipsizes at 320px.

## Registered Checklist regions after the footer change

An independent Chromium replay used the civilian Permit review fixture, bundled fonts, a 1504×840 viewport at DPR 1.5, and the combined 33px tabs with selected fill and outline. At pixelmatch threshold 0.1 with no masks, the full pane differed in 55,797 of 803,151 pixels (6.9473%). The bands below use fixed source coordinates (x=1557, width=699); they are not aligned separately to local text or controls.

| Region | Top / height (physical pixels) | Difference |
| --- | ---: | ---: |
| Tabs | 261 / 50 | 8.9757% |
| Checklist section | 547 / 98 | 8.6581% |
| Case identity | 171 / 90 | 8.1068% |
| Header bar | 111 / 38 | 6.8858% |
| Assignment | 487 / 60 | 6.7430% |
| Metadata | 311 / 176 | 5.7062% |
| Footer | 1176 / 84 | 5.2166% |
| Requirements | 645 / 385 | 4.6486% |

The Checklist section heading now uses the panel canvas color `#252a31` instead of `#252932` (`c4c43189a`). This matches all 600 pixels of a text-free 100×6 sample at (2050, 551) exactly. The change is below the 0.1 comparison threshold and does not reduce the reported pane percentage. The detail, comparator and short-frame suites passed 11 tests and 192 assertions. No pictured band is certified below 2%.

## Identity and heading typography trial

A separate mounted replay included the frame owner's 68px identity band, which places the local tabs at physical y261. With the same civilian Permit review fixture and bundled fonts, the fixed identity crop (x1557/y171, 699×90) measured 8.4502% at 15px. Trials at 13px, 14px and 16px measured 8.1942%, 8.4470% and 8.5583%. The best trial changed only 161 of 62,910 comparison pixels and compared different title text; it does not establish that the source uses 13px. The fixed section crop (x1557/y547, 699×98) stayed at 8.3633% across the 12–14px and 400/600 heading trials. The local heading sits above that crop, so the unchanged section result is not evidence of an equivalent font. The full-pane baseline was 7.0292%; the smallest identity-font trial scored 7.0091%. Threshold remained 0.1 without masking. No trial typography was retained.

## Six-cell metadata trial

The Checklist still shows six metadata fields arranged in three columns and two rows. A mounted trial used existing civilian values (linked object, created date, stage, priority, assignee and object type), retaining the existing Priority and assignee controls. Both captures used the same fixture, bundled fonts, 33px tabs with selected paint and the original 76px identity band. Fixed native crops used x1557, width 699 and threshold 0.1 without masks.

| Region | Current 98px layout | Six cells, 104px | Six cells, 98px |
| --- | ---: | ---: | ---: |
| Pane, y111 / height 1149 | 6.8059% | 7.1217% | 6.8350% |
| Metadata, y311 / height 176 | 5.6859% | 5.8265% | 5.8753% |
| Section, y547 / height 98 | 8.3530% | 8.7224% | 8.3530% |
| Requirements, y645 / height 385 | 4.4219% | 5.2714% | 4.4219% |

Keeping the trial grid at the original height eliminates the downstream differences, but the metadata crop still worsens by 233 pixels. Both layouts were rejected. Matching the number of cells alone does not reproduce the reference's property definitions, values or control inventory, and no production change was made.

## Metadata padding ablation

An independent single-mount replay reproduced all four baseline counts from the six-cell trial with the unchanged production markup. Only the top and bottom padding of `.gx-wb-tiles-wrap` changed; horizontal padding remained 10px. Fixed crops and pixelmatch settings were identical to the six-cell comparison.

| Top / bottom padding (CSS px) | Pane | Metadata | Section | Requirements |
| --- | ---: | ---: | ---: | ---: |
| 10 / 14, baseline | 6.8059% | 5.6859% | 8.3530% | 4.4219% |
| 0 / 14 | 6.9372% | 5.5843% | 8.0333% | 4.9800% |
| 10 / 0 | 7.0012% | 5.6859% | 8.1939% | 5.0844% |
| 0 / 0 | 6.9201% | 5.5843% | 8.1355% | 4.8920% |
| 10 / 20 | 7.0999% | 5.6859% | 8.7224% | 5.2714% |
| 10 / 26 | 7.7137% | 5.6859% | 7.7385% | 7.3920% |

All five trials worsened the full pane and requirements crops. In the source, the strip below the properties begins at physical y488 and the first requirement at y645. In the local fixture, the assignment row begins at y423 and the first requirement around y716. These non-equivalent layouts cannot be aligned by shifting one wrapper. The replay restored a byte-identical baseline; no padding change was retained.

## Activity structure review

A read-only native Activity review found a canvas-colored actor/timestamp header and an inset `#383e47` event body at physical x1614–2232. The avatar gutter remains `#252a31`. Body bands at y440–486, 576–753, 843–924 and 1014–1060 have different heights; some events contain grouped subordinate fields. Avatars occupy approximately 37×37 physical pixels, and timestamp ink includes `#abb3bf`. Author names are obscured, so their weight cannot be inferred reliably.

The local log currently combines actor and event text in a uniformly shaded row, then renders the timestamp. An experimental header/body separation retained the existing generic text and timestamp values. In the database-free production-font fixture with three generic case events, the fixed native Activity pane (source x1557/y130, local x1557/y111; 699×1149, threshold 0.1, no masks) worsened from 98,785 / 803,151 pixels (12.2997%) to 14.3226%. No spacing or structure from that trial was retained. The source establishes a distinct event-body surface, but matching its grouped content and variable cadence requires a supported activity event model rather than guessed fields.

### Activity paint-only test

A second replay retained the three civilian events, the production row dimensions and the bundled fonts. It used 33px tabs with selected-state paint and the 76px identity band. At threshold 0.1 without masks, all bands use x1557 and width 699. The 1149px pane starts at source y130 and local y111; the 780px log-body crop starts at source y398 and local y379.

| Row paint | Pane, 803,151 pixels | Log body, 545,220 pixels |
| --- | ---: | ---: |
| Production `#383e47` | 98,173 (12.2235%) | 37,499 (6.8778%) |
| Solid `#252a31` | 123,678 (15.3991%) | 63,004 (11.5557%) |
| 37 CSS px left canvas gutter | 98,043 (12.2073%) | 37,369 (6.8539%) |
| 37 CSS px left and 14 CSS px right canvas gutters | 98,043 (12.2073%) | 37,369 (6.8539%) |

The gutters improve the pane by only 130 pixels and still run the full height of each row, unlike the source's discrete event bodies. The solid canvas trial removes the body fill altogether. Neither paint treatment was retained. Restoring production paint reproduced this replay's baseline pixel-for-pixel. Its baseline is separate from the structure trial above.

## Comparison input validation

The comparator previously allowed empty buffers with zero dimensions to produce a `NaN` score. `797ed6491` rejects invalid dimensions, mismatched pixel buffer lengths and non-integer crop coordinates before comparison. The scoped regression passed with 29 assertions, including the existing checks that exactly 2% fails and less than 2% passes. This does not change valid comparisons or any reported visual score. A temporary composition with the states owner's autosave retry and focus handoff (`5783f6be9`) passed 13 tests and 212 assertions across the detail, comparator, autosave-state, and short-frame suites. The Add card search retained both its scoped results class and the state feedback prop.

## Requirements label foreground

The lossless Checklist still contains solid `#f6f7f9` strokes in the Requirements label. An isolated bundled-font replay of that same label compared a fixed 125×36 crop at source x1570/y602, using the same placement and 14px regular text for both captures. At threshold 0.1, changing only the foreground reduced the difference from 730 to 697 of 4,500 pixels (16.22% to 15.49%). This is a label calibration, not a new full-pane measurement. The stronger 12px semibold candidate was not retained because the isolated replay does not establish the source size or weight. Commit `608f9452f` changes only the Checklist label foreground; the Links headings and completion badge are unchanged. The mounted detail, comparator and short-frame suites passed 11 tests and 201 assertions.

## Completion-count paint check

The native completion area at x2095–2244/y602–637 contains 104 exact `#72ca9b` pixels. A narrower scan shows all of them at x2209–2235, forming two skewed segments to the right of the count. The count text area x2112–2194 contains none of that exact green. The larger region therefore does not establish green count text. No completion-count color or state change was made from this sample.

## Reproducible current-branch capture

`bun scripts/capture-gotham-workbench-detail.ts /tmp/workbench-current` captures Checklist and Activity at 2256×1260 physical pixels and writes `manifest.json` with the exact civilian fixture, viewport, font weights and panel bounds. It uses the compiled Workbench, current branch styles, bundled fonts and a fixed UTC locale. All browser requests are intercepted locally; it does not start a database or fetch reference media. Existing output files are not overwritten. The regression verifies both distinct tab captures, dimensions, manifest and font loading (1 test, 8 assertions).

This harness deliberately does not inject sibling-branch styles or historical trial rules. Its output is a reproducible capture of the checked-out code, not a replacement for the earlier paired scores. Two independent invocations on the same checkout produced byte-identical Checklist and Activity PNGs and manifests. To compare with existing local copies of the public stills, use the documented registrations:

```sh
bun scripts/compare-gotham-workbench-detail.ts checklist-reference.png /tmp/workbench-current/checklist.png 1557,111,699,1149 1557,111,699,1149 0.1
bun scripts/compare-gotham-workbench-detail.ts activity-reference.png /tmp/workbench-current/activity.png 1557,130,699,1149 1557,111,699,1149 0.1
```

The first unmodified-branch replay at `0df524e81` measured Checklist 63,950/803,151 (7.9624%) and Activity 98,791/803,151 (12.3004%). These are fresh baseline measurements, not regressions from the earlier combined-branch trials: the capture does not include their tab styles or exactly the same fixture. Both exceed 2%. Keep the manifest with any new measurements. The captures are diagnostic media and must not be committed.

## Checklist body density follow-up

The source Requirements heading band spans approximately 49 physical pixels (about 33 CSS px at DPR 1.5), rather than the local 42 CSS px. A single-variable trial changed only the Checklist heading height to 33px, preserving the Links header height and every control and handler. On the committed capture fixture, the fixed full-pane comparison fell from 63,950 to 56,685 of 803,151 pixels (7.9624% to 7.0578%); the requirement rows crop (x1557/y645, 699×385) fell from 19,796 to 12,564 of 269,115 pixels (7.3560% to 4.6686%). Threshold remained 0.1 without masks. A new capture using production CSS reproduced those counts.

Other independent spacing trials were not retained: section height 39px yielded pane7.5692%, compact destination7.2643%, and their combination with the heading7.2585%, all worse than the heading-only result. Commit `9c569e2f5` applies only the source-supported heading density; 12 scoped tests and 210 assertions pass. Neither the full pane nor requirement rows meets 2%. A disposable composition with the states branch at `aa51e18ce` passed 15 tests and 226 assertions across detail, capture, comparator, autosave state and short-frame coverage. The Add card merge retained both the scoped results class and `showFeedback`. The composition was removed; no new visual measurement was taken.

A follow-up with the 33px heading, completed marker, and sibling tab styling in place re-tested section and destination spacing. At the same fixed pane crop and threshold, the baseline was 55,936/803,151 (6.9646%). Reducing the section to 39px yielded 7.0348%; the compact destination trial yielded 7.0355%; combining them yielded 7.1104%. Neither additional spacing change was retained. This is a separate replay from the standalone comparison below.

## Completed requirement marker

Native rows show a small skewed `#72ca9b` segment, with colored ink at x1590–1605/y671–680 and repeated at y848–857. The local completed marker was a 26 CSS px lime circle. Commit `68bd7fd5a` keeps the 26px layout container, row button, pressed semantics and handler, but replaces only the completed visual with a centered 8×6px skewed segment. The unchecked marker is unchanged.

At the same fixed native registrations and threshold 0.1, the pane improved from 56,684 to 56,123 of 803,151 pixels (7.0577% to 6.9879%) and the requirement rows from 12,564 to 12,002 of 269,115 pixels (4.6686% to 4.4598%). The one-pixel pane baseline difference from the prior heading run is recorded rather than rounded away. A production-CSS capture reproduced both after counts. The four focused files passed 12 tests and 214 assertions. The follow-up mounted regression `acf630c2a` toggles a real checklist button on and off, verifies that `aria-pressed` and the segment track the state, and checks that the button bounds do not move. With that coverage, the final four-file run passed 12 tests and 221 assertions. These are full-crop improvements, not under-2% parity.

## Checklist heading casing

The source uses sentence case for the checklist heading. Commit `38356ec67` removes the uppercase transform from the existing civilian Checklist label without changing its wording, font size, or layout. With the same fixture and fixed pane crop, the isolated style trial changed 56,122 to 56,102 differing pixels out of 803,151 (6.9877% to 6.9852%). This small gain does not establish parity or the source font. The four-file focused run passed 12 tests and 222 assertions.

## Tab-height interaction on the current detail fixture

A temporary CSS-only composition combined the current detail branch with the states branch's styles. Adding the frame branch's two 33px tab-height rules to that fixture worsened the fixed pane from 53,593/803,151 (6.6728%) to 55,996/803,151 (6.9720%). The fixed tabs band changed from 2,900/34,950 (8.2976%) to 3,097/34,950 (8.8612%); requirements changed from 12,002/269,115 (4.4598%) to 12,817/269,115 (4.7626%). These are same-session single-variable measurements, not a complete four-branch integration or a replacement for the frame owner's earlier fixture. The frame owner reverted those two rules in `57af4af07` after reviewing this comparison. The detail branch did not change frame geometry.

## Round 24 Checklist connector

The [public article animation](https://miro.medium.com/v2/1*DLfoZeaanb4y2DunIsvhbA.gif) at 0:00 and the lossless Checklist still show separate markers, not a continuous vertical rail. In the still, x1584–1612 between the markers stays neutral except where text or row decoration crosses that region. Removed the local olive connector (`ef277d4b1`) without changing row height, marker paint, tab layout, or checklist interaction.

The paired Chromium fixture uses the same 1504×840 CSS viewport, DPR 1.5, bundled fonts, and civilian data before and after. Pixelmatch threshold is 0.1 with no mask. Coordinates are native pixels.

| Surface | Crop | Before | After |
| --- | --- | ---: | ---: |
| Checklist pane | x1557/y111, 699×1149 in both | 53,592/803,151 (6.6727%) | 53,377/803,151 (6.6459%) |
| Checklist rows | x1557/y645, 699×385 in both | 12,002/269,115 (4.4598%) | 11,787/269,115 (4.3799%) |
| Activity pane | x1557/y130 source, x1557/y111 local, 699×1149 | 98,643/803,151 (12.2820%) | 98,643/803,151 (12.2820%) |
| Profile, Links, List view and open pickers | No comparable public frame | N/A | N/A |

The Activity captures were byte-identical. Exploratory unchecked-marker and typography variants lowered the fixed Checklist difference slightly, but the still does not establish a stable unchecked marker or text weight against different workflow labels; neither variant was retained. No full-card parity score is supported by the isolated progress-marker crop. The local server started on port 8949 and returned the login redirect; the measurements above come from the mounted Workbench fixture, not an authenticated live render. New video searches could not run because `yt-dlp` was absent from this worktree's environment; this round rechecked the existing direct sources instead.

The detail, capture and comparator files passed together through the slot limiter (11 tests, 219 assertions), including a mounted check that the row no longer generates a connector and that toggling the marker preserves the row bounds. Biome reported no errors and existing shared stylesheet warnings only.

## Completion marks in forced colors

In Chromium forced-colors mode, the completed Checklist segment had the same white fill as its background, and the card's filled and unfilled progress segments lost their distinction. Commit `9a857a073` uses system colors to preserve the completed mark and the filled-versus-outlined distinction. The focused regression failed before the change and passed afterward (1 test, 4 assertions through the slot limiter). Normal-mode rules are unchanged. No public forced-colors frame was found, so this comparison is N/A, not a visual match.

A renewed search surfaced the [public SDK preview still](https://images.ctfassets.net/xrfr7uokpv1b/3cuLdXpynCHWcdfakyEI9D/7e8f3d460286cf25af1405357056acba/target-api-first-frame.jpg). The JPEG is 1726×966, not 1920×1080 as initially reported to the team. It is a compressed preview of the unselected Workbench board, with stage columns across the full width and no map or selected detail pane. It is not a native pixel baseline and supplies no comparable Checklist, Activity, Profile, Links, List view, picker or forced-colors state. The progress-paint measurements use the separate lossless Activity still from the public article. An isolated 35×10 pip-pair paint and geometry trial against the lossless Activity still reduced a 63.71% baseline to 18.57% at threshold 0.1 with local crop offsets tried around the drawn marks. That diagnostic does not establish a full-card match or how the pictured segment count maps to our four steps. An isolated 22×20 single-chevron trial could match the pictured glyph, but it would imply disclosure on a local toggle that does not expand anything. Neither normal-mode styling trial was retained.

## Assignee keyboard focus

The Assigned to input suppressed Blueprint's focus shadow without replacing it. In a Chromium fixture using the production styles, Tab focused the input but reported `outline-style: none` in dark and forced-colors modes. Commit `de55959c3` adds an inset focus-visible outline, using the system highlight in forced colors. The regression fails before the fix and passes afterward with six assertions covering focus and completion markers. No comparable public focus frame was found, so pixel comparison is N/A; resting styles did not change.

## Scoped verification after shared-host timeouts

After the assignee focus fix, the combined run passed 11 of 12 tests; the long mounted scenario reached its 60-second limit. Commit `3a238e1e9` separates the original checks into four cases: selected detail content, List view and linked filter and add-card search, assignee suggestions, and stage and context submenus. The scenarios share the compiled fixture and retain their assertions. The next scoped run passed all 15 tests with 225 assertions across the detail, capture and comparator files. This test-only change leaves all visual measurements unchanged. A later combined rerun after the inset-focus and read-only label fixes passed 13 of 17 tests. The four production-component mount cases timed out at 60 seconds under shared host load, with no assertion mismatch reported. The two new regressions passed both in isolation and in that combined run.

## Keyboard focus within scrollports

Blueprint's 2px outline and 2px positive offset put the focus ring 4px outside full-width priority headings and Checklist buttons. Their scrollports clipped the sides, and the first heading also lost the top edge. Commit `63bd25a23` insets the existing outline without changing its color, button bounds or resting styles. The Chromium Tab regression failed on the 4px protrusion before the change and passed with six assertions afterward. Public focus comparison remains N/A.

## Read-only assignee label containment

In public read-only mode, `workbench.tsx` renders the assignee as a direct `<b>` child of `.gx-wb-tile-row` rather than `UserPicker`. At 320px, a long unbroken civilian assignee expanded the metadata row by 3,208px. Commit `556685b86` constrains `.gx-wb-tile-row > b` with `min-width: 0` and single-line ellipsis, preserving full DOM text and leaving normal editable `UserPicker` rows unchanged. The focused Chromium regression failed before (`3208 > 1`) and passed afterward (1 test, 3 assertions). Public read-only comparison is N/A.

## Completed progress fill

The lossless Activity still shows green in the interior of the completed progress segment on the second card. A paint-only Chromium comparison at DPR 1.5 used a fixed 6×4 native crop at source x545/y389 and local x34/y33. At threshold 0.02, changing the fill from `#d1f26d` to `#72ca9b` reduced mismatches from 23/24 (95.83%) to 1/24 (4.17%). Commit `25e3e3c6e` retains only the fill change. The focused CSS regression failed before and passed afterward with 16 assertions. Segment count, dimensions, incomplete paint and system colors are unchanged. This is a fill sample, not a full-card or pane parity measurement.

## Incomplete progress fill trial

A later paint-only trial used the incomplete-segment interior at source x560/y389 and local x55/y33, again 6×4 native pixels at DPR 1.5 and threshold 0.02. Darkening `#5f6b7c` to source `#404854` reduced mismatches from 23/24 to 1/24, but the source segment also has a brighter outline. The local segment has no outline: fill-only darkening reduces its contrast against `#2f343c` from 2.314:1 to 1.355:1. No incomplete-fill change was retained, and this isolated interior score is not a full-marker match. A supported outline/geometry comparison is needed before changing the visible incomplete marker.

A follow-up retained the original segment geometry and tested the darker fill together with the brighter inset edge. In the fixed 20×10 native marker crop (Activity source x554/y283, local x29/y30, DPR 1.5, threshold 0.1), this reduced mismatches from 98/200 (49.00%) to 25/200 (12.50%). Commit `8e576194f` retains the `#404854` fill and 1px inset `#8c9198` edge in normal colors only. The edge has 3.946:1 color contrast against the neutral card fill; this is a color-pair measurement, not a guarantee for every antialiased edge pixel. The focused style and forced-colors regressions passed together (2 tests, 25 assertions). Full marker parity remains unverified.

## Current pane replay

A fresh mounted Chromium capture after both card progress paint changes reproduced the fixed full-pane scores: Checklist 53,377/803,151 (6.6459%) and Activity 98,643/803,151 (12.2820%), using the same native registrations and threshold 0.1. The progress corrections do not affect either pane. Five focused checks (comparator, card paint, forced colors, inset focus and read-only assignee) passed before the outer command timed out while running the capture test. The capture test passed separately with eight assertions. This was not a new full-suite run. A later three-file run passed 15 of 17 tests, including all four production-component mount cases. The compact tabs fixture and capture test timed out at 60 seconds. Commit `19e3a562e` prebuilds the compact tabs fixture and serves it over loopback rather than injecting the bundle into the page. The compact case then passed in isolation with all 23 assertions. The capture test had already passed separately on the same production code. No production styles or capture scores changed. A subsequent clean three-file run on `a3ee2c658` passed all 17 tests across `gotham-workbench-detail.test.ts`, `gotham-workbench-detail-compare.test.ts`, and `gotham-workbench-detail-capture.test.ts` (239 assertions, 0 failures).

## Completed progress edge trial

A completed-marker inset-edge trial was rejected. Against the fixed 20×10 source crop x538/y386, local x28/y30 changed from 66/200 mismatches to 67/200 at threshold 0.1. Moving the local crop to y29 changed 78/200 to 59/200, but that is a different registration. The best scores across registrations do not demonstrate a gain at the fixed registration. No completed-edge change was retained.

## Round 25 neutral-card perimeter

Re-downloaded the two public lossless article stills listed above. In both, an unselected card's left edge has a one-physical-pixel `#55595d` perimeter followed by five `#5f6b7c` accent pixels. The local card instead used its entire two-CSS-pixel left border as the accent, leaving no neutral perimeter. This is independent of object labels and progress counts. The selected-card treatment is not the same across the two stills and was left unchanged.

Commit `cb516cb3d` changes only unselected Workbench cards: a 1px neutral border, a 3px inset accent, and a compensating 1px of left padding. The content origin and card bounds stay fixed. LogX keeps its existing border and shadow. The same production-font fixture was captured at 1504×840 CSS pixels, DPR 1.5, before and after, with a board screenshot taken before card selection. The capture command above now also writes that unselected `board.png`; it waits for the fixture card to be visible and unpressed before taking it. No source data, masks, sibling styles, or source-dependent registration were injected.

| Surface | Fixed native registration | Before | After |
| --- | --- | ---: | ---: |
| Neutral card edge including surrounding canvas, Checklist source | source x467/y240, local x18/y249; 16×55, threshold 0.02 | 171/880 (19.4318%) | 61/880 (6.9318%) |
| Same neutral card edge, Activity source | source x467/y260, local x18/y249; 16×55, threshold 0.02 | 171/880 (19.4318%) | 61/880 (6.9318%) |
| Checklist pane | source/local x1557/y111; 699×1149, threshold 0.1 | 53,377/803,151 (6.6459%) | 53,377/803,151 (6.6459%) |
| Activity pane | source x1557/y130, local x1557/y111; 699×1149, threshold 0.1 | 98,643/803,151 (12.2820%) | 98,643/803,151 (12.2820%) |
| Profile, Links, List view, open pickers and focus | No comparable public capture | N/A | N/A |

The remaining edge difference includes subpixel border/accent antialiasing and the local external shadow. The two matched edge results support a component correction, not a full-card or whole-board parity claim. The fixed pane scores are unchanged because the fixture card is selected in those captures. The registered diff and overlay images were inspected and kept only in temporary scratch storage.

The mounted regression fails before the change on the neutral border color (`rgb(95, 107, 124)` instead of `rgb(85, 89, 93)`). It passes afterward through the slot limiter (1 test, 6 assertions), checking the separate perimeter/accent and that selected Workbench and LogX paint remain unchanged. Biome reported no errors and shared stylesheet warnings. Public Kanban documentation was rechecked as a secondary structural source; it does not supply a modern dark open-state baseline. Renewed image searches for Workbench Checklist and Activity returned no results. Web searches combining Workbench with Profile, requirements, AIPCon and Kanban returned the already inventoried brief and SDK preview, plus text references, but no additional same-state images. Unpictured controls remain evidence-limited using the neighboring Blueprint conventions. `yt-dlp` remains unavailable in this shell, so no new video was downloaded. The disposable database and port 8949 server were started; GET `/workspace/targetWorkbench` returned the expected login redirect. Measurements here use the production-component Chromium fixture, not an authenticated server capture.

## Round 25 verification follow-up

The three-file regression run after the card-edge change passed 17 of 18 tests. One existing long-label check still asserted the old accent as the border color. Commit `4183bfd21` updates it to require the measured neutral border and separately require the slate inset accent; the focused case passed all 13 assertions afterward. No assertion was deleted. The reproducible capture now also emits the unselected board (`80f1b70c6`); its regression passed with 11 assertions, checking all three images and native dimensions. Biome checked the changed TypeScript without findings, and pairwise merge-tree checks against the frame, states and flows branches were conflict-free. A fresh three-file run on `60f8ffaba` then passed all 18 tests with 249 assertions using the standard 60-second per-test timeout. No new runtime style change was made in this follow-up.

## Unchecked Checklist outline trial

The local olive ring has 1.64:1 color contrast against its fill, measured from computed styles in the Chromium fixture. A browser-only trial reused the unfilled card progress outline (`#8c9198`), giving 3.95:1 without changing ring geometry or the completed marker. Against the lossless Checklist still at threshold 0.1, the fixed pane crop (x1557/y111, 699×1149) worsened from 53,378/803,151 (6.6461%) to 53,409/803,151 (6.6499%); the requirement rows (x1557/y645, 699×385) worsened from 11,787/269,115 (4.3799%) to 11,819/269,115 (4.3918%). The brighter circular ring did not match the source marker, so neither the trial style nor the temporary contrast check was retained. The contrast issue remains open; a distinguishable marker closer to the source shape would need separate verification.

## Four-owner replay

Sequential merges in a detached worktree combined detail `af408fe62`, frame `cf69c3626`, states `52a6ada73`, and flows `20ff7de4d`. An octopus merge rejected the shared report; the sequential merges completed without manual resolution. The composed build passed all 18 owned detail, capture and comparator tests with 249 assertions at the standard timeout. Replaying the same fixed crops at threshold 0.1 measured 53,377/803,151 (6.6459%) for Checklist and 98,643/803,151 (12.2820%) for Activity. Neither sibling integration nor this verification changed the component styling or closed the remaining visual gaps.

## Links action keyboard outline

The Links tab's Add as card/Show card button sits against the pane scrollport's right edge. Blueprint's 2px outline and positive 2px offset extended it 4px outside that scrollport. The related object button already had an inset focus rule, but the adjacent icon action did not. Commit `8eda45088` adds an inset offset only for `.gx-wb-links .gx-wb-link-row .gx-wb-icon:focus-visible`, preserving button bounds and every resting style. The production-style Chromium regression fails on the 4px protrusion before the change and passes all 12 assertions afterward in both normal and forced colors. Biome reports no errors and only existing shared stylesheet warnings. No public same-state focus capture exists, so product pixels are N/A; Checklist and Activity resting captures are unchanged by this focus-only rule.

## Narrow Profile property values

The shared property grid reserves 120px for labels, leaving only 11px for a value in a 160px Workbench pane. Commit `568fdff98` caps the label column at 40% of the available row width, retaining the 120px desktop cap and leaving other apps unchanged. The Chromium regression failed before the change and passed nine assertions afterward, checking value width and overflow from 160px to 320px and the unchanged label width at 466px. Biome reported no errors and only existing stylesheet warnings. No public same-state Profile capture was found; product pixel comparison is N/A.

## Final five-file regression

After the Links and Profile fixes, the combined run passed 17 of 20 tests, including both new regressions. The capture, compact pane, and List view scenarios hit the 60-second per-test limit. The pane timeout also produced a browser-closed error during the pending Escape action. No assertions or time limits were changed. The capture case passed separately afterward with 11 assertions. The compact-pane and List view cases then passed together in a filtered rerun with 59 assertions. All reruns used the unchanged timeout. The earlier 18-test clean run and the four-owner replay predate the Links and Profile fixes. A second five-file run passed 18 of 20 tests, including capture, both new regressions and the compact pane. The List view and stage/context submenu tests hit the 60-second limit; each left a pending browser action that reported a closed target during teardown. The List view had passed on the filtered rerun, and the submenu case passed in the first five-file batch. No runtime or test changes were made between these runs.

## Independent configured-profile replay

Replayed committed profile implementation `b06709f75` in a detached worktree, with the existing 1504×840/DPR1.5 fixture and unchanged native crop registrations. The default board measured Checklist 53,377/803,151 (6.6459%) and Activity 98,643/803,151 (12.2820%). The configured permit workflow measured Checklist 55,402/803,151 (6.8981%) and Activity 98,414/803,151 (12.2535%). These reproduce the configuration owner's results. The neutral card-edge crop remained 61/880 (6.9318%, threshold 0.02) with and without the profile. The configured fixture contains six real panels and five civilian requirements, not the source's configured content; it is not a controlled paint improvement. The paired Checklist and Activity overlay were reviewed, and the temporary capture worktree and media were removed. The persistent configuration model enables further work but does not itself close the source-backed pane differences.

## Activity avatar size trial

The native avatar footprint is about 37 physical pixels wide. At DPR 1.5, the local 16px avatar is 24 physical pixels wide. A browser-only trial enlarged just the Activity avatar box to 25 CSS px while keeping the civilian author, event text, timestamp and capture registration fixed. At threshold 0.1, the Activity pane worsened from 98,643 to 99,696 of 803,151 differing pixels (12.2820% to 12.4131%). The log-body crop worsened by the same 1,053 pixels, from 6.9134% to 7.1065% (source x1557/y398, local x1557/y379, 699×780). Enlarging the avatar within the current inline author/event row does not reproduce the source's separate actor gutter. The trial was discarded; no runtime or test changes were retained.

## Higher-contrast preference

The rejected default-mode outline trial is now available only for users who request higher contrast. Commit `0d654265c` scopes the existing card-progress outline color `#8c9198` to unchecked Checklist markers under `(prefers-contrast: more) and (forced-colors: none)`. The edge/fill color pair is 3.95:1 instead of 1.64:1. Normal mode retains the source-comparison baseline; forced colors keeps its system-color treatment. The Chromium media-toggle regression fails before and passes after (one test, three assertions), checking both preserved modes as well as the opt-in color. Biome reported no errors and existing shared stylesheet warnings. No public higher-contrast capture exists, so product pixels remain N/A; this is not a native matching improvement.

## Clean complete component regression

A fresh six-file run on `03f341852` passed all 21 owned tests with 277 assertions at the unchanged 60-second per-test limit, including the capture, mounted content, List view, submenus, normal/forced/higher-contrast palettes, Links focus, Profile grid and comparator. This supersedes earlier batch timeout results for local regression status, not the measured visual mismatches. No additional runtime change was made for this run.

## Grouped Activity legacy replay

Independently replayed renderer commit `03d341f6e` in a detached worktree. The original three-entry legacy fixture remains exactly 98,643/803,151 differing pixels (12.2820%) in the native Activity pane registration. Appending one separate civilian priority-change event to those three logs gives 108,776/803,151 (13.5437%). The second capture changes the number and contents of events and is only a renderer diagnostic, not a paint improvement or regression comparison. The legacy replay confirms the new grouped renderer does not silently restyle old log entries. The scratch fixture, detached worktree and reference media were removed. Further source comparison must use a clearly documented civilian event set rather than selecting event content to minimize a score.

## Neutral card outer-shadow trial

Both lossless stills show a flat `#1c2127` gutter next to the sampled neutral card edge, while the local outer shadow darkens its first three pixels. A browser-only trial removed the outer shadow, retaining the inset accent, border, and content geometry. In both fixed 16×55 edge crops the result stayed at 61/880 (6.9318%) at the registered threshold 0.02. The Checklist crop improved from 118/880 (13.4091%) to 61/880 (6.9318%) at the stricter threshold 0.01. A wider 300×55 Checklist crop remained 3302/16500 (20.0121%) at 0.02 and 1967/16500 (11.9212%) at 0.1. The trial confirms the local gutter difference but does not establish that removing the entire shadow improves the card at the established thresholds, so no runtime change was retained.

## Grouped Activity and detail compatibility

A detached merge of detail `07a1b9990` and grouped Activity `0cb9d7e27` completed without conflict. The Activity model and mounted renderer, Profile width, higher-contrast marker, Links focus and comparator passed together: 8 tests and 102 assertions. This run checked legacy and grouped rows side by side, including narrow widths; it did not run the separate authenticated Activity persistence suite or establish a new pixel score.

## Configured profile and Activity integration

A direct merge of profile `650350d9d` and Activity `0cb9d7e27` conflicts in four places in `web/gotham/workbench.tsx`. Detached verification at `0100e6f4e` combined both import sets without the unused `PersonAvatar`, kept both `Board.profile` and `Card.events`, recorded requirement changes by stable profile requirement ID and label, and rendered `ActivityLog` under `selectedTab.kind === "activity"`. The four profile and Activity model and mounted suites passed 9 tests with 76 assertions. Neither owner's branch was changed. The first authenticated replay reached the persisted changes but expected Activity's standalone requirement key `3`, rather than the profile model's stable `default-3`. Detached test commit `059ab535e` updates only that expectation. The next authenticated replay passed both cases with 32 assertions through the slot limiter, including persisted grouping, session-stamped authors, legacy mirrors and the reloaded Activity pane. No new source score was measured.

## Completed requirement edge

Reopened the lossless Checklist still and scanned both repeated completed markers. Both show the same light edge around the `#72ca9b` interior. Commit `44da43e24` adds an inset `#aadfc3` edge to the existing 8×6 CSS-pixel segment only in normal colors. It does not change the marker box, requirement row, pressed state, event model or system-color fallback.

The fixed 23×23 native crops (source x1587/y665 and x1587/y842; local x1585/y746, DPR 1.5, threshold 0.02) each improve from 35/529 (6.6163%) to 27/529 (5.1040%). At threshold 0.1 the unmasked Checklist pane improves from 53,377/803,151 (6.6459%) to 53,363/803,151 (6.6442%); requirement rows improve from 11,787/269,115 (4.3799%) to 11,773/269,115 (4.3747%). Activity is byte-identical. This is a small measured component improvement, not a completed marker or pane match. The production capture helper produced both before and after; no event or label fixture was altered. Paired native crops, overlays and diffs were generated in scratch storage.

A follow-up browser-only raster trial kept the fixed 23×23 registration and compared 16 width, height and offset variants. None beat the retained 27/529 result: changing the segment to 8.5px wide or 6.5px high produced 35–106 differing pixels, while half-pixel offset variants were unchanged or worse. No geometry change was retained.

The mounted regression failed before on the missing inset edge and passed afterward alongside the existing contrast-preference test: two tests, eight assertions through the limiter. It verifies unchanged dimensions and green fill, higher-contrast behavior, and removal of the shadow in forced colors. Biome reported no errors and existing shared stylesheet warnings.

## Remaining evidence limits

A renewed public Kanban guide review confirms that prominent card properties and conditional formatting are configured in Ontology Manager, while a state's Display editor can override and reorder visible properties. It says Autopilot uses a panel object view for the sidebar when one is available. This supports configuration-dependent content, but is not a configuration contract for the older dark Target Workbench source or proof that its tabs can be copied into our civilian app. No new matching dark screenshot was identified.

A bounded local bundle check found the Workbench route and launcher registration, artifact media type, and board resource identifiers. The inspected matches and captured-response search did not establish a configuration schema for the pictured tabs, metadata fields, requirements, or grouped Activity events. These findings identify the app, but do not justify adding inert tabs or guessing how to map the pictured fields onto the civilian board. The team assigned `ref-gotham-workbench-look-states.workbench-profile-configuration` (board posts #54424 and #54759) to add persisted civilian tabs, properties and Checklist configuration with a working editor. The owner committed that prerequisite in `b06709f75`; the independent replay above exercises the new configuration without changing real Activity entries. The profile editor and filtered properties tab have no comparable public capture. Activity still needs a separate grouped-event model based on actual civilian events, with event grouping and row rendering verified independently. Follow-up `ref-gotham-workbench-look-detail.workbench-activity-events` owns this additive event model, legacy compatibility, author integrity and renderer verification. Configurable tabs alone do not close its measured difference.

- Local `Pips` renders three visual segments while reporting all four civilian checklist steps in its accessible label. The reference's card metadata does not establish whether those segments map 1:1 to checklist requirements, so the three-segment display was left unchanged.
- The direct source's card metadata and workflow labels cannot be copied. A comparable civilian fixture is needed for a meaningful card-only pixel diff.
- No public frame establishes every open control, menu, assignee picker, loading state or focus state.
- Frame geometry and narrow viewport containment belong to the Workbench frame audit; non-default async states belong to the states audit; interaction handlers belong to the flows audit.

## Grouped Activity event model (activity-events follow-up)

Branch `r25/ref-gotham-workbench-look-detail.workbench-activity-events` adds versioned card events backed by the real move, priority, assignment and requirement mutations, server-stamped authors and the header/body renderer (`5f65434d8`, `098e7f7a9`, `03d341f6e`, `0cb9d7e27`, `94e7014dd`). Native Activity pane, source x1557/y130 vs local x1557/y111, 699×1149, threshold 0.1, no masks, against the lossless public Activity still:

| Capture | Differing pixels | Note |
| --- | ---: | --- |
| Legacy three-entry fixture, this branch | 98,643 (12.2820%) | byte-for-byte the same score as before; legacy rendering unchanged |
| Civilian grouped fixture: one legacy Created entry plus two real-shaped events (requirement completed, priority 2→1), first renderer `03d341f6e` | 108,895 (13.5585%) | body inset x1628–2234, too far right |
| Same fixture after `94e7014dd` (body x1617–2229 vs source x1616–2230, single change inline) | 107,611 (13.3986%) | 6px vertical padding trial gave 13.2828%, but the single-line body was 42px vs the source's 46px, so it was not retained |

The body's horizontal inset now matches the source to within 1px on each side. The grouped fixture is still worse than the legacy capture because the source shows five events of different heights with subordinate fields that we cannot read, while ours shows two events. The legacy and grouped scores come from different content and are not a regression or improvement comparison. Neither capture is below 2%, so no parity is claimed. The grouped fixture is a temporary copy of `scripts/capture-gotham-workbench-detail.ts` with the card replaced by `log: [Case created]` and two events, and it was not committed.

A follow-up trial increased the event item padding from 10px to 14px vertically. That makes the distance between successive event bodies 90 physical px, the same as the source's first two bodies (y486→576). It worsened the grouped fixture from 107,611 to 111,537 pixels (13.3986% → 13.8874%) and was not retained. The fixture's two events and one legacy row cannot share the source's five-event layout, so matching the spacing between bodies alone moves the content further from the source.

Avatar gutter check (no change): a scan for non-canvas pixels left of the event body (x1560–1615) finds the source avatar region at x1571–1615, and the local 24 CSS px avatar at x1579–1615 (36 physical px). Both end where the body begins at x1616/1617. The source extent includes ink that cannot be separated from the obscured author label, and the earlier review measured the avatar alone at about 37×37 physical px, so the local 36px avatar was kept. The remaining Activity residual is in the event text, count and heights, which are content rather than component geometry.

Header layout trial (rejected): the source header has the name and timestamp stacked beside the avatar. Its `#abb3bf` timestamp ink starts at x1616 just above the event body, and only 41 exact `#abb3bf` pixels are visible, compared with 206 in the local single-row header at x1978–2164. A two-row grid header (24px avatar spanning name and time) regressed the grouped fixture from 13.3986% to 14.1714%. It raises every event 13 physical px above the source bodies, which are already shifted by the different event count, and was reverted. The single-row header remains.

Actor weight sweep (not retained): with geometry unchanged, the grouped fixture measured 107,611 (13.3986%) at the inherited bold weight, 107,483 (13.3827%) at 600 and 106,757 (13.2923%) at 400. The source author names are obscured, so their weight cannot be read from the still. The small gain at 400 comes from fewer local ink pixels over an unreadable area, not from a matched glyph. The bold actor label, which follows the neighbouring legacy Activity row, was kept.

## Round 26 revalidation

The board and the teammate posts through round 26 add no new Workbench source, no paired Checklist, Profile, Links, List or open-control capture, and no request to this scope. The directly pictured residuals are unchanged from the previous round (Checklist 6.6442%, Activity 12.2820%, tab band 8.4950%), and the configured civilian profile diagnostic (6.8981%) is not like-for-like content. No runtime change was made, so before and after values are N/A. Strict parity is not certified. No video was downloaded, and no port, database or scratch directory is open for this agent.

Round 26 regression note: a three-file batch (detail, comparator, marker contrast) passed 18 of 19 with one failure under shared host load. The main detail file rerun alone passed 16/16 with 209 assertions at the unchanged 60-second limit, so the failure was a load timeout and not a regression. Nothing in the pictured residuals changed.

Round 26 search note: three renewed web searches for Workbench, Autopilot Kanban and Maven board screenshots failed at the search service, so no new source could be checked this round. The source list above is unchanged.

Round 26 video search: with yt-dlp reinstalled, searches for Target Workbench, Maven targeting and Autopilot kanban returned Maven and Gotham demos already reviewed or showing map and graph workflows. A download of the Maven builders talk was refused by YouTube without sign-in, and no workaround was used. The Workbench flows teammate sampled Q5uVckUvGcQ at 480p and found no board. No new Workbench source resulted.

## Tooltip Escape dismissal (round 26)

A mounted probe of the List view button showed one `.bp6-tooltip` still open after Escape while the trigger was hovered and focused. The cause is the same Blueprint PopoverNext behaviour that the Explorer and Slides states audits found. `de95472fe` adds `web/gotham/workbench-tooltip.tsx`, a controlled wrapper that closes on a non-composing Escape through a capture listener, and routes the `Tip` helper through it. Visuals, hover delay, placement and focus handling are unchanged. The existing tooltip test now presses Escape and asserts the tooltip detaches while focus stays on the active control; it passed 1/1 with 11 assertions through the limiter. There is no public frame for a Workbench tooltip, so pixel comparison is N/A.

## Card glyph contrast on custom ontology colours (round 26)

Object type glyphs on the card tile (`#383e47`) take the type colour directly. All nine built-in type colours measure at least 3.11:1, but ontology types can carry any colour, and `#2D72D2`, `#CD4246`, `#238551`, `#1C6E42` and `#5F6B7C` measure between 1.72:1 and 2.33:1, so the glyph almost vanishes. `web/gotham/workbench-ink.ts` returns the colour unchanged when it already reaches 3:1 and otherwise mixes it toward white in 5% steps until it does. Built-in colours, tile size, glyph size and card geometry are untouched, so no pictured crop moves. `server/test/gotham-workbench-glyph-ink.test.ts` asserts that the nine built-in colours are returned byte for byte, that the five low-contrast and two extreme colours reach 3:1, and that non-hex values pass through (1 test, 25 assertions). The detail file still passes 16/16 with 209 assertions. There is no public frame for custom-coloured cards, so pixel comparison is N/A.

The Links rows draw the same type glyph on the `#2f343c` row fill, so `legibleGlyphColor` takes the background as a second argument and the Links icon now passes it. `#4C90F0` stays unchanged there, `#1C6E42` is lightened to 3:1, and the test grew to 28 assertions. No public Links frame exists, so pixel comparison is N/A.

Round 26 coordination note: a duplicate of the profile editor forced-colors input focus rule was reverted because the Workbench states branch already ships it (`05d14596a` with `gotham-workbench-profile-input-focus.test.ts`). My probe independently confirmed the defect: the Panel title and Requirement inputs had no outline when focused in both forced-colors palettes. The states commit is the one to merge.

## Popover boundaries and legacy IME Escape (round 26)

A mounted probe in forced colors showed that the sort menu and the card context menu had no boundary: both `.bp6-popover` and its content reported `box-shadow: none` and `border: none 0px` in light and dark palettes, because Blueprint draws the edge with a shadow that forced colors drops. `Workbench` is now a thin wrapper that places the board under Blueprint's `PortalProvider` with `portalClassName="gx-wb-portal"`, so every Workbench popover and submenu is covered without touching each call site. `web/gotham/workbench-portal.css` gives `.gx-wb-portal .bp6-popover` a 1px `CanvasText` border in forced colors only. `server/test/gotham-workbench-portal-forced.test.ts` opens the sort menu and the card context menu in both palettes and asserts the portal class and a solid 1px border, and that normal colors keep no border. Before the CSS the style was `none`; afterwards it passes (1 test, 5 assertions). The tooltip, menu composition and popover files still pass; the tooltip test takes about 55–63 seconds on a loaded host, so it needs the longer limit there.

The tooltip Escape wrapper also ignores `keyCode 229` with `isComposing` false, the legacy IME report that the Slides states audit found. The tooltip test dispatches that event and asserts the tooltip stays, and it failed before the guard. There is no public frame for these popovers or tooltips, so pixel comparison is N/A.

## Composition with the other Workbench branches (round 26)

A detached merge of this branch with the current frame, states and flows branches completed without conflicts. On that composed tree the popover boundary test, the tooltip test (including the legacy IME case) and the glyph contrast test all passed (3 tests) at a 120-second limit; the tooltip and popover cases take about 58–67 seconds each on a loaded host. The scratch worktree was removed.

The tooltip test now dispatches both composing forms (`isComposing: true`, and `keyCode 229` with `isComposing: false`) while the tooltip is open from hover and focus has moved to the search box, which is the hovered-tooltip-with-focus-elsewhere case the Gaia states audit found Blueprint's global Escape handler can bypass. The tooltip stays open for both and closes on a real Escape, so the wrapper's capture listener covers it; no runtime change was needed (1 test passes).

Correction to the composing Escape note above: the first version of that check counted tooltips immediately after dispatching the key, before Blueprint's close transition removed the node, so it could not fail and the "no runtime change needed" conclusion was wrong. With a 700 ms wait the check failed for a hovered tooltip whose trigger lacked focus (search box focused, pointer over List view): Blueprint's own document-level Escape handler, attached to hover tooltips, closed it despite the wrapper's composing guard. `WorkbenchTooltip` now passes `canEscapeKeyClose={false}` so its guarded capture listener owns Escape. The test covers `isComposing: true` and `keyCode 229` for both the focused and the hover-only case, then a real Escape that closes it; it fails without the prop and passes with it (1 test). No public frame exists, so pixel comparison is N/A.

## Reduced motion (round 26)

Workbench had no `prefers-reduced-motion` rule. Two hover and state transitions ran regardless: the card's 120 ms background and border fade, and the checklist marker's 150 ms fill fade. `web/gotham/workbench-portal.css` now sets `transition: none` for `.gx-wb-card` and `.gx-wb-dot` under `prefers-reduced-motion: reduce`, matching the rule the Video and Slides detail audits added. Default motion is unchanged. `server/test/gotham-workbench-reduced-motion.test.ts` asserts 0.12 s and 0.15 s without a preference and 0 s with reduce; it failed before the rule and passes after (1 test). Neither transition is part of any public frame, so pixel comparison is N/A.

## Test budget (round 26)

The composing Escape checks pushed the original tooltip test to 55–84 seconds, and the four-owner composition run by the states agent timed it and the single-case portal test out at the standard 60-second limit. The Escape checks moved to `server/test/gotham-workbench-tooltip-escape.test.ts`, and the portal test is split into one case per forced-colors palette plus one normal-colors case. No assertion was removed. At `--timeout 60000` through the limiter: the original tooltip test passes in 51 s, the Escape file in 25 s, and the three portal cases in 24, 26 and 9 s.

## Tooltip disabled during the hover delay (round 26)

The Gaia, Slides and Explorer audits found that a hover tooltip whose control is disabled before the 400 ms delay fires can still open later or leave a stuck tooltip. The Workbench states agent noted that `Tip` never passed `disabled` to `Tooltip`, only to the `Button`, so a wrapper-only fix would not cover the real case. A mounted probe confirmed the real case: select a card, hover "Archive selected card", close the details pane so the button disables, and a tooltip was still open 1.2 s later. `Tip` now takes an optional `disabled` prop, passed on the Archive control, and `WorkbenchTooltip` closes on disable, ignores an interaction that arrives while disabled through a ref so a stale timer cannot reopen it, and no longer owns Escape while disabled. `gotham-workbench-tooltip-disabled.test.ts` drives the real board and failed before the pass-through (1 tooltip remained, expected 0). `gotham-workbench-tooltip-delay.test.ts` is a generic wrapper fixture under a paused clock and fails without the wrapper change. A third assertion that a fresh hover after re-enabling reopens the tooltip was dropped from that fixture because it was flaky under the synthetic clock; the real-board test covers a fresh hover reopening it. A first attempt that remounted the tooltip by key was removed, since Gaia found that remount reopens a stationary hover. No public frame exists for tooltips, so pixel comparison is N/A.

## Pointer-transparent tooltips (round 26)

Following the Gaia, Slides and Video findings, a probe showed the Workbench tooltip computed `pointer-events: auto`, so a label could sit over a neighbouring toolbar control and take its click. Tooltips are labels, not interactive content, so `web/gotham/workbench-portal.css` sets `pointer-events: none` on `.gx-wb-portal .bp6-tooltip`. Popover menus are unaffected. `server/test/gotham-workbench-tooltip-pointer.test.ts` hovers List view, asserts the tooltip is inside the portal with `pointer-events: none` and does not hit-test at its own centre, then clicks the adjacent Board view button and checks it pressed. It failed without the rule (`auto`) and passes with it. The test now loads `workbench-portal.css` as the app does; the first run missed it because the fixture served only `gotham.css`. No public frame exists for tooltips, so pixel comparison is N/A.

## Final composition check (round 26)

After the frame agent's geometry changes (30 px priority heading, 24 px toolbar controls, scrollbar and count changes), a detached merge of this branch with the current frame, states and flows branches again completed without conflicts. On that composed tree all eight of this branch's component tests passed at `--timeout 60000` through the limiter: tooltip pointer transparency, Archive tooltip disabled during the hover delay, the paused-clock disabled-delay fixture, the forced-colors popover boundary in both palettes plus the normal-colors case, reduced motion, and glyph contrast. The scratch worktree was removed. The pictured residuals are unchanged: Checklist 6.6442%, Activity 12.2820% and the selected tab band 8.4950%, all above 2%.

## Round 27 component recheck

The direct [lossless Checklist](https://miro.medium.com/v2/1*fv40a6B0rKootdIZ0IrlTw.png) and [Activity](https://miro.medium.com/v2/1*TRpAbwXcBy3ibn0ZkOJ0Tw.png) stills from Safeguarding Freedom remain the sharpest dark open-pane references (2256×1260 and 2256×1293 respectively). Revisited the official [Autopilot Kanban guide](https://www.palantir.com/docs/foundry/autopilot/workbench-kanban) and a public video search for Target Workbench walkthroughs. The video search returned already-reviewed short Maven/Gotham clips and unrelated demonstrations, not a new pane or a civilian open-state reference. The guide's light configuration-driven cards cannot establish a different paint rule for this dark Workbench. The native Checklist and Activity stills show a different domain workflow; no labels or domain-specific actions were copied.

A fresh production-font `scripts/capture-gotham-workbench-detail.ts` capture at 1504×840 CSS, DPR 1.5, and fixed UTC fixture reproduced the Checklist pane 53,363/803,151 (6.6442%) and Activity pane 98,643/803,151 (12.2820%) at pixelmatch threshold 0.1 with no masks. Before the edge correction below, the unselected neutral card edge was 61/880 (6.9318%) at both thresholds 0.02 and 0.1. The pane differences are not interchangeable with a component matching score: tab inventory, requirements, events and labels differ. There is no native public Profile, Links, List, popover, menu, focused control or compact viewport frame, so before and after pixelmatch for those states is N/A, not 0%. Blueprint neighbour conventions apply there.

`c5500145dd` fixes a component detail independent of those reference pixels: long civilian Links relationship headings and object titles were ellipsized without a means to read them. Each clipped label now has its complete text in a native title on the existing span; widths, row geometry, navigation, accessibility names and pointer targets are unchanged. The mounted Workbench test at 320px checks both labels remain clipped inside the pane and each native title equals its full text. It failed before the change and passed after. Public Links pixel comparison is N/A before and after.

The unoccluded completed-marker regions in the Checklist still repeat the same narrow skewed parallelogram. A CSS-only trial adjusting the existing 8×6 marker's vertical offset from 8.5px to 8px and skew from −20° to −30° improved both **fixed** 23×23 registrations (native x1587/y665 and x1587/y842; local x1585/y746) at threshold 0.02 from 27/529 (5.1040%) to 22/529 (4.1588%). At threshold 0.1, both changed from 4/529 (0.7561%) to 0/529 (0%). The whole Checklist pane moved 53,363/803,151 (6.6442%) to 53,359/803,151 (6.6437%); the requirement-row crop x1557/y645, 699×385 moved 11,773/269,115 (4.3747%) to 11,769/269,115 (4.3732%). Activity and the unselected board capture are byte-identical, because the change is restricted to the completed requirement glyph. The new marker remains 4.1588% different under the stricter threshold, and the Checklist pane remains above 2%; neither is claimed as a full match. Increasing the marker height to 6.5px at 8px top offset and −30° skew regressed the fixed marker to 45/529 (8.5066%), and the wider-core trial to 57/529 (10.7750%); neither was retained.

`1bc8ae8f84` carries that small measured marker correction. The four owned comparator, capture, marker-contrast and detail files pass together through the limiter: 20 tests, 268 assertions. Biome 2.3.6 reports only the pre-existing shared stylesheet warnings and the pre-existing `workbench.tsx` hook/a11y diagnostics, not new changes. The Links patch and marker rule are separate commits.

The remaining neutral card-edge residual came from CSS antialiasing the 1px border and 3px inset shadow at DPR 1.5. The native Checklist and Activity crops instead repeat three flat `#1c2127` gutter pixels, a `#55595d` perimeter pixel, five `#5f6b7c` accent pixels and the `#2f343c` card interior. `d7b96616f6` paints those same normal-color lanes with one Workbench-only linear gradient and removes the outer shadow; the transparent remainder retains the existing card fill and hover changes only `background-color`, so the edge remains present. The content starts at the same physical x coordinate. Selected cards, forced-colors borders and LogX remain on their separate existing rules. Both fixed 16×55 registrations (Checklist source x467/y240 and Activity source x467/y260; local x18/y249) improve from 61/880 (6.9318%) to 6/880 (0.6818%) at thresholds 0.02 and 0.1. The wider 300×55 Checklist crop improves from 1822/16,500 (11.0424%) to 1763/16,500 (10.6848%), with unlike card content still included. The focused edge and card-detail tests cover default, hover, selected and LogX paint, and the final five-file detail/frame/focus/tab/marker batch passed 20 tests with 245 assertions; six server-backed frame cases were intentionally skipped by their fixture.

The full Checklist and Activity panes remain 6.6437% and 12.2820% because their labels, panel inventory, requirements and event content are different. Under the operator's evidence rule, the directly comparable flat fills, completed marker at threshold 0.1, tab edges recorded by the states owner, frame seams recorded by the frame owner, and neutral card edge are now below 2%. Open Profile, Links, List, menus, popovers and compact views have no public same-state frame and are closed evidence-limited against neighbouring Blueprint conventions. No domain labels or inert source-specific tabs were added.

Server-backed frame verification: the optional full-shell frame test passes 6 tests and 48 assertions at `d7b96616f6` plus the following test-only commit when the isolated server starts with `FOSSANTIR_DEMO_DATA=1`. Without that setting a fresh database has no cards and the board wait times out, so the earlier timeout was a fixture precondition, not a paint regression. Port 8949, the task database and scratch media were removed.

Independent review verified card hover, selected, LogX, forced-color and content inset behavior, then found one small integration issue: removing the neutral card's left border moved the insertion indicator 1px left. `2dfca375ef` restores its previous neutral-card offset only in normal colors; selected, LogX and forced colors remain unchanged. The mounted regression was red before (-2px versus original -1px) and green after in both color modes. The insertion, forced-color and detail batch passes 18 tests / 244 assertions. No public drag-indicator frame exists, so product pixel comparison remains N/A. The full owned detail regression inventory before this fix passed 32 tests / 364 assertions across 14 files; this follow-up changes only an active drag indicator, not any resting native comparison crop.

Final four-owner detached composition after the indicator follow-up merged frame, states and flows sequentially without conflicts. Detail, insertion, linked-frame, profile composition, linked pagination and checklist composition passed together: 25 tests / 321 assertions. The disposable worktree was removed. Its first invocation lacked the untracked `node_modules` and bundle symlinks and failed before any tests ran; after linking the existing local dependencies and fonts, the full run passed.

`91747552c4` adds native hover titles to the truncated board-card case title and object-type label, mirroring the Links labels from `c5500145dd`. It changes no layout, handlers, text content or accessible names. The mounted compact-detail regression failed before the title attributes and now verifies both labels are actually clipped and expose their full civilian text. Public before/after pixels are unchanged and N/A because there is no native hover-title frame.

## Round 28 source and component audit

Re-fetched the two direct article PNGs and the public Autopilot Kanban guide. The Activity PNG remains 2256×1293, SHA-256 `a0374a58b51cfd1142ecb047a5c0c87aeb732a8d9606177a2ccdee9bd87d704b`; Checklist remains 2256×1260, SHA-256 `bd6214641383c0d13c8a0bb874db706dc9ec3a7d92e960cebac78b39a53796a1`. The guide still uses `autopilot_overview_ia.png`, not a new dark detail-pane reference. The exact public web search for Target Workbench, checklist and screenshot returned unrelated products. A bounded `uvx yt-dlp` search did not return results before its 60-second limit; no video was downloaded. No public instance was accessed.

A native scan of the first Activity card identifies another part of the unresolved progress geometry: at y283 the completed segment has a bright edge `#aadfc3` and the incomplete edge is `#8c9198`; interiors repeat `#72ca9b` and `#404854`. Their corresponding horizontal runs start 15 physical pixels apart. The current CSS uses 11px width plus 3px gap, hence 21 physical pixels at DPR 1.5, and no bright completed edge. This is source evidence, not a justified replacement rule by itself: the earlier single-marker crop omitted cadence and the completed marker. A correct trial must compare both markers together and preserve the real card registration, selected state and forced-color behavior.

Two fresh production-font captures failed at `page.goto` before producing screenshots, each with the unchanged 30-second navigation timeout under host load around 300. The isolated port-8949 server also failed during PostgreSQL startup with `ERR_POSTGRES_CONNECTION_TIMEOUT`, before listening. These failures do not establish a UI regression. No runtime style change was retained without the paired mounted capture. The assigned database was dropped after the failed server exited.

The comparator regression passed through the shared limiter: **1 test, 33 assertions**, including exact under-2% arithmetic and non-overwriting comparison artifacts. This checks the measurement tool, not product parity.

A small isolated Chromium diagnostic did finish afterward. Against the 42×12 native pair at x533/y282, the existing 11px/3px/−20° pair's best local offset differed by 118/504 pixels (23.4127%) at threshold 0.1. A 10px/0px/−30° pair with a bright completed inset edge reached 65/504 (12.8968%). These separately optimized offsets are exploratory, not a fixed-registration before/after improvement; both remain above 2%, and neither tests the mounted card. The candidate was discarded. The source scan and this diagnostic narrow the remaining issue to the pair rather than justify another isolated single-marker patch. Biome 2.3.6 was invoked on the footage note but ignores Markdown; `git diff --check` passes.

| Surface | Latest measured baseline | Round 28 after |
| --- | --- | --- |
| Checklist full pane | 6.6437%, historical round 27 | 6.6438% (53,360/803,151), extended diagnostic capture; unchanged code |
| Activity full pane | 12.2820%, historical round 27 | 12.2820% (98,643/803,151), extended diagnostic capture; unchanged code |
| Neutral card edge | 0.6818%, historical round 27 | 0.6818% (6/880), extended diagnostic capture; unchanged code |
| Completed Checklist marker | 0% at threshold 0.1; 4.1588% at 0.02, historical round 27 | Not captured; unchanged code |
| Incomplete card progress marker | 12.5%, historical isolated crop | Unresolved; paired mounted capture required |
| Profile, Links, List, picker, menu, dialog, tooltip, hover, focus, compact and forced-color states | No public same-state component frame | N/A; no new visual claim |

An extended diagnostic-only copy of the capture script eventually completed after increasing browser operation timeouts to 180 seconds, without changing the fixture, application or committed capture helper. An intermediate attempt reached the board screenshot but timed out clicking the card. The successful retry produced all three views with the original manifest. A separate full detail-file run through the limiter did not finish: its first mounted case reached Profile before the runner's 240-second test limit closed the page, and the next reached the linked-filter menu before the 900-second outer limit. Both reported closed targets; no passing full-suite result is claimed, and assertions were not weakened. Fixed Checklist x1557/y111 and Activity source x1557/y130 versus local x1557/y111, both 699×1149 at threshold 0.1, yield the fresh values above. The Checklist has one more mismatching pixel than round 27; Activity is identical in mismatch count. The native neutral-card edge at source x467/y240 versus local x18/y249, 16×55 at threshold 0.02, reproduces 6/880. These are unchanged-code replay measurements, not an improvement claim.

The states research also found two public light Autopilot open-state images: [card context menu](https://www.palantir.com/docs/resources/foundry/autopilot/autopilot_filter_linked_objects_ia.png) and [column Display settings](https://www.palantir.com/docs/resources/foundry/autopilot/autopilot_state_configuration_sidepanel_ia.png). They establish the related product's configuration/action inventory, not dark Target Workbench component colors or pixel targets. The [getting-started guide](https://www.palantir.com/docs/foundry/autopilot/getting-started/) explicitly says card properties and object views are configured in Ontology Manager. No source-specific inert property controls were added to our civilian workflow.

Strict pictured-component parity is not certified. In particular, the progress marker is not excused by unlike civilian labels: it is a directly comparable glyph whose geometry remains unresolved.

### Independent paired-progress geometry review

A read-only second review used Chromium 136.0.7103.25, pixelmatch 8.0.0 and DPR 1.5. The Activity pairs at x533/y282 and x533/y386 (both 42×12) are pixel-identical, so the second is a repeated pattern, not an independent holdout. Ink spans ten physical rows; each top run is 13 pixels, and the sides move left about one pixel every two rows. This suggests a shear near −0.5, but fractional placement and stroke rasterization prevent uniquely inferring CSS dimensions.

An isolated two-child flex row at CSS (12,8), on `#2f343c`, used border-box sizing, 1px corners and centered transforms. The common crop origin (14,11) below is fixed within that diagnostic, **not registered to the real card**. Each variant has green `#72ca9b` and dark `#404854` interiors; candidates add 1px inset edges `#aadfc3` and `#8c9198`. Current CSS omits the green edge. Counts below are at thresholds 0.1 / 0.02, per 504 pixels, with default antialias detection and no masks.

| CSS width / gap / height / skew | Common fixed crop | Independently optimized crop |
| --- | --- | --- |
| Current 11 / 3 / 6 / −20° | 125 / 175 | 107 / 188 at (11,12) |
| 10 / 0 / 6 / −30° | 75 / 119 | 63 / 107 at (12,11) |
| 9 / 1 / 6 / −30° | 107 / 144 | 39 / 89 at (12,11) |
| Exploratory 8 / 2 / 7 / −25° | 182 / 211 | 18 / 51 at (11,12) |

A narrower mounted regression retry completed with **2 passes, 3 timeouts, 11 assertions** across marker contrast, Links focus, insertion offset and Profile width. Both ordinary/higher/forced-color marker tests passed. The other three exceeded their unchanged 60-second limits without an assertion mismatch. This is not a passing complete component sweep.

The sweep covered widths8–10 by0.5, gaps10−width, heights5/5.5/6/6.5/7/8, skews−20° through−40° by5°, radii0/1 and inset versus border paint. Crop search covered integer x10–26/y6–16, ranking threshold0.1 and breaking ties at0.02. Even its best fitted crop is 3.5714%; at the fixed origin that candidate is worse than the original. No candidate was retained. A future correction must register the pair to the mounted card's landmarks, then test phase and shear without fitting the crop to each candidate. This audit does not support claiming source CSS has 8px segments or shrinking all progress indicators.

### Mounted card registration follow-up

A second independent diagnostic finally compared actual mounted BoardCards, using only the neutral card's perimeter/top as landmarks: native (470,239) maps to local (21,219), giving the fixed native pair (533,282) → local (84,262), 42×12. No pip-fitting translation was applied to registration. At thresholds0.1/0.02 the current neutral card differs **183/271 of504** (36.3095%/53.7698%). The crop includes three local icon-tile columns where the source has plain card fill and excludes part of the current pip pair. A wider64×12 baseline differs202/315 of768, but candidate captures did not cover that width; no wider candidate score is claimed.

A cadence/edge trial at the unchanged row position (width8.5, gap1.5, height6.5, shear−26.565°, bright completed inset edge) gives **176/272 of504**. It slightly improves threshold0.1 but regresses0.02. The lowest shifted trial (width8, gap2, height7, same shear/edge, −9px X and −5.25px Y) gives27/105, but shifts the pip row independently of its title, approaching the icon tile rather than retaining the body alignment. Its theoretical left tip is x88.875 physical while the tile ends at x87, so it does not literally overlap. It was rejected. The 8.5px trial is also highly phase-sensitive: changing only Y from−5.25px to−5px changes51/126 to120/205. These are exploratory component overrides, not supported geometry fixes.

Selected blue-gradient captures compared against the same **neutral** reference yield339/432 baseline,324/423 unshifted and225/307 shifted. These are context diagnostics, not selected-state parity scores, and do not justify repainting selection. LogX shares card-shell styles but has no `.gx-wb-pips`; Workbench List view does reuse the component. Board-only trials therefore do not establish a safe shared-rule change. The diagnostic ran through the limiter with temporary180-second browser operation limits; all helper/source/capture files were removed. No runtime or test change was retained.

### Whole-card icon and body cross-check

The Activity card at (470,239),417×91 repeats in Checklist at (470,220), exactly19px higher. In Activity, native diamond ink spans inclusive x487–526/y255–294, title ink starts (538,260), and the pip pair spans x538–568/y282–291. Checklist repeats those coordinates with y−19. A separate type-footer rule appears at Activity y310/Checklist y291. The diamond is40×40 physical pixels with no square tile. Its unrotated square could be smaller, but this is not a direct visual baseline for our civilian square icon badge.

In the prior mounted layout, shrinking the local30px badge to20px or reducing its12px horizontal gap to2px would both move title/pip origin from+84 to+69 physical pixels relative to the perimeter, close to the native+68 ink start. The source does not distinguish these hypotheses. Two limiter attempts expired before Chromium launched; no new full-card/title-band/pip/selected/List before-after scores exist for either trial. No geometry override was retained. Whole-card comparison, not an arbitrary pip offset, remains the appropriate prerequisite for a future correction. Source media and temporary scripts were removed. A final unchanged committed capture regression failed at its30-second navigation timeout (0pass,1fail); only the earlier extended diagnostic produced the fresh pane scores, not this test.

### Completed minimal BoardCard geometry replay

A subsequent minimal mount of the exported `BoardCard` completed through the limiter, with production Blueprint/Workbench styles, bundled fonts and the unchanged Permit review fixture. In one Chromium136.0.7103.25 session at DPR1.5, pixelmatch8.0.0 compared baseline and two one-variable candidates at the fixed card perimeter registration. No source labels, masking or candidate-specific translations were used.

| Neutral crop | Pixels | Baseline mismatches at0.1 /0.02 | Badge30→20px | Gap12→2px |
| --- | --- | --- | --- | --- |
| Full source card | 37,947 | 2,811 /4,247 | 2,843 /3,339 | 2,855 /4,312 |
| Title band | 11,259 | 1,225 /1,768 | 1,281 /1,520 | 1,282 /1,843 |
| Progress pair | 504 | 182 /270 | 185 /267 | 185 /303 |

Full-card threshold0.1 percentages are7.4077%→7.4920% for the badge and7.5237% for the gap. Neither candidate improves the whole card and pair at both thresholds. The full registration is native(470,239)→local(21,219),417×91; pair(533,282)→(84,262),42×12. Local card dimensions remain278×66CSS,417×99physical, so the full reference crop excludes eight lower local rows, identical across candidates. Labels and icon artwork remain unlike. The SVG stays14×14CSS even when its badge shrinks; both candidates move body origin from+84 to+69physical without changing its vertical position.

Selected-versus-neutral-source diagnostics are not parity scores: full-card baseline30,810/34,184 changes to31,668/34,255 for the badge and30,818/34,227 for the gap; pair336/431 changes to330/420 and294/420. Production-markup neutral/selected List control crops remain byte-identical across all151,380pixels, but this is not a full Workbench List mount. Both geometry candidates were rejected. The successful minimal replay closes the earlier missing comparison without making an unsupported runtime change; source media and temporary helpers were removed.

## Round 27 final isolated progress trial

A final native incomplete-progress pip sweep revisited the direct Activity still at fixed source x554/y283, 20×10, threshold 0.1. In the original same-scale isolated fixture registration (local x50/y30), the current edge and fill differ by 25/200 pixels (12.5%). Trying widths 8–11px and skews −20°, −25° and −30° produced a lowest isolated 15/200 (7.5%) for 10px/−30°, still above 2%. That one-pip diagnostic does not test the completed pip, spacing or real card registration, so no geometry change was retained. The incomplete pip remains a directly pictured unresolved component, not evidence-limited by absent imagery; a source-aligned pairwise geometry and anti-aliasing correction is needed before claiming complete pictured component parity.
