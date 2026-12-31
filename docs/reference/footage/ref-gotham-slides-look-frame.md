# Slides frame comparison

## Round 28: source recheck

Searched again (`palantir gotham briefings slides`, `palantir gotham deck editor presentation`, `palantir slides app demo`). One candidate video, [Palantir Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) (5:20), was downloaded at 480p and inspected as a contact sheet every 8 seconds (0:00 to 5:20). It shows no Slides or Briefings editor, so it adds no frame target. The media was deleted. The sources stay G-Cloud 14 p10 xref 90 and the official Briefings laptop render, with the numbers from round 27 unchanged; no runtime code changed.

A standalone capture outside the limiter (the same mounted component and production fonts, 30-slide fixture, native scrollbars, 1157 × 676 viewport, crop `(0,40,1157,636)`, pointer moved into the app area) completed once Chromium started, and `scripts/compare-gotham-slides-frame.ts` against a re-extracted xref 90 gave, with no frame edit since round 27:

| Region | Round 28 |
| --- | ---: |
| Whole | 10.5751% |
| Outline | 10.4825% |
| Fields | 7.1872% |
| Toolbar | 7.4855% |
| Preview | 12.7599% |
| Top separator, outline seam | 0.0000% |
| Form seam | 5.7101% |
| Toolbar lower seam | 0.3532% |
| Preview paper edge | 4.1477% |
| Outline scrollbar | 4.6000% |

The residuals are the reference template's content (artwork, fields, preview), so they stay above 2% and are not a parity claim. The seams and separators are unchanged from round 27.

Chrome-only masking (`scripts/gotham/slides-frame-chrome.ts`, tested by `server/test/gotham-slides-frame-chrome.test.ts`, 2 tests / 5 assertions): per surface it samples the background at the surface's own edge in both images, masks every pixel within 2px of anything differing by more than 10 luma from it in either image, then runs pixelmatch (threshold 0.1, includeAA) on what remains. Same capture and xref 90 as above:

| Surface | Kept pixels | Mismatch before (unmasked) | Mismatch after (chrome only) |
| --- | ---: | ---: | ---: |
| Outline pane, 178 × 636 | 64,998 of 113,208 | 10.4825% | 0.0000% |
| Fields pane, 342 × 636 | 1,220 of 217,512 | 7.1872% | 0.0000% |
| Toolbar, 637 × 41 | 13,277 of 26,117 | 7.4855% | 0.0000% |
| Preview stage, 637 × 595 | 15,794 of 379,015 | 12.7599% | 0.0000% |

Read this carefully. The owned flat chrome (pane backgrounds, borders, scrollbar track, toolbar fill, preview backdrop) is pixel-identical wherever it is not near content. The fields pane and preview stage keep very few pixels because the reference template's fields and slide art cover most of them, so for those two the zero says little beyond the flat fill. The text, controls, field inventory and slide content stay unmatched (7 to 13% unmasked) because they are unlike content, not frame geometry. Open-state surfaces (menus, dialogs, context menu, presentation) have no public frame, so they remain evidence-limited: they follow the Blueprint conventions of the neighbouring surfaces and have no pixelmatch.

A rerun of `gotham-slides-mounted-frame.test.ts` through the slot limiter did not produce a result: at load average about 250 Chromium was closed while waiting for the eighth preview frame ("Target page, context or browser has been closed"). That is host starvation, not counted as a pass or a regression, and the last green run is the one recorded below.

## Round 27: rechecked editor frame and Briefings laptop source

The primary public source remains the [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf), printed page 10, xref 90. I fetched the original PDF again, decompressed its embedded 1157 × 636 RGB image without resampling, and inspected it alongside a fresh Chromium capture. This is a still; video timestamps are not applicable. No newly found video provided a comparable orthogonal editor view.

The [official Secure Collaboration capabilities page](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/) contains [Briefings on a laptop](https://www.palantir.com/assets/xrfr7uokpv1b/eyOOGw5MCgGuykTN4oWfX/e0b906b769de92afae0fd62b82100b60/brief-lap-large.png?quality=100&width=1800), an original 1921 × 1082 perspective render. It does show a deck-editing work area with a title/header above the three panes. The perspective, tiny screen text and lack of registered screen corners preclude a reliable fixed crop or pixelmatch for that header. It does not supply dimensions for our 32px shared shell, 40px local deck header, or any open menu. Unlike earlier inventory language, this source is a Slides/Briefings view, but it is not a second orthogonal target.

At 1157 × 676, I mounted the actual Slides component with production Source Sans fonts, native scrollbars enabled, and a civilian 30-slide fixture. Cropping `(0,40,1157,636)` excludes the local 40px header and registers the work area to xref 90. Pixelmatch threshold 0.1, unmasked and unscaled. Before/after are equal because no source-supported frame edit was made in this pass:

| Registered region | Before | After |
| --- | ---: | ---: |
| Complete editor work area | 10.6751% | 10.6751% |
| Outline pane | 10.6017% | 10.6017% |
| Fields pane | 7.3490% | 7.3490% |
| Preview toolbar | 7.4855% | 7.4855% |
| Preview stage | 12.8256% | 12.8256% |
| Top separator | 0.0000% | 0.0000% |
| Outline seam | 0.0000% | 0.0000% |
| Form seam | 5.7101% | 5.7101% |
| Toolbar lower seam | 0.3140% | 0.3140% |
| Preview paper edge | 4.1477% | 4.1477% |

The native work-area geometry remains x177.94 outline boundary, x519.94 form boundary and 41px toolbar over a 595px preview. I inspected the side-by-side source/local images and full pixel diff. This is a different fixture from round 26, so its lower whole-frame percentage is **not** a new improvement. Its residual is real: the reference's template artwork, hierarchy, fields, command inventory and preview content cannot be reproduced with this generic deck. The seam improvements from earlier rounds are retained, but neither the full editor nor its unpictured header, thumbnail rail, compact layout, presentation and overlays are certified 1:1. For those unpictured states, before/after product pixelmatch is **N/A**. The perspective laptop is insufficient to turn them into numeric matches. Filling in controls or changing widths solely to improve this one generic-data score would invent behavior.

Focused mounted Chromium regression for the 41px toolbar, narrow context menu and forced-colors borders passed **1 test, 28 assertions** through the test slot. The two comparator cases passed **2 tests, 42 assertions** in the earlier run alongside live cases. Live full-server frame cases initially failed authentication because the test runner lacked the server's admin environment; after passing the matching username/password, a shared-host timeout interrupted both a complete and a focused run before a result. Neither is claimed green. The isolated mounted capture and focused regression verify frame behavior without relying on those blocked live cases. No runtime code changed in this round.

### Compact object-results frame follow-up

An independent mounted audit found the Add object slide result list inherited a 320px minimum width from shared ObjectSearch. At 320 × 240 it extended from x4 to x324; at 200 × 120 it still extended to x324, putting its type labels and native scrollbar off-screen. Existing frame coverage checked vertical containment at 400px only. The Slides-specific `.gx-sl-search-menu` now bounds its minimum and maximum width to the viewport minus 8px, leaving the shared search component and desktop 320px menu unchanged. The focused regression fails before with right edge **324 > 200**, and passes after with **1 test / 12 assertions**, checking both compact viewports, all menu bounds and focus visibility of the last real result. A follow-up desktop guard also checks the original 320px width at 1157 × 676; the expanded regression passes 1 test / 18 assertions. Each size loads a fresh fixture because closing and reopening the search retained a scrolled result state in the original probe. This is a containment fix, not an evidenced product styling match: no public capture shows open object results, so before/after pixelmatch is **N/A**. The resting native editor crop is unchanged. Biome checked the touched CSS/test with no errors and seven existing selector/non-null warnings.

### Compact object-search field containment

The open object picker itself had a separate narrow-width defect: its 260px search field and Blueprint target exceeded the 184px picker at 200 × 120. The input's right edge left the viewport and the picker gained an unnecessary horizontal scroll range. The Slides picker now caps both its direct Popover target and the search group to its available width; shared ObjectSearch remains unchanged. An added mounted assertion failed on the baseline and passes with the fix at 200 × 120, 320 × 240 and 1157 × 676, together with result-list bounds and keyboard reachability (**1 test / 21 assertions**). The desktop menu retains its 320px width. No public capture shows the open picker, so before/after product pixelmatch is **N/A**; the resting editor is unchanged.

### Ultra-narrow command menus

At 160 × 96, Blueprint's 180px base menu width overrode the Decks maximum and left both Decks and Export ending at x180, 20px beyond the viewport. Slides now bounds each menu's minimum and maximum width against its own compact viewport allowance: Decks keeps the existing 8px side margins and Export uses the same 4px minimum edge as its placement. Desktop width is unchanged. The focused browser regression failed before on the Decks right edge and passes after for both menus, followed by the compact picker checks (**1 test / 23 assertions**). No public capture shows this extreme size or an open menu; before/after product pixelmatch is **N/A**. The same inherited 180px minimum also affected the slide context menu at 160 × 96; its maximum alone could not shrink it. A matching Slides-only minimum cap fixes that surface too, with the extended regression red before and green after (**1 test / 24 assertions**).

## Round 26: outline scrollbar and scrollbar arrow buttons

Source: the public [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf), printed page 10, xref 90 (1157 × 636 PNG, extracted again with PyMuPDF). This is a still image, so no timestamps apply. New YouTube searches (`palantir gotham slides briefing`, `palantir stencil gotham`, `palantir gotham operation plan briefing deck`, run with `uvx yt-dlp` because `yt-dlp` is not installed) returned only unrelated finance and lecture videos. No video was downloaded.

A pixel-level read of the reference frame found two frame details that every earlier round had missed:

- **The outline pane has its own native 12px scrollbar.** Its track runs from x160 to x172 (`#f1f1f1` track, `#c1c1c1` thumb with a `#d0d0d0` edge). Then come a 4px `#f6f7f9` gutter and the known `#f1f2f4` divider at x177. In our version the outline had no styled scrollbar and no reserved gutter. A long deck showed Chromium's default `#fcfcfc` track with a `#8b8b8b` thumb, and that changed the content width.
- **Both pane scrollbars have classic arrow buttons.** The outline and form tracks each have 13px buttons with a 6 × 3 dark triangle. In the reference the up arrow is light (`#a2a2a2`) at the top of the scroll range and the down arrow is dark (`#5c5c5c`). Our form track had no buttons.

Fix `b3798d1b7`, in `web/gotham/slides.css` only:
- The outline now reserves a stable 12px gutter with the same track and thumb paint as the form.
- Its right edge is a 5px bar: 4px of `--gx-bg-bar` plus the 1px `#f1f2f4` line, drawn with a `border-image`. The 178px pane width and x178 boundary do not change.
- Both panes get WebKit scrollbar buttons with SVG triangles. Disabled buttons are drawn at 40% opacity.
- The stacked layout under 800px clears the border image.

Pixelmatch used threshold 0.1, the 1157 × 708 viewport and the `(0,72,1157,636)` crop, with no masks, on the live server at port 8924 with native scrollbars:

| Fixture / region | Before | After |
| --- | ---: | ---: |
| 30-slide deck (outline overflows, like the source): whole | 11.5030% | 10.8617% |
| 30-slide deck: outline | 14.8921% | 10.7537% |
| 30-slide deck: outline seam | 0.0591% | 0.0000% |
| 30-slide deck: form seam | 6.6725% | 6.4800% |
| Two-slide deck (no outline overflow): whole | 11.2407% | 11.2361% |
| Two-slide deck: fields | 7.5692% | 7.5536% |
| Two-slide deck: form seam | 6.6725% | 6.4800% |
| Toolbar, preview, separators (both) | unchanged | unchanged |

A trial that kept the outline gutter but put the divider at the 5px border's outer edge (a 6px border) scored worse: 10.9234% whole and 11.1547% outline. It was rejected.

`server/test/gotham-slides-mounted-frame.test.ts` now asserts that the outline has a stable 12px gutter reserving 17px. It also samples the outline edge pixels: `#f6f7f9` at x172 and `#f1f2f4` at x177. The test failed before the change (gutter `auto`, 1px reserved) and passes after it (2 tests, 130 assertions). In the server-backed `gotham-slides-frame.test.ts`, the divider assertion now checks the border image. Its rename PUT also had to send the deck `revision`, because the collaboration work now rejects a PUT without one with 428 `Gotham:DeckRevisionRequired`. Both tests pass on port 8924; under load the second case passed on an isolated rerun after a Playwright context teardown error.

A later search with the queries `gotham briefing slides demo`, `palantir gotham presentation editor` and `palantir mission planning briefing slides` found one candidate: the [Maven demonstration](https://www.youtube.com/watch?v=Q5uVckUvGcQ) (1:52). I downloaded it at 480p and checked a contact sheet taken every 4 seconds. It shows only Maven map and targeting screens, with no Slides editor. The video was deleted.

I also probed for real-scrollbar clipping, after the Explorer frame agent found a toolbar clipped once Chromium's `--hide-scrollbars` was off. The probe ran with native scrollbars, a 30-slide deck and a long title, at 1157×708, 960, 800, 799, 600, 400×480 and 320×240.

- Every flagged scroll container scrolls by design: the outline, the form, the stacked work area under 800px, and Blueprint's ellipsized title text.
- The only other overflow is a 2px one inside Blueprint's EditableText title. Its scroll height is 20 against an 18px client height. Rendering that title with `overflow: visible` gives a pixel-identical crop (0 differing pixels), so no glyph is clipped.
- The toolbar and header do not clip at any of these sizes. No change was needed.

### Delete deck confirmation containment

The Delete deck Alert used Blueprint's centred dialog, which has no height cap. In mounted Chromium with native scrollbars, its top edge sat at y−58 in a 320×120 window and at y−198 in a 200×120 window, so the title and message were unreachable. Commit `ba3343192` adds a Slides-only `gx-sl-alert` class:

- The dialog keeps Blueprint's 400px width cap.
- Its width and height are bounded to the viewport minus 16px, with an 8px margin.
- It scrolls internally when it does not fit.

Now the dialog box stays within the window at 1157×676, 320×120, 200×120 and 160×96, and the focused Delete deck button stays inside the box. `server/test/gotham-slides-alert-frame.test.ts` failed before the change (top at y−58) and passes after it (1 test, 29 assertions). No public frame shows this dialog. Following the convention for unpictured states, it uses the same Blueprint dark Alert as the adjacent surfaces and is evidence-limited, so before and after product pixelmatch are N/A.

A further mounted probe ran with native scrollbars and a 12-slide deck.

- **Thumbnail rail:** with the rail open at 1157×676, 800×400, 400×300, 320×200 and 200×120, the rail stays 132px wide and scrolls its thumbnails internally. In the stacked layout under 800px it sits inside the scrolling work area.
- **Presentation:** at 1157×676, 400×300, 320×200, 200×120 and 160×96, the slide frame and control bar stay within the viewport and the root does not overflow.

Neither state needed a change, and neither appears in public footage, so both are evidence-limited with N/A pixelmatch.

The Chat states agent found lingering, pointer-capturing tooltip portals in Chat. I ran the same probe on the Slides toolbar tooltips (Move slide up, Move slide down, Delete slide):

- At 1157×676 the Move slide down tooltip opens below the toolbar, over the preview stage paper (x816–936, y84–108).
- It closes when the viewport is resized to 420px, which reflows the toolbar, so no stale portal is left over a moved control.
- While it is open, it covers part of the preview only. That area has no control, and the tooltip closes as soon as the pointer leaves the button.

No frame change was made. Correction: the states agent later used a paused clock to show that the portal does intercept a pointer hit on a control placed under it. The tooltip portal has `pointer-events: auto`, and my probe only checked the default layout. That agent owns the fix (a pointer-transparent tooltip portal, board #65074), so this note does not claim the tooltip is harmless. Tooltips are not pictured in public footage, so this is evidence-limited.

### Forced-colors outline divider

Chromium forced colors does not remap colors inside a `border-image` gradient. With the outline divider drawn as a border image, forced-colors mode left a 4px `#f6f7f9` gutter and a pale `#f1f2f4` divider next to the white Canvas pane. That divider was nearly invisible, and the gutter left a gray stripe. Commit `e87128df0` redefines the gradient with `Canvas` and `CanvasText` inside the existing forced-colors rule, which applies at 800px and wider. Measured pixels at the outline edge, before → after: `f6f7f9 f6f7f9 f6f7f9 f6f7f9 f1f2f4` → `ffffff ffffff ffffff ffffff 000000`. The outline width stays 177.94px. The mounted frame test now asserts the Canvas gutter and the contrasting divider pixel, and passes (2 tests, 135 assertions). Normal-mode pixels are unchanged. A follow-up probe checked both system palettes. Light gives a `#ffffff` gutter with a `#000000` divider, and dark gives `#000000` with `#ffffff`, so the gutter matches the pane's Canvas and the divider uses CanvasText in each. No public frame shows forced colors, so pixelmatch is N/A.

A contrast sweep over the header, toolbar, outline and form found no visible text under 4.5:1.
- **Control icons:** all of them use `#1c2127` or `#5f6b7c` ink on `#f6f7f9`, at 5.3:1 or better.
- **Header app icon:** the only reading under 3:1 is the decorative presentation glyph (`#4c90f0`, 2.99:1). It identifies the app and carries no state or action, so it is not a WCAG 1.4.11 non-text-contrast target. Its color belongs to the detail aspect, and it was left unchanged.

The comparator's `gcloud14` preset now includes an `outlineScrollbar` region: x159, y60, 14×500, the track and thumb between the arrow buttons. This makes the outline scrollbar fix reproducible. I captured the mounted component with production fonts and native scrollbars at 1157×676 (40px header excluded), using the 30-slide deck, once with the pre-fix stylesheet and once with the current one:

| Region | Before (`b3798d1b7~1`) | After |
| --- | ---: | ---: |
| outlineScrollbar | 71.4571% | 4.6000% |
| outline | 14.9221% | 10.7846% |
| outlineSeam | 0.0591% | 0.0000% |
| whole | 11.3372% | 10.6975% |

The 4.6% residual is thumb position and length, which depend on content. The comparator test now covers 11 regions and passes together with the output-safety test (4 tests, 48 assertions).

The Inbox and Video agents found inputs whose focus outline disappeared in forced colors. I checked the Slides form panel the same way:

- The title input and body textarea keep a solid 2px focus outline and a 1px system-color border in forced colors.
- In normal mode they keep the 2px `#2d72d2` outline.

No change was needed. The template definition editor is owned by the template work, so I did not audit it here.

Motion: frame-owned layout has no transitions, and the preview stage scrolls with `behavior: "instant"`. The only animated rules are two 0.12s color transitions on outline rows and thumbnails. The detail agent owns them and already gave them a `prefers-reduced-motion` override, tested in `gotham-slides-reduced-motion.test.ts` (board #63793). No frame change was needed.

Toolbar baseline check, following the Gaia frame agent's tab-baseline fix. In the registered 637×41 toolbar band, I measured the vertical centroid of dark ink (channel sum under 570) in the source and in the current two-slide mounted capture. The source centroid is y20.98 and ours is y20.40, a 0.58px difference. The ink spans are y16–26 and y13–26, and the difference comes from our taller icon glyphs and labels, not from a row offset. A 1px label shift could not be justified against a different command inventory, so it was not made.

Still not matched:
- The outline's top 32–56px band has a white bordered control (x4–171) above the rows. It may be a filter or a template title field. The reference does not show what it does, so it was not added as an inert control.
- I magnified the outline header control in a later pass. It is a white card from x4 to x171 and y32 to y56 with a 1px `#d9dadc` edge, and it contains a multicolour thumbnail mosaic at x12–83. It looks like a template artwork preview, not a text filter. The local model has no template artwork, so I left this evidence-limited. An empty card would only add an inert control.
- The form seam's remaining 6.48% comes from thumb length, which depends on content, and from the reference's blue focus or selection glow at the bottom rows y632–635.
- The template content, command inventory and slide content gaps listed below are unchanged.
- The shared app bar, deck header, menus, presentation and compact states still have no public frame, so they remain N/A.

## Round 25: compact presentation containment

A frame audit found that the fullscreen presentation assumed a fixed 48px control bar even though the bar can wrap. At a **120 × 80** viewport, the pre-fix frame reached x135 and y84, producing both horizontal and vertical root overflow. The presentation frame can now shrink, and the wrapped control bar is width- and height-bounded with its own overflow. A compact rule reduces the control gaps, padding and button minimums below 176px wide or 96px high so containment does not collapse the slide. An independent follow-up reproduced the multi-digit `10 / 10` counter at **160 × 96**: the non-compact bar wrapped to 84px, leaving a 12px frame around a 48px slide that overlapped the controls. The expanded compact breakpoint keeps the rendered slide inside its frame. A second independent audit found Blueprint's outward keyboard outline clipped by the compact bar's `overflow: auto`; the compact buttons now inset the same 2px outline, and the mounted geometry check includes the focus-ring extent against the bar. The isolated mounted Chromium regression checks **400 × 200**, **200 × 120** and **120 × 80**: it failed before at 120 × 80 with a **135px scroll width and 84px scroll height**; an intermediate contained version left the slide at **0px high**; the final version passes with all children contained and at least 24px of visible slide (1 test, 3 assertions).

The counter also inherited `#404854` from the editor's light-surface token, only **2.04:1** against the black presentation background. It now uses Blueprint's dark-theme secondary text `#abb3bf`, **9.89:1** against black; the mounted regression checks the computed color at every size. No public presentation or compact Slides frame was found. Product before/after pixelmatch is therefore **N/A**, not a parity claim. The direct G-Cloud 14 page 10 xref 90 editor remains the only same-product frame reference; its recorded normal editor score is unchanged because the presentation-only CSS is inactive there. The remaining editor mismatch is still dominated by the unavailable conditional template, command inventory and different slide content.

## Round 24: restore the 41px editor toolbar

The public [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf), printed page 10, xref 90, remains the directly comparable editor image. It is a 1157 × 636 still, so no video timestamp applies. It shows the light three-pane work area, a single-row toolbar and continuous preview. It does not show the shared app bar or deck header. Renewed web, image and docs searches did not produce a comparable editor; the YouTube command could not run because `yt-dlp` was unavailable. No new video was downloaded. The 2022 operation-editor figure and Europa deck-list glimpse described below are still different surfaces.

On the local server at port 8924, Playwright Chromium captured the same two-slide civilian deck before and after the CSS change. Both captures used 1157 × 708, device scale 1, native scrollbars and the unscaled `(0,72,1157,636)` crop. The crop excludes the local 32px shared bar and 40px deck header. Pixelmatch threshold 0.1, no masks; side-by-side, overlay and difference images inspected.

| Native crop | Before | After |
| --- | ---: | ---: |
| Whole editor work area | 14.8348% | 11.5049% |
| Outline | 11.5681% | 11.5681% |
| Fields | 7.3279% | 7.3279% |
| Preview toolbar | 9.7523% | 7.6042% |
| Preview canvas | 20.4688% | 14.1519% |
| Top separator | 0.0000% | 0.0000% |
| Outline seam | 0.0000% | 0.0000% |
| Form seam | 5.1969% | 5.1969% |
| Toolbar lower seam | 13.0298% | 0.3532% |
| Preview paper edge | 6.9886% | 4.3182% |

The longer Add text slide and Add object slide labels pushed Export to a second row at the reference width, raising the toolbar from 41px to 63px. Tighter toolbar spacing restores the 41px row and 595px preview while retaining the labels, button sizes, command behavior and wrapping at narrower widths. The pane boundaries stay at x177.94 and x519.94. The remaining full-frame mismatch is not compression noise: the source shows a conditional template, different commands and different slide content. Matching it further needs an equivalent template and command inventory, not another frame-only resize.

At 400 × 120, the local slide context menu reached y137 and clipped Delete slide. The menu now caps its height and scrolls, so the last item can receive focus inside the viewport. The focused mounted Chromium regression failed on the 137px bottom before the fix and passed afterward (1 test, 9 assertions), also confirming the native 41px toolbar row. The public still does not show an open menu, so its before/after product score is N/A. Shared app bar, deck header, other open overlays, responsive and presentation states also have no paired public target. The compact failed-link banner was observed locally but was not restyled without a source.

Comparator and output tests passed (4 tests); the mounted detail test passed. Initial broad browser runs timed out under host load or measured the Object search loading placeholder instead of populated results. The frame test now waits for the sized listbox and for the Object picker to close before opening the related-map picker. It passed all 105 assertions through the limiter with an extended timeout under host load. No shared search runtime code changed.

### Narrow context-menu placement

At 200 × 120, the height-capped slide context menu still reached x267 after right-clicking an outline row. A bottom-start placement trial clipped the top and was rejected. Keeping the default placement and limiting the rightward anchor to the available space keeps the menu inside the window. The mounted regression checks both axes at 400 × 120 and 200 × 120, including focus reachability for Delete slide. It failed before the change at x267 and passed afterward (1 test, 18 assertions). The public still shows no open context menu, so before/after product pixelmatch is N/A.

### Portaled menu focus clearance and short failed-link home area

At 200 × 120, the first focused item in the scrollable Export menu extended 4px above the menu scrollport. Insetting `:focus-visible` outlines inside the Decks, Export and slide context menus removes the top clip while keeping visible keyboard focus (failed red at `-4px`, passed after fix). At the same 200 × 120 viewport, a failed deck link alert combined with the wrapped header left only 4.3px for the Slides home area. Capping the alert-paired header and failed-link alert at 40px each under `max-height: 240px` retains at least 40px for `.gx-sl-home` while keeping both bars scrollable (failed red at `4.296875px`, passed after fix; focused mounted frame test `1 pass, 23 assertions`). Neither compact state appears in public footage, so before/after product pixelmatch is N/A.

### Forced-colors frame boundaries

At 1157 × 676 in mounted Chromium, forced colors made the borderless preview paper and its stage the same Canvas color, removed the background-only work-area separator and toolbar divider, painted the 9px form gutter as a solid dark band, and stripped shadow-only edges from floating menus and pickers. The forced-colors-only frame rules give the paper, separator, toolbar divider and floating menus/pickers 1px CanvasText edges and use Canvas for the desktop form gutter. The focused mounted test failed before each change and passed afterward (1 test, 19 assertions), including the normal-mode toolbar and compact context-menu checks. The public still is not in forced-colors mode; before/after product pixelmatch is N/A. These rules do not change the normal-mode comparison above.

## Round 23 frame revalidation

Re-read the three other Slides audits, reopened the source inventory, and reran exact-name public YouTube searches for Gotham Slides, Stencil briefings and `slidesHomeApp`. The searches returned no new applicable editor footage. The lossless G-Cloud 14 page 10 image, xref 90 at 1157 × 636, therefore remains the only exact modern work-area target. The 2022 operation editor remains a separate template mode, not a second target whose wider pane proportions can be imposed on the generic editor.

The current CSS and mounted frame regression were audited across the native 1157 × 676 component viewport, the 799/800px stacking boundary, widths down to 200px, heights down to 120px, the hidden-form layout, thumbnail rail and a 20-deck popover. The initial baseline passed **1 test with 73 assertions**. Follow-up independent audits found the local containment defects below; the final frame test passes **103 assertions**, preserving the native x178 outline boundary, x520 form boundary, 41px toolbar, thin operable preview scrollbar and 16px page gap. The correctly named comparator and output-safety files are `gotham-slides-compare.test.ts` and `gotham-slides-output.test.ts`; the final combined frame/comparator/output run passed **5 tests with 148 assertions**. An earlier invocation used nonexistent comparator/output filenames, so it exercised only the browser test and must not be treated as comparator verification.

A fresh round-23 registered comparison of the current two-slide civilian fixture measures **11.3880% whole work area, 7.3592% toolbar and 14.0155% preview**. The historical round-22 scrollbar-corrected fixture below measured 11.5472%, 7.3592% and 14.0762% respectively; the fixture text differs, so the small change is not attributed to a new source-matching runtime edit. The residual is visibly dominated by the missing conditional Stencil template, different form and command inventories, and generic slide content. Header, open menus, hidden form, thumbnail rail, responsive arrangements and presentation still lack comparable public frames and remain N/A. This revalidation does not claim 1:1 parity or compression-only residual.

### Save-error header containment

An independent mounted audit found one local frame defect outside the static source state. At **400 × 480**, a failed Save rendered the error alert from approximately y−14 to y53 while the header remained fixed at y0–40; **Retry Save** overlapped the work area. The deck header now retains its 40px minimum but grows to contain feedback instead of clipping it. The regression forces a real failed PUT and asserts at 400, 399, 320, 240 and 200px widths at 480px height that every header child stays inside the header, the header has no horizontal overflow and the work area starts below it. It fails before the CSS correction and passes afterward. Separate short-height checks below cover the scrolling feedback header and retained work area at 200 × 120. The normal 1157px header and the registered work-area crop are unchanged. No public failed-save header frame exists, so before and after product pixelmatch is **N/A**, not a parity claim.

### Short-viewport Export containment

The expanded failed-save header exposed another local frame defect. With the form hidden and thumbnail rail shown at **400 × 200**, the open Export menu measured `(72,141)–(252,248)`, placing **JSON backup** entirely below the viewport. At 399 × 160 it also clipped. The Export menu now has its own viewport-relative maximum height and vertical scrolling; Popper can flip it above the trigger. At 400 × 200 the corrected menu measures `(72,9)–(252,85)`, and focusing the last item scrolls it wholly into view. A regression verifies menu bounds, real overflow, last-item keyboard reachability and Escape dismissal at both 400 × 200 and 399 × 160. It passes with the complete mounted frame test at **84 assertions**. The closed public still contains no open Export menu or failed-save header, so the product pixel comparison is **N/A** before and after.

### Short-viewport picker containment

A further mounted audit opened populated search surfaces after the failed-save header expanded. At **400 × 240**, the Add related map picker measured `(8,181)–(368,475)` and its last result `(20,433)–(356,463)`, entirely below the viewport; even its empty result state reached y359. The Object slide result menu separately reached `(48,145)–(368,505)`. Slides now caps and scrolls its picker wrapper and gives the shared object search an optional Slides-only menu class with the same short-viewport cap. The regression opens twelve actual Object results at 400 × 240 and verifies their menu is contained and scrollable; it then opens eight related results, verifies viewport bounds and overflow, focuses the final option and confirms it scrolls fully into view. The final complete mounted frame test passes **104 assertions**. No open picker appears in either public still, so before/after product pixelmatch remains **N/A**.

### Home deck-list reachability

An independent mounted audit with 30 decks at 1157 × 480 found the home list stretching from y−78 to y830, with no scrollable ancestor; both first and last rows were unreachable. The Slides home non-ideal state now flexes and scrolls inside the app, and the deck list can shrink and scroll independently. At 1157 × 708, 480 and 300 the list is contained in the viewport; keyboard focus and End reach the first and last deck rows. At 200px widths the separately tested home list remains horizontally contained, while the outer home state owns overflow when its fixed heading/action stack cannot fit. The mounted regression uses 20 decks and passes **98 assertions** across all frame checks. There is no public same-state home list, so before and after product pixelmatch is **N/A**.

### Shell-height Decks menu

An independent mounted audit inside a 32px shell found the open 20-deck Decks popover at 200 × 120 measuring y79–135, and at 200 × 240 y88–264. The previous viewport-minus-64px cap did not account for the shell plus an expanded header. Below 301px height, the Decks menu now caps at half the dynamic viewport minus 32px and scrolls. The mounted regression places the actual component 32px below the viewport top to simulate the shell, opens it at 200 × 120, 240 and 241 and verifies the popover stays inside the viewport. Removing the short-height cap fails the bounds assertion; restoring it passes. The complete frame test passes **103 assertions**. There is no public open Decks menu, so pixelmatch is **N/A**.

### Short home loading and list-failure states

A mounted audit found that the list-failure non-ideal state and initial loading spinner did not use the constrained home scrollport. At 320 × 160, the failure panel ended around y235 and its Retry action around y236, below the viewport; at 320 × 120 the spinner was clipped. Both now use the same flexible, scrollable Slides home area as the populated list. A held deck-list request verifies the spinner is wholly visible at 320 × 120, then returns 500 and verifies Retry remains reachable and focused at 320 × 160. The complete mounted frame test passes **100 assertions**. The first run hit an earlier existing thumbnail animation race; an unchanged rerun passed. No public loading or failure frame exists, so before/after product pixelmatch is **N/A**.

At 200 × 120 a long Share, Delete or Export feedback message previously made the header taller than the viewport and left no visible deck work area. A root-scroll trial was rejected because it expanded a 20-slide stage beyond 7,000px and defeated bounded preview scrolling. The short-height rule instead caps and scrolls only the header, retaining at least 40px for the work area. The mounted save-failure check verifies an overflowing header, a visible work area and focus scrolling Share wholly into view at 200 × 120. The source has no comparable feedback state, so product pixelmatch remains **N/A**.

## Round 22 native preview scrollbar correction

Re-fetched the original public G-Cloud 14 service definition linked below and extracted xref 90 at its native 1157×636 size. The embedded image is raw DeviceRGB with FlateDecode; this pass used zlib and PNG encoding rather than PyMuPDF, without resampling. No new product instance was accessed. The existing source inventory and other three Slides reports were re-read; the brief renewed YouTube exact-name search returned no additional usable editor reference.

Started the full server at port 8924 against `fossantir_r22_ref_gotham_slides_look_frame`. Playwright Chromium launched with native scrollbars enabled at 1157×708, production Source Sans fonts ready, and a two-slide civilian Regional overview/Context deck created through the real authenticated API. Both before and after use crop `(0,72,1157,636)`, threshold 0.1 and no masks. Side-by-side, overlay and difference images were inspected.

The earlier comparison missed a browser-dependent frame mismatch: the stage's default native scrollbar consumed 15px, reducing paper width and moving the next page upward. The reference first page reaches approximately x1154; local paper stopped near x1139. A standard `scrollbar-width: thin` keeps an operable native scrollbar rather than removing it, and a 16px interpage gap brings the second page closer to its reference y421 origin. The source still does not establish an open or dragged scrollbar state. This is an approximation of the observed viewport, not a claim that the product uses this CSS or that its entire paper edge matches.

| Native region | Before | After |
| --- | ---: | ---: |
| Whole work area | 12.9029% | 11.5472% |
| Outline | 11.5681% | 11.5681% |
| Fields | 7.6322% | 7.6322% |
| Preview toolbar | 7.3592% | 7.3592% |
| Preview canvas | 16.7083% | 14.0762% |
| Top separator | 0.0000% | 0.0000% |
| Outline seam | 0.0000% | 0.0000% |
| Form seam | 5.1969% | 5.1969% |
| Toolbar lower seam | 0.3140% | 0.3532% |
| Preview paper edge | 4.7727% | 4.3182% |

The toolbar seam diagnostic includes pixels below the toolbar, so a change in the stage scrollbar can alter it without changing toolbar geometry. Panel boundaries remain x177.94 and x519.94, toolbar height 41px and stage 637.06×595. Different fields, control inventory and generic slide content remain substantial mismatches. No under-2% or 1:1 claim is made. Header, hidden-form, thumbnail, narrow and open-overlay states retain their earlier N/A product comparisons.

Trials included no scrollbar (10.0007% whole) and 2–6px custom scrollbars. These were rejected despite lower scores: eliminating or reducing the draggable target to 2–4px would trade usability for pixels. Standard native thin preserves platform behavior. With a constant native thin scrollbar, increasing the gap from 14 to 16px improves whole-frame 11.8055% to 11.5480%; final token-colored scrollbar gives 11.5472%. Presentation styling and shared shell are untouched.

Regression `gotham-slides-mounted-frame.test.ts` now asserts the native stage gutter is at most 10px and the interpage gap is 16px. Running it against the original stylesheet fails with an actual 15px gutter; the new stylesheet passes all 62 assertions, including existing keyboard-scroll, resize, rail and header checks. The full-server frame and comparator/output tests passed 6 tests/86 assertions before the fix. Biome 2.3.6 checked touched CSS and TypeScript with no errors or changes; 11 pre-existing warnings concern non-null assertions and selector order. Final verification results and cleanup are recorded in `.swarm-report.md`.

### Preview shadow follow-up

Repeated the edge trial after the scrollbar correction, using the same two-slide fixture in a mounted Chromium capture (1157×676 viewport, 40px deck header excluded, production fonts, native scrollbars). Five stage-only shadow variants reduced the preview mismatch slightly. The best (`0 1px 2px #0002`) changed the preview **14.0762% → 13.9227%** and the 600×30 first-page/second-page transition at x534/y399 **47.4111% → 41.1944%**, but worsened the registered left paper edge **4.3182% → 4.4886%** and the adjacent 16×595 stage gutter **1.4601% → 1.4916%**. All five worsened the left edge. The source transition includes template-dependent footer and header bands; the small whole-preview gain does not establish a better paper-edge match. No shadow variant was retained. The committed scores above are unchanged.

## Scope and result

Route: `/workspace/slidesHomeApp`. Scope: app bar, toolbar, side-panel geometry, borders and backgrounds in `web/gotham/slides.tsx` and `web/gotham/slides.css`.

The initial video search did not locate Slides. A subsequent shared research lead located a direct, lossless Slides editor screenshot in the public G-Cloud 14 service definition. The frame now matches its light background, panel boundaries, toolbar height and unobstructed preview more closely. **This is not a pixel-perfect match.** The preview scrolls continuously, but template-specific fields, slide content and toolbar controls still differ.

## Sources

| Public source | Inspection | Use |
| --- | --- | --- |
| [Original government-host G-Cloud 14 Gotham service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf) ([archive copy](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf)) | Printed page 10, embedded image xref 90, 1157×636 RGB PNG, FlateDecode | Primary Slides reference; embedded PNG SHA-256 `ed247374463741caf2931c5b0090773638b3fe0252935d8e008393ea7ebd799c` is byte-identical on both hosts; no video timestamp applies |
| [pltcorp Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) | 1920×1080 download; 0:00–5:20 sampled every 10 seconds, contact sheet, individual frame at 4:40 | Map and object-detail screens, not a corresponding Slides editor |
| [pltcorp Gotham: Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI) | Download up to 1080p; 0:00–2:54 sampled every 5 seconds with OCR checks | No corresponding Slides editor identified; short appearances between samples not ruled out |
| [Gotham documentation](https://www.palantir.com/docs/gotham/) | curl | Security overview, not Slides frame documentation |
| [Attempted Slides documentation](https://www.palantir.com/docs/gotham/slides/) | curl | HTTP 200 with “Page Not Found” HTML title |
| [Gotham marketing page](https://www.palantir.com/platforms/gotham/) | curl | Not sufficient evidence for Slides geometry |
| [Official Europa Chat demo](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) | Native 1662×1080 frames at 8–11s | Shows the **Gaia Home** artifact browser with its Slide decks tab active, table rows and a deck dragged toward Chat. It is not `/workspace/slidesHomeApp`; Gaia owns its outer frame. It is behavioral evidence for the cross-app deck list only, not an editor pixel target. |
| [G-Cloud 15 Gotham definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) | Page 16 text mentions Slides; xref 107 image extracted | Image is Chat, not Slides. Do not use its dimensions as a Slides reference |
| [Rejected G-Cloud search result](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92454/101692549925227-service-definition-document-2026-01-27-1403.pdf) | Seven pages extracted and OCR checked | PwC related-services brochure, not Gotham UI |

Video searches included Slides demo, Gotham Slides, Slides developer deskside, Slides AIPCon/DevCon, Gotham briefing product walkthrough and Gotham 21 demo. The public Europa media inventory was also checked: seven embedded MP4s cover FMV, Chat, audio, ship detection, an introduction, and dataflow/under-the-hood diagrams. Slides appears only in collaboration prose beside the Chat asset. The 34-second `Gotham_Intro_Long_220519_A.mp4` was sampled every three seconds at 480p by the Slides flow agent and every two seconds at 1080p (plus full-resolution frames across 12–32s) by the Slides detail agent; it shows maps, graphs, object cards and code/terminal views, not an identifiable Slides editor. No Europa asset was used as a Slides pixel target. Only two videos were downloaded. No product instance or stack URL was accessed.

A final public designer-portfolio lead, Adam Storr's Gotham case study (shot 1624908), was checked via the public [profile](https://dribbble.com/adamstorr). The profile's dated July 2, 2014 thumbnail shows a marketing case-study page about disaster response, not a Slides/Stencil editor. The shot page returned no usable body; no account or access workaround was used. This candidate adds no comparable editor state.

The image-rich G-Cloud source was shared on the swarm board. PyMuPDF `document.extract_image(90)` extracts the PNG directly. JPEG-only extraction misses this image. The document's mission-specific data was not copied into the implementation or test fixture.

## 2022 operation editor comparison

The official [Gotham white paper](https://www.palantir.com/assets/xrfr7uokpv1b/3A0y10xksgXENvRMNaAsUu/ed8f7f1ed534c0101f64536a85f7297b/Gotham_AI-Enabled_Operations_White_Paper.pdf), page 4 figure 3, embeds xref 40 at 1531×868. Unlike the 2024 deck editor crop, it shows a desktop operation editor with a wide navigation pane, a narrower fields pane, and a toolbar spanning the work area. **Hide form** is visible, but no alternate or open state is shown. The operation-specific content was not copied.

I cropped the reference to `(49,124,1432,726)`, excluding the desktop chrome, and compared it without rescaling to a local generic one-slide editor captured at `(0,72,1432,726)` in a 1432×800 Chromium viewport. Pixelmatch threshold 0.1, unmasked. These scores measure the structural mismatch, not equivalence between the two modes. No 2024 frame styles were changed to fit this older layout.

| Work-area region | Before | After |
| --- | ---: | ---: |
| Whole crop | 40.09% | 40.09% (unchanged) |
| Top toolbar band | 11.98% | 11.98% (unchanged) |
| Navigation | 19.21% | 19.21% (unchanged) |
| Fields | 27.73% | 27.73% (unchanged) |
| Preview | 57.23% | 57.23% (unchanged) |

The registered source boundaries are around x366 and x671; the local boundaries are x220.23 and x643.53. Matching both references needs a distinct operation-editor mode with corresponding data and controls, not different widths imposed on the generic deck editor.

## Composed implementation checkpoint

After merging current main at `0277e73d2`, the actual Slides component was recaptured with the same two-slide `Regional overview` fixture used for later frame trials. The mounted capture serves production Source Sans 400/600/700 fonts, waits for readiness, enables native scrollbars and uses viewport **1157×676**, cropping **0,40,1157,636**. This fixture excludes the shared shell entirely; its 40px deck header is excluded from the image. The isolated-server capture instead used 1157×708 and cropped at y72. Both produce the same work-area dimensions.

| Region | Earlier frame branch | Composed checkpoint |
| --- | ---: | ---: |
| Whole work area | 18.6948% | 12.4259% |
| Outline | 15.7127% | 11.4833% |
| Fields | 24.5619% | 6.5799% |
| Toolbar | 3.8749% | 3.8749% |
| Preview | 17.2397% | 16.6516% |
| Top separator | 0.0000% | 0.0000% |
| Outline seam | 0.0000% | 0.0000% |
| Form seam | 35.8414% | 2.3389% |
| Toolbar lower seam | 0.3140% | 0.3140% |
| Preview paper edge | 5.0568% | 4.7727% |

Pixelmatch threshold 0.1, native crop, no masks. Side-by-side, overlay and full diff inspected. These improvements include sibling detail/flow changes, particularly related-resource form controls, and are **not attributed to a new frame CSS change**. Fixture data still differs from the public template; the work area is not matched. Historical source measurements above remain separate rather than retroactively replaced. The frame/comparator/output regression set passes **5 tests, 76 assertions** on the merged branch. Scratch imagery was deleted; the temporary mounted server closed without a database.

## Current isolated frame audit

Reopened the public G-Cloud 14 page 10 PNG from xref 90 and captured the current editor using the mounted Slides component, production Source Sans 400/600/700 fonts and native Chromium scrollbars. The local Chromium viewport was **1157×676**, with its 40px local header excluded by cropping `(0,40,1157,636)` to the source's exact 1157×636 dimensions. The fixture contained two civilian text slides titled Regional overview and Context. No image or content mask was applied. Pixelmatch threshold was 0.1. The two slides are not the pictured template, so the remaining whole-frame difference cannot be claimed as a layout error or compression noise.

| Current editor region | Before | After | Registered crop |
| --- | ---: | ---: | --- |
| Whole editor | 12.4646% | 12.4646% | 1157×636 |
| Outline | 11.5619% | 11.5619% | x0–177 |
| Fields | 6.6764% | 6.6764% | x178–519 |
| Toolbar | 3.8749% | 3.8749% | x520–1156, y0–40 |
| Preview | 16.6479% | 16.6479% | x520–1156, y41–635 |
| Top separator | 0.0000% | 0.0000% | 1157×1 |
| Outline seam | 0.0000% | 0.0000% | 8×635 |
| Form seam | 2.3389% | 2.3389% | x497, y1, 27×635 |
| Toolbar lower seam | 0.3140% | 0.3140% | 637×8 |
| Preview paper edge | 4.7727% | 4.7727% | 5×352 |

Before and after are identical because this audit found no further evidence-supported frame-only change. The narrow seams are closely matched, while the preview displays generic slide content rather than the public template. Its paper edge also includes the source's template-specific content and soft raster edge. The header, open menus, dialogs and other interaction states still have no corresponding public reference and retain **N/A**, not 0%. The prior composed checkpoint used slightly different two-slide text, so its 12.4259% score is not silently treated as the same fixture. No public source was downloaded from a product instance. The mounted Chromium frame regression passes one test with 32 assertions. Source and local images were kept outside the repository and removed after inspection.

### Paired component-contrast integration check

A separate detail fix `a5e0d4a14` corrects a real production-cascade defect: inherited Blueprint dark rules made local toolbar text white and icons `#f6f7f9` on the pale `#f6f7f9` bar, and rendered labels/helpers near-white on the light form. For a controlled frame integration check, I mounted the same component and two-slide civilian fixture at **1157×676**, with identical fonts, scrollbars and `(0,40,1157,636)` crop, once with this branch's committed stylesheet and once with the detail fix's stylesheet supplied as an external overlay. The detail stylesheet was **not** committed on this branch.

| Region | Before contrast fix | After contrast fix overlay |
| --- | ---: | ---: |
| Whole work area | 12.4646% | 12.9502% |
| Preview toolbar | 3.8749% | 7.3592% |
| Fields | 6.6764% | 7.9007% |
| Top separator, outline seam | 0.0000% | 0.0000% |
| Form seam | 2.3389% | 2.3389% |

Computed local toolbar text/icon changed from white/`#f6f7f9` to `#1c2127`. This corrects accessibility and follows the native toolbar's dark-on-light palette, yet worsens the **unmasked** whole-area and toolbar pixel scores because the local command inventory and template fields do not match the source. It must not be reverted merely to improve a score while making functional controls unreadable. The after numbers describe a temporary sibling-stylesheet overlay, not this branch's committed CSS or a claim of integrated 1:1 parity. See the detail note for that fix's owned component test. No screenshot or overlay file was committed.

## Exact comparison setup

- Local server: port **8924**, product `gotham`, isolated database `fossantir_r20_ref_gotham_slides_look_frame`.
- Browser: Playwright **Chromium**, `chromium.launch()`, device scale factor 1.
- Viewport: **1157×708** CSS pixels.
- Local capture: `(x=0, y=72, width=1157, height=636)` to exclude the 32px shared shell and 40px deck header. The reference shows the editor work area, not those bars. Neither bar is claimed to match this source.
- Local data: deck created with **New deck**, one default text slide. The reference uses a populated template. No content mask was applied.
- Comparison: pixelmatch threshold **0.1**, default antialias handling, all 735,852 pixels compared. Created and inspected side-by-side, 50% overlay and before/after difference images.

| Screen | Before mismatched pixels | Before | After mismatched pixels | After |
| --- | ---: | ---: | ---: | ---: |
| Editor work area, form visible | 586,573 | 79.71% | 128,092 | 17.41% |

These scores describe commit `0f89f194`. The subsequent toolbar containment fix allows the toolbar to grow when labels wrap, so these numbers are not a new score for that responsive state. The reduction mainly reflects replacing large dark surfaces with the measured light surfaces and removing the default right thumbnail rail. It is not evidence that remaining differences are compression noise. Content, field structure, typography and controls contribute to the remaining mismatch.

### Editor top separator

Reopened xref90 and registered the complete editor work area again. The first row is a continuous gray separator, dominant `#79848c`; local first row was the panel background. A non-interactive 1px separator over the work area (without shifting panel geometry or controls) improves that **1157×1 crop from 100.00% to 0.00%**. Whole-work-area score for the same one-slide fixture improves **17.175% to 17.018%**. The source's remaining row-edge antialiasing is below the comparison threshold. This narrow crop is matched, not the full editor. Chromium frame test passes **21 assertions**, including its computed color.

### Native scrollbar frame pass

A further mounted Chromium check with native scrollbars at 1157×676 drags the existing 12px form track downward and confirms that form content scrolls by more than 20px. Focusing the title input after that drag scrolls it back into the visible bounds of the fields pane. This keeps the form usable with mouse and keyboard. The public xref90 shows the scrollbar but does not show its thumb being dragged or a focused input, so interaction-state pixel difference is **N/A**. The frame test passes **68 assertions**; no production form CSS or layout change was required.

The reference form visibly contains a 12px scrollbar at x499–510 and a 9px light gutter at x511–519. Default headless Chromium adds `--hide-scrollbars`, so this pass launched `chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] })` and used overflowing form content at the same viewport/crop. Reserving a 12px scrollbar plus 9px light gutter improved the 342×636 fields region **30.48% → 26.82%**, its 70×636 edge region **26.60% → 8.58%**, the 12×636 scrollbar itself **72.84% → 11.19%**, the stable interior-track crop **99.91% → 0.00%**, and the 9×636 right gutter **50.33% → 0.82%**. These are diagnostic crops with synthetic overflow, not a claim that unrelated template text matches. The right gutter and track interior are now under 2%; scrollbar thumb height differs because the reference document has more fields.

An uncommitted overlay of the flows agent's related-fields module against the same reference produced a **23.51%** fields mismatch; the overlay was removed from this branch and belongs to its owner's commit `4ee3e8ec`. Field structure and labels still differ from the reference.

### Follow-up toolbar trials

A second 2024 trial added the current deck title centered in the preview toolbar without removing controls. With the same fixture before and after, the 637×41 toolbar crop worsened **3.89% → 4.47%** and the central 140×41 region worsened **11.71% → 14.32%**. Centering the title over a different command inventory overlaps real controls at some widths. The trial was reverted; matching requires the equivalent control grouping, not an overlay.

A separate generic two-slide object fixture was compared at the same viewport and crop. A trial hid the local toolbar labels visually while keeping their accessible names and adding native titles, to test whether icon-only controls matched the compact source. The toolbar-region mismatch increased from **6.31% to 6.34%**, while the whole-work-area score stayed **18.34%**. The trial was reverted, preserving visible labels. The fixture's fields crop was **30.28% before and after**, rather than the earlier 25.56%, because its object data differs. Scores cannot be directly compared between fixtures.

### Per-pane comparison for the continuous-preview pass

The same two-slide before/after captures were cropped without rescaling. Coordinates are relative to the 1157×636 work-area image. These include differing text and fields; unchanged pane scores are explicitly retained rather than claiming improvement outside the edited preview.

| Pane | Crop x,y,w,h | Before | After |
| --- | --- | ---: | ---: |
| Outline | 0,0,178,636 | 16.40% | 16.40% |
| Fields | 178,0,342,636 | 25.56% | 25.56% |
| Preview toolbar | 520,0,637,41 | 6.31% | 6.31% |
| Preview canvas | 520,41,637,595 | 13.85% | 12.58% |

The toolbar crop is the reference toolbar region, not a claim that all local controls fit in that same height. The responsive toolbar expands when required. A later magnified inspection of the original government-host xref 90 confirmed **Hide form**, a centered template title, a **Slides** icon/label, **Present**, and **Export**. The local toolbar also exposes working create, reorder, delete and thumbnail actions that are absent from the still. Without an open menu or workflow reference, concealing those functional controls to imitate one image would not establish matching behavior. The prior centered-title and hidden-label trials worsened pixel differences. Exact parity still requires the reference template renderer and an equivalent control inventory; adding inert controls merely to lower a score would not implement the product.

## Frame measurements and changes

| Region | Reference | Before | After |
| --- | --- | --- | --- |
| Outline right boundary | About x178 | x173.55 | x177.94 |
| Form/preview boundary including scrollbar | About x520 | x509.06 | x519.94 |
| Preview toolbar bottom | About y41 in editor crop | y36 | y41 |
| Preview left inset | About 14px | 16px | 14px |
| Outline and form background | `#f6f7f9` | `#1c2127` | `#f6f7f9` |
| Canvas gutter behind first slide | `#edeff2` | `#111418` | `#edeff2` |
| Preview width | To right edge | 132px always reserved for thumbnails | Full width by default |

Changes are scoped to Slides. The shared dark app bar is unchanged. Slides surface tokens now provide a light palette without changing other apps. The outline has a light divider; the form has a stronger preview divider. Widths remain proportional for larger windows rather than hard-coding the reference viewport.

An explicit **Thumbnails** toggle preserves access to the original rail, including other agents' slide-reordering work. Its initial state is closed, matching the reference's unobstructed preview. This toggle is a local compatibility control, not a claim about an observed pltcorp control. **Hide form** still hides both left panels and expands the preview. Toolbar controls wrap, and the bar grows from its 41px minimum, instead of spilling outside the preview. The regression test checks every toolbar button stays inside the bar at 1157, 960 and 800px wide; before the fix all nine buttons overflowed at those widths.

## Surface inventory after reopening

Only the editor work-area screenshot has a directly comparable public reference. The inventory below explicitly distinguishes unavailable comparisons from measured matching. N/A means no corresponding public frame found, not 0% difference. Following the operator's round 21 convention, those states are complete when they use the same scoped Blueprint light-surface conventions as adjacent verified controls, have local behavior coverage where applicable, and are explicitly marked evidence-limited here. They are not blocked, but they are also not claimed as pltcorp pixel parity.

| Surface or state | Before diff | After diff | Status |
| --- | --- | --- | --- |
| Populated multi-slide continuous preview | 17.43% | 16.78% | Full-work-area comparison to xref90; two generic local slides, no content mask. Not 1:1 |
| Shared app bar, launcher, search, file caret and folder dialogs | N/A | N/A | Outside supplied Slides crop; shell agents own implementation |
| Deck header, title edit, status, save and share | N/A | N/A | Outside supplied Slides crop |
| Deck selection menu and delete/new entries | N/A | N/A | No public open-menu frame found; 20-deck overflow fixed and mouse-wheel-scrolled in mounted Chromium |
| Home pick-deck list, loading, empty, network-error/retry | N/A | N/A | No comparable reference; states agent owns recovery work |
| Form shown, sections and template fields | 79.71% | 17.41% | Whole-work-area score, not per-component matching; template semantics differ |
| Form hidden | N/A | N/A | No reference frame found |
| Thumbnail rail shown and active thumbnail | N/A | N/A | No reference frame found; local compatibility control |
| Object-search popover, loading, results and empty state | N/A | N/A | No reference frame found |
| Toolbar default and wrapped/narrow state | N/A | N/A | Whole-work-area score exists; overflow regression is not a matching score |
| Empty deck, text slide and object slide | N/A | N/A | No content-equivalent frame found; component details owned by detail agent |
| Presentation/fullscreen and exit controls | N/A | N/A | No reference frame found |
| Selected/hover/focused sections, buttons and inputs | N/A | N/A | Only static selected row present in source; detail/states agents own style work |
| Browser export/download and clipboard-share feedback | N/A | N/A | No reference frame found |

## Remaining gaps

- The reference has a vertically continuous deck preview with part of a second slide visible. This pass renders the complete deck and scrolls the selected slide into view. Slide content, data and exact spacing remain different.
- The reference contains template-backed sections, related artifacts and multiple form blocks. Ours has generic title/text/object fields. Frame changes do not implement template semantics.
- Toolbar control inventory and alignment are not yet equivalent. The new toggle preserves existing behavior while fixing the preview width; it is not copied from the source.
- Blueprint input/button foregrounds, selected section rows and slide content details need the separate component-detail pass. The root token scope does not override every Blueprint dark-mode component rule.
- A real scrollbar is visible inside the reference form. Its thumb depends on content length; our short fixture does not reproduce it.
- The shared app bar and deck header are outside the reference crop and remain unverified. No presentation-mode or hidden-form reference was found.

The earlier 1920×1080 baseline measured a 32px shared bar, 40px deck header, 288px sections, 556.80px fields, 36px toolbar and 132px right rail. Those are historical measurements, not a second matched reference.

## Reproducing native region scores

`scripts/compare-gotham-slides-frame.ts` accepts extracted reference/current PNGs with identical dimensions and prints pixelmatch differences at threshold 0.1. The `gcloud14` preset requires 1157×636 PNGs and reports the full work area, panes, toolbar and top separator, plus the outline and form seams, toolbar lower seam and preview paper edge. The `operation2022` preset requires separately cropped 1432×726 PNGs. The script rejects mismatched dimensions or an out-of-bounds preset rather than rescaling. The two comparator tests pass 37 assertions covering the native presets, generated diff dimensions and changed pixels placed at the seam origins. The form seam intentionally overlaps the toolbar seam at x520/y38. Usage is available without the optional image libraries; invoking an actual comparison without them gives the explicit install command. No source image is shipped or downloaded by the script. Optional diff output is preflighted against both input paths, including existing symlink and hardlink targets, and rejects any existing output before writing. Files use exclusive creation; if a later comparison region fails, the CLI removes only outputs whose device/inode still match the files it created. An output replaced before that identity check is preserved. The path check and unlink are not atomic against a writer replacing the path between those operations; this is best-effort cleanup, not a concurrent-filesystem security boundary. Two output-safety tests run without optional image libraries.

Install the optional local comparison dependencies first with `bun add --no-save pixelmatch pngjs` if they are absent. They are not runtime application dependencies.

```sh
bun scripts/compare-gotham-slides-frame.ts --reference=/tmp/reference.png --current=/tmp/local.png --mode=gcloud14 --output-prefix=/tmp/slides-diff
```

## Decks popover vertical containment

An independent mounted audit found a reproducible frame defect with 20 decks: the **Decks** popover measured 677px tall and reached y709 in a 1157×676 window. At 1157×300, the menu still reached y709, so its lower entries were unreachable and wheel input could not scroll them. The closed reference xref90 has no open menu; **before and after product pixel diff are N/A**. The Slides-only `.gx-sl-decks-menu` now caps height at viewport height minus 64px and scrolls vertically. The failing-before mounted test uses 20 real menu items, sets the viewport to 1157×300, verifies the popover remains inside the viewport and a mouse wheel reaches the bottom, then dismisses it. It passes with **73 assertions**. A further test reopens the menu, waits for its focus transition and presses End; the last item scrolls into view without changing the navigation handler. Keyboard menu navigation remains owned by the states agent and unchanged. No menu pixel parity is claimed.

## Local header containment

A persisted deck with a long title was loaded at 320×480. The header remains 320px wide, does not overflow horizontally, and its Decks, Save and Share buttons remain inside its bounds. A focused Chromium regression writes the long name through the actual deck API, reloads the page and checks geometry. The mounted standalone regression now uses a similarly long deck title and verifies header scroll width and button containment at 240×480 and 200×480 as well. A later real pointer check exposed a subtler defect that those bounds assertions missed: the EditableText content painted beyond its shrunken title box and intercepted clicks on Decks. The new real click timed out before the fix. The title now clips its overflowing content, and its EditableText child is capped to the title width; real pointer open and Escape dismissal pass at both narrow widths. A follow-up clicks the clipped title, waits for its edit input, and dismisses it with Escape at both widths, so the fix does not make the title uneditable. No header command or dialog styling changed. This is a local frame containment check; no public narrow Slides header frame exists, so before/after pixelmatch is N/A. The earlier server-backed frame test passed **29 assertions**, and the expanded standalone suite passes **5 tests, 105 assertions** after the responsive header polish below.

A subsequent operator-requested polish audit found that at **280×480** the long deck title shrank to **48px**, even though header buttons remained contained. A scoped breakpoint at widths at or below 399px wraps the header into two rows, gives the editable title at least 80px and keeps the Decks control, Save and Share available. The new mounted test clicks Decks, enters title editing, dismisses both, and verifies header/button bounds at **400/399/320/280/240/200px**. It failed the title-width assertion before the breakpoint and now passes. The public xref90 excludes the header, so this is an evidence-limited local polish fix (before and after native pixel comparison **N/A**), not a 1:1 claim. The 1157px source viewport is unchanged.

## Narrow viewport reachability

A round-22 follow-up found that **Hide form** at a 600×676 viewport left `.gx-sl-main` at its stacked-pane `60vh` height, only 405.6px of the 636px work area. This left about 230px unused below the preview even though the sections and fields panes were absent. The narrow media rule now lets `.gx-sl-main:only-child` flex across the work area's full height while keeping a 360px minimum so a short 320×160 window does not collapse the stage to 28px; the stage remains within the toolbar by more than the 70px toolbar allowance. The mounted regression failed before with **405.6px actual versus 636px expected** and **28px stage height at 320×160**, then passes with all 65 assertions. This is local containment with no public hidden-form narrow reference, so product pixelmatch remains **N/A**, not 0% or parity. The default 1157px source frame and its recorded percentages are unchanged.

Below 800px wide, the 148px minimum outline and 264px minimum fields pane previously squeezed the preview to 188px at a 600px viewport. Stacking the sections and fields panes above the preview under 800px expands the preview container to the work area's full content width (585px with a visible scrollbar). A follow-up browser regression found that, after stacking, the main preview expanded to the entire deck height, so selecting a later slide did not scroll the preview. Bounding the stacked main region to `max(360px, 60vh)` restores stage scrolling while the outer work area remains scrollable. The continuous preview also lacked focusable descendants, so keyboard users could not scroll multi-slide decks. Making the preview stage a labeled, focusable region restores keyboard scrolling (`PageDown` tested). Its keyboard focus was initially invisible (`outline: none`), so a scoped 2px inset focus-visible ring was added and verified after Tab from Export. This is a local accessibility/usability fix with no public reference and does not count as visual matching. The Chromium regression now passes **27 assertions**.

## Preview paper edge

The mounted frame regression also drags the native thin scrollbar thumb with the mouse at the 1157px reference width. Starting at the first page, dragging down the gutter advances the preview by more than 100px; the keyboard End/Home checks still work afterward. This verifies local operability rather than inferring it from scrollbar width. The static reference does not show a drag, so there is no interaction-state pixel comparison.

Reopened the native G-Cloud 14 image and compared the preview's left paper edge with a generic two-slide fixture at the same 1157×708 viewport and work-area crop. The reference has no solid black border along its white slide body. Removing the black border **only within the editor stage** improves the whole work area **18.8432% → 18.7804%**, preview crop **17.3616% → 17.2397%**, and 5×352 left-edge diagnostic **6.1364% → 5.0568%** at threshold 0.1, unmasked. The latter is not a full-edge match: the reference shows a soft shadow and template-dependent black bands, and local slide content differs. Inspected native side-by-side, overlay and both diagnostic diff images. Presentation styling remains unchanged. The Chromium regression verifies the stage slide border is absent; the focused frame suite passes **2 tests, 40 assertions**.

A further registered trial added stage-only shadows to approximate the remaining source edge. With the same fixture, baseline whole/preview/5×352 edge were **18.7804/17.2397/5.0568%**; a small `0 0 2px` shadow worsened to **18.8990/17.4700/5.1136%**, a `0 1px 3px` soft shadow to **18.8993/17.4705/5.2273%**, and a 1px edge shadow to **18.8580/17.3903/5.0568%**. The reference's white-body 5×250 edge diagnostic is already **0.56%**. All three shadow variants were rejected, with no CSS change; the remaining whole-preview difference is primarily non-equivalent content, not an absent generic drop shadow.

## Preview toolbar lower seam

At x520/y38, the native 637×8 toolbar lower-edge crop is **0.3140%** mismatched on the committed frame, without modifying the toolbar. A trial 1px shadow left the seam at **0.3140%** but worsened the toolbar crop **3.8749% → 6.3139%** and whole work area **18.6948% → 18.7814%**, using the same generic two-slide fixture and threshold 0.1. It was rejected. The whole toolbar is still not matched: the source's controls and labels differ. The near-matched seam is not a claim of whole-toolbar parity.

A capture-stability check used the same fixture, viewport and crop. A first screenshot, a screenshot 2.5 seconds later, and a repeat were **0.0000%** different from each other. All compare to the native source at whole **18.6948%**, toolbar **3.8749%** and outline **15.7127%**. Delayed icon or font rendering therefore did not cause the rejected toolbar shadow result.

## Outline pane divider

Reopened native G-Cloud 14 xref90 and compared pane seams in the same two-slide fixture. The reference outline divider at x177 is `#f1f2f4`, while the local divider was the darker soft border. The 8×635 seam crop at x174/y1 improved **12.4016% → 0.0000%** by changing only the outline border colour to `#f1f2f4`. Whole work area improved **18.7804% → 18.6948%** and outline pane **16.2692% → 15.7127%**. Removing the form border or form gutter worsened the fields pane (**24.5619% → 25.0690%**), so the form scrollbar gutter stays. The form seam remains **35.8414%** because the fixture lacks the template content and scrollbar thumb. Inspected side-by-side, overlay and seam diff images. The focused Chromium suite passes **2 tests, 41 assertions**.

## Preview selection containment on geometry changes

The continuous preview initially realigned only when deck/slide identity changed. For deeper selections, resizing operations that changed slide height without changing selected slide identity (Hide form, Thumbnails toggle, viewport resize) could leave the selected frame offset inside the stage until another explicit selection change. A focused local mounted regression now verifies that the selected frame remains aligned to the stage top inset through all three geometry changes.

Implementation keeps this in frame scope only: the preview alignment effect now uses a `ResizeObserver` on `.gx-sl-stage` and realigns the active frame whenever stage geometry changes. Save, persistence and flow handlers are untouched.

Measured local reproduction before fix (Slide 4 selected at 1157×708):
- baseline selected-top inset: **14px**
- after **Hide form**: **306px**
- after opening **Thumbnails**: **3px**
- after resize to **900×708**: **151px**

After the fix, the new regression keeps the selected preview aligned for Hide/Show form, Thumbnails open/close, and viewport widths 900, 600 and 1157.

This is a local containment correction and has **no new public same-state reference**; pixel parity remains N/A for those interaction states.

## Keyboard scroll and selection race

A mounted Chromium regression reproduced an additional local frame defect: pressing PageDown in the focused preview, then selecting slide 4 before the browser's animated keyboard scroll completed, left the selected frame 58–186px away from its expected top inset after scrolling settled. Explicit instant scroll on selection and scrollbar overflow toggles did not cancel that native animation, so both trials were reverted.

The preview now handles unmodified PageUp/PageDown, ArrowUp/ArrowDown, Home, End and Space, plus Shift+Space for reverse page scrolling, while the region itself owns focus, using instant scroll targets. Events from descendants or with other modifiers keep browser defaults; nonoverflowing regions also keep defaults. A separate Space-then-outline-selection regression failed before the Space fix and passes afterward. The regression exercises the scroll keys, selects slide 4 and waits ten stable animation frames before verifying alignment, then runs the existing pane-toggle and resize checks. This is local usability, not a product interaction match: no public same-state reference exists.

## Selecting the already-active outline row

An independent mounted Chromium review found a local frame reachability defect not covered by the earlier keyboard-selection race test. At **1157×676**, select slide 4, focus the continuous preview, press End, then click the already-selected slide 4 outline row. Because `setIndex(3)` was unchanged, React did not rerun alignment and the selected preview remained about **1,207px above** its intended inset. Selecting another row and returning hid the issue.

A new regression failed before the correction and passes afterward. The alignment calculation is now a shared local helper used by the resize effect and by re-clicking the already-active outline row. There are no changes to persistence, the Decks menu, presentation handlers or pane CSS. The test also verifies the final slide is fully visible at the stage's maximum scroll position: it cannot always align to the top without adding artificial blank space after the deck. The focused mounted Chromium test passes **1 test, 43 assertions** and explicit waits for both re-click alignment and final-slide containment. This is a local reachability correction, **not** a product interaction parity claim; no public re-click or final-slide state exists. Per the operator's evidence-limited convention, the unsupported state is recorded as locally verified with **N/A** product pixel diff, not blocked or claimed as 0%.

### Active thumbnail re-click

The optional thumbnail rail had the same local defect: opening Thumbnails with slide 4 selected, scrolling the stage to End, and clicking the selected Slide 4 thumbnail did not bring that preview back. A separate regression reproduced the timeout before the fix. The thumbnail click now reuses the same active-slide alignment helper; drag/drop behavior and the rail's geometry are unchanged. The mounted frame test passes **1 test, 44 assertions**, including both outline and thumbnail re-clicks, resize boundaries, keyboard focus, and the last slide's full visibility at maximum scroll. Public references show no thumbnail rail, so this state is complete under the operator's Blueprint-adjacent evidence-limited convention with **N/A** product pixel comparison.

## Independent final frame audit

A read-only independent review of this report and the current Slides CSS/TSX found no further evidence-supported frame-only change. The measurable separator, outline divider, toolbar seam/height, preview inset/paper edge and scrollbar/gutter have accepted or rejected registered comparisons above. Remaining large deltas are template content and control inventory, or slide component details owned outside frame scope. A final native form-gutter pixel sample across five vertical positions confirmed its low-contrast raster is already represented by the registered **0.82%** gutter crop; reproducing image-specific vertical stripes would overfit the source. No further CSS change was made.

## Standalone frame regression

`server/test/gotham-slides-mounted-frame.test.ts` mounts the actual `Slides` React component against in-process mocked deck and ontology responses. It requires no credentials, PostgreSQL database or external server. It serves the production Source Sans 400/600/700 fonts from the locally unpacked bundle corpus and awaits font readiness, so those three WOFF2 files must be present. At 1157px it asserts the measured x178/x520 panel boundaries, 637px preview, native outline divider colour, 12px scrollbar gutter and borderless stage paper. It then selects slide 4 of 8 and checks alignment through Hide/Show form, Thumbnails open/close and 960/800/799/627/626/600/320/240/200/1157px widths, including the stacked-pane breakpoint, toolbar control containment and absence of page errors. At 320×480 with the thumbnail rail open, focusing the last thumbnail scrolls it into view, Enter selects slide 8, and the work area does not scroll horizontally. A later focused Chromium extension also confirms no horizontal work-area overflow at 240×480 and 200×480. These narrow captures have no public same-state reference. This is a local reachability check; no comparable public thumbnail-rail frame was found. At 160px height, a keyboard focus transition brings Export into bounds at 1157/800/600/320/240/200px widths. An initial suspected defect was a fixture artifact: calling `focus()` again on the already-focused button after resizing does not cause another browser scroll. A responsive pane-height trial was reverted; no CSS change was needed. The original standalone frame and comparator run passed **3 tests, 59 assertions**, including keyboard focus and the visible ring on the named preview region. The later boundary-width expansion passed its focused mounted Chromium test with **35 assertions**; the 240px/200px overflow follow-up passed with **37 assertions**, then the 160px-height focus reachability extension passed with **39 assertions**. An additional selected-preview alignment check at 320/240/200px passed the focused test with **42 assertions**. The first limiter command timed out waiting for a test slot; rerunning through the limiter completed successfully, with no code change required. This checks local geometry and reachability at each transition, not product parity: no public 799px, 627px or 626px frame exists.

The same mounted test also enters and exits presentation with slide 4 selected, verifying that the preview effect reconnects after remount and restores top-inset alignment. No public presentation-state target exists, so this is behavior coverage only. That historical combined mounted-frame, comparator and output-safety run passed **5 tests, 105 assertions**; the latest result is recorded at the top of this note. It includes keyboard scroll/selection, both active-row re-click corrections, frame geometry, comparator native regions and output path safety.

## Verification

`server/test/gotham-slides-frame.test.ts` launches Chromium against the isolated server and asserts measured panel geometry, the 41px toolbar minimum, light field background, full preview width, thumbnail toggle visibility and width, Hide form expansion, persisted deck creation and selected-preview alignment after resizing. The latest isolated-server limiter run passed **2 tests, 41 assertions** after the outline-divider change. The later standalone checks above require no server.

```sh
FOSSANTIR_SLIDES_ORIGIN=http://localhost:8924 \
FOSSANTIR_ADMIN_USERNAME=slides-frame \
FOSSANTIR_ADMIN_PASSWORD=<local-test-password> \
bun test --timeout 60000 server/test/gotham-slides-frame.test.ts
```

A second comparison used the same 1157×708 viewport and work-area crop with a generic two-slide deck. Pixelmatch threshold 0.1, all 735,852 pixels unmasked: **17.43% before → 16.78% after** continuous preview. Both captures differ from the template and text in the reference, so this is a directional whole-work-area score, not an isolated or exact component match. At that historical continuous-preview checkpoint, the focused test passed **1 test, 20 assertions**, including two visible slide frames and selection-driven stage scrolling.

The test skips unless `FOSSANTIR_SLIDES_ORIGIN` is set. Run it against a disposable configured Gotham server. Biome check was run on changed TypeScript and CSS files. An explicit pinned `bunx @biomejs/biome@2.3.6` check found redundant effect dependencies and a nonsemantic region; the effect now reads its deck/slide/current/presentation dependencies and the preview uses a named `section`. On the composed branch, pinned Biome also reports `noNoninteractiveTabindex` on the intentionally focusable preview scroller and `useAriaPropsSupportedByRole` on the separately owned thumbnail drag role; test fixture non-null assertions produce warnings. This is not a lint-clean claim.

No footage, source screenshots, generated comparisons or PDFs are committed. Temporary imagery and local scripts were removed and the port-8924 server stopped. The earlier isolated database drop completed before the continuous-preview pass. The final database cleanup status is recorded in `.swarm-report.md`. No other database sessions were terminated.
