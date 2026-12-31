# Gotham Browser frame footage

## Public sources

- [G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), printed page 6, embedded image object 81. This is a native 1171x615 screenshot of the modern Browser results and object view. Object 82 is a 1000×702 dark custom object view with profile tabs, properties, links, media and related artifacts. It does not show the `All results` bar, Filters or the Results list. It is not a second viewport of the three-pane Browser screen, so its header dimensions and background are not used to retune image 81's frame.
- [pltcorp Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8), 00:38-00:55. The 1920x1080 source shows the legacy light-theme article reader inside the map workflow and confirms the compact, edge-to-edge Gotham workspace.

Searches also covered `pltcorp Gotham Browser document demo`, `pltcorp Gotham document reader Browser`, `pltcorp Gotham document exploitation`, `pltcorp Gotham intelligence analyst demo document` and AIPCon and developer deskside variants. No private instance or authenticated material was used.

## Measured frame

The PDF screenshot was extracted directly from its `/DCTDecode` stream without rasterizing or resizing the PDF page. At its native 1171x615 size it measures:

- 32 px Browser top bar spanning the full width, including Filters, Results and the object view;
- 121 px filter pane, x=0 through x=120, beginning below the top bar at y=32;
- 245 px results pane, x=121 through x=365, beginning below the top bar at y=32;
- object view beginning at x=366;
- results toolbar from y=32, with its one-pixel lower separator at y=60, requiring a 29 px border-box height;
- object header and tabs ending at y=99;
- one-pixel vertical pane dividers and a narrow gray gutter around the white object-view frame.

The first implementation used a 44 px Browser toolbar across all three panes, 208 px filters, 300 px results and an inset rounded reader. The first footage pass corrected the inset treatment but overestimated the panels at 40 px, 240 px and 336 px. The native modern screenshot made exact geometry possible. The current frame uses a full-width 32 px Browser bar, a 121 px filter pane, 245 px results, a 29 px results toolbar, a 34 px minimum object header, a 21 px tab strip and a 10 px top/12 px left/6 px right reader gutter.

The public screenshot uses a light palette. A later strict matching pass therefore scoped Blueprint's light surface and typography tokens under `.gx-br`; the shared 32 px Gotham shell bar stays dark. This reduces the native full-frame raw mismatch from 88.28% to 20.45%, then 20.38% after matching the divider's idle seam, 20.19% after matching compact top-toolbar typography, 20.03% after adjusting the reader header and 19.94% after restoring the reader gutter.

`server/test/gotham-browser-frame.test.ts` locks measured dimensions and the reader gutter. A local Playwright Chromium capture at 1171x647 includes fossantir's separate 32 px global app bar above a 1171x615 Browser crop, matching the native reference's comparison area exactly. The reproducible `bun scripts/apps/compare-browser-frame.ts reference.png local.png output-directory` measures sixteen fixed native regions, including the toolbar with its horizontal rule, the narrow vertical divider after All results, the unobscured Filters/Results toolbar seam and the reader's top edge, and writes diff PNGs outside git. Install its optional comparison dependencies with `bun add --no-save pixelmatch pngjs`; the mounted browser regression also requires Playwright and its Chromium executable. The output directory is created automatically, but existing diff images are not overwritten: use a fresh directory for each comparison. The comparator checks every output path against both inputs and existing files before writing. Add `--inspect` to also produce native side-by-side crops and 50% overlays alongside each pixelmatch diff. All generated files use exclusive creation. On failure, rollback checks each created file's device and inode before removing it; this is best effort, not an atomic guarantee against a concurrent replacement between the check and unlink. It accepts a 1171x615 already-cropped local image or 1171x647 full local viewport, automatically excluding the separate shell bar in the latter case. `server/test/gotham-browser-frame-diff.test.ts` verifies the crop and coordinates against an identical synthetic image without committing reference imagery.

## Pixel comparison

The original raw full-crop pixel mismatch was 87.82% before the geometry correction and 88.35% after it because the reference was light, fossantir was dark and the object data differed. The subsequent Browser-scoped light surface pass reduces an equivalent default capture to 20.38%. Remaining mismatch comes from the reference showing a populated object-profile reader and two open menus while the local fixture shows the document reader with no menus. On grayscale edge maps, which measure frame boundaries while reducing the theme mismatch, the difference improves from 4.11% to 4.06%. The main pane boundaries then coincide at x=121 and x=366.

## Divider follow-up

The modern screenshot shows a light divider seam between panes. Browser renders its resize grip only on hover or keyboard focus, so the idle state leaves the measured x=121 and x=366 boundaries unchanged. The native idle seam crop (x114..127, y280..349) improved from 7.86% to 0.71% raw pixel mismatch; the adjacent 25×40 pixel crop improved 5.20% to 1.20%. Resizing the filter shifts Results and the object view together while the top bar continues to span the full width. It resizes Filters from 104 to 300 px through an invisible 8 px pointer hit zone without adding layout width, cleans up drag state on pointer cancel and lost capture, supports Left and Right arrow keys in 8 px steps, Home restores the measured 121 px default and End moves to the 300 px maximum. The separator exposes its orientation, value range and controlled panel to assistive technology. Results remains fixed at the measured 245 px because the reference does not show a second grip.

The newer [G-Cloud 15 Gotham service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) was also inspected. Its embedded screenshots cover Object Explorer, Chat, Inbox, Slides and other apps, but no newer Browser frame, so G-Cloud 14 object 81 remains the direct Browser target.

## Frame placement verification

An enlarged native image crop showed `All results` beginning at x=29, left of the filter divider at x=121. A trial CSS grid that placed the top bar only above Results and the object view was therefore reverted. The top bar correctly spans all panes; the screenshot's `Filters` heading starts at y=42 below it. The earlier placement claim was incorrect and is retained here as an explicit correction.

## Surface inventory

The direct reference contains one Browser screen and two menus in one captured state. This frame report owns outer geometry, pane backgrounds and dividers; the linked Browser state, detail and flow reports own control styling and behavior.

| Surface | Direct reference | Frame diff status |
| --- | --- | --- |
| Full default Browser frame | object 81 | Diffed at native 1171x615; grayscale edges 4.11% before, 4.06% after |
| Full-width `All results / Objects` top toolbar | object 81, y=1..31 | Measured and diffed with full frame; 32px height retained |
| Filters pane and divider grip | object 81, x=0..120 below y=32 | Width and divider position diffed; interactive resized state has no public target and is implementation-only |
| Results pane, toolbar and list frame | object 81, x=121..365 | Width, 29px toolbar including the separator and boundaries diffed with full frame |
| Object-view header and tabs | object 81, x=366..1170, y=32..99 | Height and outer boundaries diffed with full frame |
| Object-view content canvas | object 81, x=366..1170 below y=99 | Outer background and edge-to-edge placement diffed; cards belong to detail report |
| Overview outer columns | object 81, left x=385..766, separator x=767..775, right x=776..1158 | Local columns changed from 411.43/374.06 px with 10 px gap and 10 px top inset to equal 388.5 px columns with 8 px gap and 8 px top inset; reference lanes are 382/383 px with 9 px separator |
| Bulk Actions menu | object 81, open | Out of frame scope; state report records its menu-surface pixel diff |
| Result context menu | object 81, open | Out of frame scope; state and flow reports record styling and live commands |
| Filter type picker, sort menu, artifact Actions menu | not shown directly | No defensible footage diff; audited by state agent without a parity claim |
| Overview, Document, Links and Tags tabs | only Overview shown | Overview frame diffed; other tabs reuse the identical header/canvas frame and have no public target |
| New document dialog | not shown | No defensible footage diff; state agent covers pending, failure and retry behavior |
| Empty, loading, no-match and error panes | not shown | No defensible footage diff; state report covers each functional state |
| Selection/tagging popover and linked-object search | legacy video only | Out of frame scope; detail and flow reports compare the legacy interaction where visible |
| Narrow viewport and resized Filters pane | not shown | No public target; verified for containment only, not counted as matching |

### Native subregion diffs

Object 81 and both Chromium captures were compared at 1171x615, cropping off the local global app bar. Pixelmatch used threshold 0.1. The edge pass used grayscale FFmpeg `edgedetect` with low 0.08 and high 0.2 before pixelmatch. These are independent fixed-coordinate crops, not estimates derived from the full-frame score. The before column is the current 42 px header; the trial column is a 40 px header. The trial aligned one boundary but worsened the header edge score, so it was reverted. The retained after values equal the baseline.

| Region (x, y, width, height) | Raw before → trial → retained | Edges before → trial → retained |
| --- | --- | --- |
| Full frame (0, 0, 1171, 615) | 88.28% → 88.30% → 88.28% | 4.09% → 4.09% → 4.09% |
| Top toolbar (0, 0, 1171, 32) | 95.76% → 95.76% → 95.76% | 5.47% → 5.47% → 5.47% |
| Filters (0, 32, 121, 583) | 95.43% → 95.43% → 95.43% | 3.48% → 3.48% → 3.48% |
| Divider region (114, 230, 14, 140) | 99.59% → 99.59% → 99.59% | 1.43% → 1.43% → 1.43% |
| Results toolbar (121, 32, 245, 28) | 90.87% → 90.87% → 90.87% | 9.07% → 9.07% → 9.07% |
| Results list (121, 60, 245, 555) | 67.60% → 67.60% → 67.60% | 7.26% → 7.26% → 7.26% |
| Reader header and tabs (366, 32, 805, 67) | 95.19% → 95.14% → 95.19% | 2.87% → 2.93% → 2.87% |
| Reader canvas (366, 99, 805, 516) | 92.18% → 92.21% → 92.18% | 3.11% → 3.11% → 3.11% |

A subsequent Overview column correction changed the reader-canvas raw mismatch from 92.18% to 92.17% and its edge mismatch from 3.11% to 3.12%; the full-frame edge mismatch changed from 4.09% to 4.10%. The reference has 382 and 383 px lanes around a 9 px separator. The local lanes improve from 411.43 and 374.06 px around 10 px to equal 388.5 px around 8 px. A later light-palette capture changes the native full raw diff from 88.28% to 20.45% and a divider-seam correction to 20.38%. Native subregions (same reference/crop) move as follows: top toolbar 95.76%→10.15%, Filters 95.43%→21.87%, divider 99.59%→15.36% (the clean idle 14×70 seam crop is 7.86%→0.71%), Results toolbar 90.87%→36.81% before its later compact-typography follow-up, Results list 67.60%→52.81%, reader header 95.19%→9.82% and reader canvas 92.18%→11.66%. Clean background-only patches match: top toolbar x700,y4,300×19 100%→0%; filter x50,y380,50×180 100%→0%; canvas edge x1160,y400,10×100 100%→0%. The source shows bulk and row Actions menus open, while these frame comparisons use the default local view. That affects the Results crops in addition to the different data and palette. The separate menu measurements belong to the state and flow audits. Surfaces marked `not shown` cannot be honestly pixelmatched; none is claimed as visual parity.

## Strict toolbar follow-up

The native full-width toolbar crop (1171×32) improved from 10.15% to 6.50% after reducing toolbar gaps, using 12 px title and 11 px count text, and matching the one-pixel top rule. The content region x0..359 improved from 17.86% to 12.87%. A four-pixel rule trial worsened full-toolbar mismatch to 16.01%, so it was rejected. A later registered capture enlarged the crop to 1171×36 and confirmed the native separator at y=33, two pixels below the 32 px toolbar box. In the same-document trial the expanded 1171×36 crop improves from 6.716% to 3.219%, Filters from 21.12% to 20.95%, the Results toolbar from 32.39% to 29.30% and the full frame from 19.040% to 18.835%. The trial also painted a light rule under the Filters heading; that rule alone showed no change in either the heading or seam score at threshold 0.1 and was not retained. A fresh capture with only the toolbar separator change measures 3.45% on the standard 1171×32 toolbar crop and 18.84% on the full frame. Its generated document and count differ from the earlier fixture, so compare the paired trial values rather than subtracting whole-frame percentages across fixtures. A 34 px toolbar trial scored 18.97% full and was rejected because it displaced the pane content. The local title is `Documents` and the public object-profile title is `Objects`, with different result counts. Those are intentional data/semantic differences, not missing styling. The full frame remains above the strict gate.

## Strict reader-header follow-up

On the actual light Browser fixture, the reader header and tabs crop at x=366, y=32, 805×67 improves from 9.82% to 8.41% with the 42 px minimum reduced to 38 px. A registered Chromium sweep tested 38, 39, 40, 41, 42 and 44 px; both 38 and 39 were best at 8.41%. The reader canvas improves 11.66%→11.57% and full frame 20.19%→20.03%. The reference shows an object profile with a photo and different title, while the local document fixture has a document icon and title. This is not 1:1.

## Results toolbar follow-up

The native Results toolbar at x=121, y=32, 245×28 is partly covered by the open bulk menu in the public source. On the actual Browser fixture, its raw mismatch improves 36.81%→32.39% after using 11 px text, 6 px horizontal padding and no inter-control gap. A 10 px trial scored 31.52% but was rejected because the reference OCR's visible text reaches 10–11 px and shrinking further harms readability. The toolbar remains above the strict gate because the reference menu overlaps its right side and the local actions differ. The full-frame score after this density change was 19.89%, versus 19.94% before it, at the same native 1171×615 crop. The later top-separator correction improves the same toolbar crop from 32.39% to 29.30% and the registered current full frame to 18.84%.

## Reader outer gutter follow-up

The official object profile has a gray margin around the white reader content. A controlled Chromium sweep at the native viewport tested 0, 4, 6, 8 and 10 px top/side gutters without an added border. The 6 px gutter best reduces the reader-header crop 8.41%→7.07%, the whole reader 11.21%→11.07%, and the full-frame crop 20.03%→19.94%. A 10 px gutter with a border and radius worsened the whole reader crop to 11.37% and was rejected. A later registered sweep after the top-rule change evaluated the native reader's outer edges independently. With only the top gutter changed from 6 to 7 px, the full-width 805×14 top edge at x366,y32 improves 0.240%→0.009%, the reader header 6.992%→6.912%, the reader 9.691%→9.660%, and the full frame 18.715%→18.695%. The side gutter remains 6 px. An 8 px top gutter worsens the reader to 9.992%; adding a one-pixel reader frame border raises left-edge mismatch 6.275%→7.797% and right-edge mismatch 1.914%→6.951%. Both were rejected. A final one-sided sweep also rejected left gutters of 5, 7, 8 and 9 px: the native 24×583 left-edge crop scores 6.890%, 6.346%, 6.782% and 6.911% versus the retained 6.261%. A left border scores 6.354%, and two shadow variants do not change the raster. A 7 px right gutter improves the already-under-2% right edge only 1.896%→1.824% while moving the aligned reader, so it was also rejected. The reader still differs semantically from the reference's object profile.

## Generated-object Properties trial

The reference Overview shows an object Properties card, whereas Browser currently shows a document. A bounded experiment fetched structured properties through the existing ontology API for a generated source object and preserved its Document tab. The actual source-object fixture did not match the reference's object or property schema: at native size the left card crop worsened 12.40%→13.89%, the reader worsened 10.16%→10.75%, and the full frame worsened 19.35%→19.76%. The Properties experiment was reverted rather than claiming a visual improvement or adding a new renderer outside the assigned frame scope. It did not reuse reference names or image assets. A matching object-profile model and comparable data remain necessary before assessing that structural change fairly.

## Renewed public image search

Renewed exact-feature image queries produced an official Europa `Browser in browser map view` asset, at `https://www.palantir.com/assets/xrfr7uokpv1b/4qybiLQUeeCmeWnGlClyel/db470435ed7680de21c77d304cedb1b9/Group_31_copy.png`. Despite that caption, the 1546×1081 image shows the map workspace, Map layers and a Locations of interest tab, not the document reader. A public software-catalog screenshot likewise showed the map, not Browser. Neither was treated as equivalent footage or used to claim a matching percentage. Other results were 2019-era user-guide captures or unrelated Foundry documentation, so they do not establish a modern document-reader target. The official 34-second [Europa introduction](https://videos.ctfassets.net/xrfr7uokpv1b/3Q4FOvYSnUEFn2lTLInAET/927e41a956e32ec3ea33030d2b742f7f/Gotham_Intro_Long_220519_A.mp4) was reviewed at 1080p as the fourth video: it shows titles, product graphics and an oblique Graph sequence around 00:25–00:32, but no document reader or Browser interaction.

## Overview lane placement at native size

Rechecked the G-Cloud 14 page 6 screenshot (image 81) against the production Browser bundle at 1171×647 in Chromium, excluding the separate 32 px shell. The local server requires authentication, so the comparison used the existing flow fixture's unauthenticated route responses, `Supplier review` document and bundled Source Sans fonts. Both captures used the same fixture with Overview selected. No reference content was inserted into the local document.

The left and right lanes previously started at x=382 and x=772.5, with the right lane ending at x=1155. The reference card edges start near x=385 and x=776 and end at x=1159. With 13 px leading and 6 px trailing padding inside the Overview pane and a 9 px gap, Chromium measures x=385 and x=776.5, ending at x=1159. Both lanes remain flexible and equal in width. The document, links and tags panes retain their original padding.

| Native region | Pixelmatch before | After |
| --- | ---: | ---: |
| Whole 1171×615 frame | 17.79% | 17.76% |
| Reader canvas, 805×516 | 10.65% | 10.60% |
| Reader header, 805×67 | 6.78% | 6.78% |
| Toolbar including separator, 1171×36 | 3.15% | 3.15% |
| Filters / idle divider | 11.14% / 0.00% | 11.14% / 0.00% |
| Results toolbar / list | 29.68% / 50.80% | 29.68% / 50.80% |

The paired canvas diff and overlay show aligned columns, not matching cards: the public Overview shows a property sheet and populated links; the fixture shows a short document and annotations. Reducing the tab line height from 26 to 20 px moved the canvas closer to the public top boundary but worsened its diff from 10.60% to 10.69%. A 24 px trial scored 10.55% while still missing that boundary. Neither trial was retained as evidence of a matching tab strip. A document-reader reference with the same tabs and a populated results pane would separate remaining frame differences from those content differences.

## Results toolbar separator registration

A renewed native pixel-row inspection found a light horizontal separator at y=60, both beneath Filters and beneath the unobscured left side of the Results toolbar. The local Results border occupied y=59 and used the darker shared divider color. The previous 28 px toolbar measurement excluded the native border row. A 29 px border box now puts the bottom rule at y=60. Its color is `#e7e7e7`, sampled from the native unobscured Filters segment. The Filters heading uses an equally light full-width shadow without shifting its control content or the field layout. Its negative inline margins compensate for the pane padding.

The same production-font document fixture, native 1171×615 crop and threshold 0.1 produce these paired values:

| Region | Before | Retained |
| --- | ---: | ---: |
| Full frame | 17.76% | 17.72% |
| Results toolbar (121,32,245,28), fixed existing comparator crop | 29.68% | 26.15% |
| Results list | 50.80% | 50.74% |
| Unobscured rule strip (0,58,195,4) | 9.87% | 0.51% |
| Rule rows (0,59,195,2) | 19.23% | 0.00% |

At the stricter threshold 0.02, the four-pixel strip improves 44.10%→11.28%; the Filters-only 121×4 portion improves 25.00%→0.21%. A gray Results toolbar background trial yielded only 29.68%→29.56% and worsened the clean rule-strip score, so it was rejected. The toolbar remains white. Open-menu and data differences remain unaddressed by this frame correction. Ten focused tests pass with 80 runner assertions; Biome reports the same two pre-existing specificity warnings.

### Toolbar frame with bulk Actions open

The open-menu state was also captured at native scale with the same local document fixture. Chromium clicked the actual Results toolbar Actions button, moved the pointer outside the menu, waited for the popover to settle, and used Escape to close it between captures. This branch's menu box is x=200, y=73 in the shell-excluded crop, 159×185 px in both captures. This is the frame branch before the states agent's separate menu changes, not a comparison of that agent's menu implementation.

| Fixed native region with Actions open | Previous toolbar frame | Retained toolbar frame |
| --- | ---: | ---: |
| Full frame | 14.54% | 14.50% |
| Results toolbar | 29.84% | 26.40% |
| Unobscured pane toolbar seam | 9.87% | 0.51% |
| Results list | 33.73% | 33.70% |
| Reader header / canvas | 6.76% / 10.60% | 6.76% / 10.60% |

The unchanged menu box isolates the frame-only effect. Opening bulk Actions explains some of the difference between the native list and the closed local list (retained 50.74% closed vs 33.70% open). It does not reproduce the reference's lower result commands or object data, and it does not warrant changing popover placement to improve the frame score.

## Top toolbar back-action placement trial

A later mounted pass isolated the identical `All results` label rather than conflating it with the differing title and count. Native dark-ink columns span approximately x=15..22 for the arrow and x=29..66 for the label. The local arrow spans x=11..24, the label begins at x=34 and the separator is at x=90 rather than the native seam near x=77. Production Blueprint contributes an 8 px right margin to the icon in addition to the toolbar spacing.

A controlled 10 px icon, 4 px icon margin and 10 px label trial moves the separator to x=78 and reduces the fixed 86×32 left-action crop from 10.974% to 8.321%; full toolbar 3.360%→3.106%, full frame 17.720%→17.706%. An 11 px label gives 9.520% on the same left crop. These changes were not retained: they do not establish the native label baseline or icon glyph, the control remains above 8%, and shrinking another shared toolbar label for a small overall score would overfit the screenshot. One-pixel top-separator recoloring and shadows produced no change at threshold 0.1 and were also rejected. The current toolbar dimensions and control styling remain unchanged by this trial.

## Dialog frame containment check

The actual New document dialog was opened and closed through the bundled Browser at widths 1171, 480, 320 and 240 px with a 480 px height. Its measured widths are 500, 480, 320 and 240 px respectively, without internal horizontal overflow, and Create stays within the visible right edge. At 320×240, Blueprint's overlay is 240 px tall with 317 px scrollable content; scrolling Create into view moves its y coordinate from 247 to 170 and keeps its entire 30 px button visible. The existing overlay scroll mechanism works, so no dialog layout override was added. The public sources show no modern Browser dialog; this check has N/A visual before/after values and is not counted toward matching.

The bulk Actions menu's New list and Add to list dialogs were also opened with the real menu commands. At viewport widths of 1171, 320 and 240 px, each measured 500, 320 and 240 px respectively, with equal client and scroll widths. Both kept Cancel reachable. Neither needs the Delete dialog's title-wrapping rule; no public reference supports a pixel score for either.

The Delete document confirmation behaved differently with an unbroken document title. In a 320 px viewport, a 255-character title made the dialog 500 px wide and the text 1530 px wide inside its 468 px paragraph. A Delete-only width cap and wrapping at word boundaries or anywhere in unbroken strings now keep the dialog 320 px wide, with both visible and scroll widths of the paragraph at 288 px. At 1171 px the dialog remains 500 px wide and the paragraph 468 px wide without overflow. `server/test/gotham-browser-delete-frame.test.ts` opens and cancels the actual long-title confirmation at both widths and checks that its full text survives. Public Delete confirmation pixels are unavailable: N/A before and after, not visual parity.

## Results outer divider retest

The native Results list shows both open command groups, four heterogeneous object rows and content unlike the local document fixture. Its full 245×555 crop is therefore not an independent frame-background measurement. A fresh Chromium sweep isolated the clean lower right pane edge at (361,440), 8×100: the retained border scores 0.250% at threshold 0.1. A lighter `#ebebeb` trial gives the same 0.250% while reducing a stricter 0.02 score from 62.00% to 49.50%; `#dcdcdc` also gives 0.250% and does not improve the strict clean-edge score. The change is under one pixel per row and is not supported at the comparator threshold, so both color trials were rejected. The full-height edge contains the menu and content, so its 28.81% baseline cannot justify recoloring the frame; no source-data-specific pixels were copied.

Additional exact-label public image searches for `Gotham Browser Sort by relevance`, `document tagging DevCon walkthrough`, and `Gotham object browser search results` found no results. The public image 81 remains the only directly comparable three-pane frame.

## Reader tab-strip registration retest

A native-width sweep tested tab line heights from 18 to 26 px. The retained 26 px line height measures reader header 6.782%, canvas 10.598% and full frame 17.720%. A 20 px line height plus 5 px Overview top padding gives 6.840%, 10.420% and 17.621%. It is not retained: the reader-header crop worsens, it shifts every tab label and control, and the proxy canvas gain comes largely from moving unlike cards and object data. At a clean x=850 scanline the baseline tab/canvas boundary at y=104 differs from the native compressed boundary by two pixels, while the 20 px trial moves its rule to y=98 and misaligns the card edge. Line heights 22, 24 and 25 score 17.757%, 17.689% and 17.690% full respectively, but none fixes the native header or reaches parity. This confirms the earlier rejected tab trial with production fonts and a boundary scan rather than treating the object-profile content as frame evidence.

## Top toolbar fill retest

A fresh production-font capture confirms 0.00% mismatch for the text-free 300×32 fill crop at (700,0), at thresholds 0.1 and 0.02. The 500×5 separator crop at (500,31) measures 0.00% at 0.1 and 0.08% at 0.02. Adding a light one-pixel shadow after the separator moves the strict crop to 0.00%, but the larger toolbar crop changes only 3.150%→3.108% and the full frame 17.720%→17.713%. The row sampled for the shadow also contains the start of the underlying pane, so this trial was not retained as a toolbar change. These clean strips verify the background and rule, not the full toolbar.

## Back-action glyph retest

The enlarged native `All results` crop suggests a circled arrow rather than the local plain arrow. The first diagnostic manually approximated that glyph and is not reliable evidence of the shipped icon. A second pass used the actual Blueprint `circle-arrow-left` path, production fonts and registered native crops. With an 8 px glyph and 10 px label, the 18×18 icon area improves 22.531%→13.272% and the full 86×32 action area 10.974%→9.339%. At 10 px and 12 px glyph sizes the same icon area remains above 22%. A smaller-label sweep from 9 to 10 px does not improve the action below 9%. No runtime glyph or spacing change was retained because the remaining mismatch and tiny icon size do not establish a defensible native control. The earlier toolbar positioning trials remain diagnostic only.

## Narrow reader frame polish

At 1171, 768, 640 and 320 px, a document with 120 linked annotations exposed two frame defects. The 28×28 reader avatar was shrinking to 20×28 under header flex pressure, even at native width. A nonshrinking flex basis keeps it 28×28 at all four widths without changing the reference-width box size. At 640 and 320, the tab list previously had 344 px scroll width in a 308 px header, with the last tab extending beyond its clipping edge. The tab strip now scrolls horizontally while keeping each tab at its natural width; keyboard and pointer selection of Tags and Overview remain available. Mounted tests use the actual Browser, production Blueprint/Gotham CSS and 120 annotation counts; the legacy state fails with a 20×28 avatar and an unscrollable 344 px list. The native 1171×615 frame has no 120-count tab state, so before/after visual values for narrow widths are N/A; the clean reference-width frame areas remain unchanged.

## Frame-owned public regions under two percent

The whole image remains a cross-state proxy rather than a frame-only target: it includes an object profile, reference-specific objects and two command groups that the document fixture cannot reproduce without copying reference content. The fixed crops that isolate this report's owned frame primitives are all under the strict two-percent threshold:

| Public frame primitive | Registered crop | Retained mismatch |
| --- | --- | ---: |
| Top toolbar neutral fill | (700,0,300,32) | 0.00% |
| Top toolbar lower rule | (500,31,500,5) | 0.00% at threshold 0.1, 0.08% at 0.02 |
| Filters/Results lower seam | (0,58,195,4) | 0.51% |
| Idle Filters divider | (114,280,14,70) | 0.00% |
| Results outer edge | (361,440,8,100) | 0.25% |
| Reader top gutter/edge | (366,32,805,14) | 0.01% |
| Reader right edge | right-edge sweep recorded above | 1.90% |

The full toolbar, Results list, reader header and canvas crops include labels, menus, cards or objects and therefore remain content/detail diagnostics rather than independent frame primitives. Their residuals are still reported, not hidden or recategorized as evidence-limited. The supported frame geometry itself meets the strict threshold.

## Evidence-limited completion

Following the operator's evidence rule, the remaining unshown frame states are complete as evidence-limited. Renewed Browser/document-reader searches and the independent Browser detail audit found no verified modern reader beyond image objects 81/82; an indexed 2013 prototype was not retrievable, a G-Cloud 13 PDF returned 403, the official Workshop PDF annotation screenshot is another product and the official Europa `Browser in browser map view` asset is a map. The unshown dialogs, inactive tabs, responsive sizes and async frames use the existing Blueprint layout conventions, with mounted containment checks recorded above. They are not claimed as pixel-identical product states. Image 81's supported frame portions retain their explicit measurements, including the 0.51% toolbar seam.

## Remaining gaps

The modern screenshot does not expose responsive breakpoints or the resize limits. At a narrow 320 px viewport, Filters and Results previously consumed all available width and the reader was unreachable under the root's hidden overflow. The workspace now scrolls horizontally whenever the panes exceed the viewport and keeps at least a 320 px reader, including after widening Filters to its 300 px limit; Chromium verified that minimum width and clicked a reader control at 320 px. A later actual-page sweep at 320, 240 and 200 px found the top result count wrapping to 42 px and overflowing the fixed 32 px bar. The toolbar now keeps its title and count on one line, ellipsizes both before shrinking either action, and keeps New document visible and clickable down to 200 px. A mounted Chromium regression repeats those three widths with a five-digit count and asserts the 32 px height, no horizontal overflow and reachable action. This is a local containment fix, not a visual match, because there is no public narrow reference. The divider limits preserve usable controls at the narrow end and keep enough room for the object view at the wide end. No public image shows Document, Links or Tags as the active tab, the New document dialog, the filter type picker, the sort menu, or empty/loading/error panes. Those surfaces are functional and tested by the corresponding Browser agents but remain without public pixel targets.

## Round 22 verification

The G-Cloud 14 page 6 image (object 81) is still the only public three-pane Browser frame. Renewed `yt-dlp` searches for Gotham Browser document reader, object browser walkthrough and Browser tutorial returned only Foundry and Ontology videos plus the legacy Gotham defense video already covered above. The public Gotham documentation URLs return a not-found page. Other agents on the gotham-browser topic reported the same absence of any second modern Browser frame.

A fresh production-CSS Chromium capture at 1171x615 with eight documents measured the panes at the documented geometry: top bar 1171x32, Filters x0 w121, Results x121 w245 with a 29 px toolbar, reader view x366 w805. The comparator against image 81 at threshold 0.1 gave:

| Region | Mismatch |
| --- | ---: |
| Full frame | 19.49% |
| Top toolbar / with separator | 3.63% / 3.40% |
| Toolbar fill | 0.00% |
| Filters | 11.42% |
| Idle divider | 0.71% |
| Results toolbar / list | 26.37% / 53.31% |
| Pane toolbar seam | 0.51% |
| Results outer edge | 0.75% |
| Reader header / top edge / canvas | 7.85% / 0.01% / 12.61% |

The frame-owned primitives (fill, seam, divider, outer edge, reader top edge) stay under 2%. The remaining mismatch comes from the object profile content, the two open menus and the list rows in the reference, which a document reader fixture cannot reproduce. A row band scan of the Filters pane shows differences only in the top 250 px, where the labels and fields sit, and none below. No frame CSS change was made. The three frame suites pass (9 tests, 96 assertions).

### Round 22 height containment and site imagery

A production-CSS Chromium fixture with 80 documents of long bodies was resized to 1171 by 615, 300 and 200 px. The Browser root, filters, view and reader frame always end exactly at the viewport bottom, the page never scrolls, and the results list (6170 px of content) and reader pane (2940 px) scroll inside their panes. The Filters pane scrolls internally at 200 px (194 px content in 168 px). No frame change was needed. This is a containment check with no public target, so it has no pixel value.

The official Gotham product page at `https://www.palantir.com/platforms/gotham/` was also reviewed. Its images (map hero, network graph, launchpad) show other Gotham apps, not Browser or a document reader, so none is a frame target.

### Round 22 archive sweep

The archive.org `palantir-papers` collection was swept for other Gotham captures. The G-Cloud 12 service definitions (2022-05-18, two copies) contain six screenshots: Graph with a histogram helper, object cards and a Graph canvas, none showing Browser. The G-Cloud 13/14 (2024-05 and 2024-11) service definition copies with Foundry sections hold Foundry screenshots only. The 2020 service definitions have no embedded images. `Gotham_AI-Enabled_Operations_White_Paper.pdf` holds stock photos and logos, and `Palantir_Target_Workbench` is a separate workbench product. `PALANTIR-Guide.pdf` belongs to an unrelated EU project of the same name. No second Browser frame exists, so image 81 stays the only target and no frame value changed.

### Round 22 combined narrow-width and divider check

Combining the two previously separate checks, the Filters divider was set to its 300 px maximum with End, then the viewport was shrunk to 640x240 and 320x200. The reader view stays at its 320 px minimum width, the column group scrolls horizontally (865 px content in a 320 or 640 px client width) instead of compressing the reader further, and the top bar stays 1171/640/320 px wide with no vertical overflow. This matches the already-documented minimum-width behavior; no further change was needed.

### Round 22 Overview lane stacking at narrow widths

Walking all four tabs at 1171, 640 and 320 px showed one real overflow: at 640 and 320 px the two Overview lanes were squeezed into the 308 px reader pane, and the pane scrolled horizontally (scrollWidth 312 in 308, the lane row 299 in 289) because card and note content could not shrink below their minimum width. Document, Links and Tags were clean. The pane is now a container, and below 420 px of pane width the lanes stack in one column. At the native 1171 px view the lanes are unchanged and still start at x=385 and x=777, so the native comparison values above do not move. `server/test/gotham-browser-delete-frame.test.ts` checks at 1171, 768, 640 and 320 px that the pane never overflows horizontally, that the lanes sit side by side with the native x positions at 1171 px and stack below it at the narrow widths; it fails on the previous CSS. There is no public narrow reference, so this is containment only and not a visual match.

### Round 22 G-Cloud 15 platform listings

The G-Cloud 15 `Palantir Platform` listings (Public Sector Operations 537897689861072, Analytics and Business Intelligence 353098750768379, Enterprise Resource Management 890075384312250, AI, Application Development and Data Management) all link the same service definition PDF from 2026-01-29. Its embedded screenshots are 964x783, 1086x808, 1203x663, 1203x625, 703x419 and two 1203x616 images. They show a Gaia map with filter panels, Graph and ontology object views, and an Explorer-style table helper. None shows the Browser Filters, Results and reader panes, so image 81 remains the only Browser target. The PwC reseller listing has one logo image.

### Frame status at the end of round 22

| Surface | Public frame | Status |
| --- | --- | --- |
| Frame primitives in image 81 (toolbar fill and rule, Filters/Results seam, idle divider, Results outer edge, reader top and right edges) | image 81 | 0.00% to 1.90%, under 2% |
| Full frame, full toolbar, Filters, Results toolbar and list, reader header and canvas | image 81 | 3.40% to 53.31%. Each crop contains the reference's object-profile content, labels or its two open menus, which differ from the document fixture, so these numbers measure content and not frame geometry. Not certified as 1:1. |
| Document, Links and Tags tabs, dialogs, narrow and short viewports, resized Filters | none | Evidence-limited. They reuse the measured frame and Blueprint dialog conventions, and the mounted containment checks pass, including the round 22 Overview lane stacking |

### Round 22 bulk Actions popover at 320 px

With the Results toolbar Actions menu open at 320x480, Blueprint's popover ends at x=320.87, so the document scrolls 1 px sideways (scrollWidth 321). The popover styling lives in `browser-states.css` and its placement props in `browser.tsx`, both owned by the states and flows agents, and no public frame shows the menu at that width. It is recorded here as a sub-pixel containment observation and left unchanged.

### Round 22 Results toolbar row registration

A luminance row scan of image 81 across the Results toolbar (x125..359) finds the toolbar text ink at y=43..51, centred near y=47 inside the 29 px band from y=32 to the y=60 separator. The local 29 px toolbar centres its controls at y=46 or 47, so the toolbar row is registered within one pixel. A column scan at x=200, 230 and 260 and a row scan at y=100 put the dark open bulk menu at top-left x=198, y=67, with y=66 an anti-aliased edge (luminance 162). That agrees with the states agent's measurement. An earlier draft of this note said the menu began at y=60. That was wrong: y=60 is the light toolbar separator (luminance about 228), and the band from y=61 to 65 is still light toolbar background. The 6 px gap from our standalone menu at y=73 comes from the Blueprint popover offset and arrow, which the states agent owns; the toolbar frame itself needs no change. The overflow check from earlier this round was repeated at 1171, 768, 640 and 320 px with a 480-character title and ten long annotation authors, and the reader pane and frame never overflow. New YouTube searches for Browser document demos returned only Foundry and Ontology tutorials.

### Round 22 bulk Actions popover at 320 px, rechecked

After the states agent's bulk-only Popper offset change, the open Results Actions menu measures x=199, y=67 at 1171 and 640 px and x=160 at 320 px, with its right edge at exactly 320 and the document scrollWidth equal to the 320 px viewport. The 0.87 px overhang recorded earlier no longer reproduces, and the y=67 top matches image 81's menu anchor.

### Round 22 pane background sampling

Flat regions of image 81 were averaged to check the frame palette independently of the registered edge crops. The top toolbar fill at (700,8) 200x16 averages rgb(238,239,243), exactly `--gx-br-bar: #eeeff3`. The Filters pane at (20,420) 80x120 and single points in the Results pane and list area sample pure white, matching `--gx-br-panel: #ffffff`. The reader canvas edge at (1162,420) 8x100 averages rgb(236,235,240) against our `--gx-br-canvas: #eeeff3`, a two to four unit difference that is within JPEG chroma noise for a flat area and already covered by the 0.01% reader top edge and 0.25% Results outer edge crops. The Results lower background averages rgb(240,240,239), also white within noise. No palette change is justified.

### Round 22 open bulk menu box

With the Results Actions menu open at the native 1171x615 size, a luminance scan along y=100 from the menu's left edge at x=198 finds the dark menu body ending at x=358 in image 81 and x=359 in our render, a 161 versus 162 px run that is one pixel apart and within JPEG edge blur of the 160 px body. The top edge is y=67 in both. A vertical scan for the bottom edge was not usable because dark result-row text sits in the same column, so the menu height is left to the states agent's 160x184 comparison.

### Round 22 state-matched open-menu comparison

Image 81 has its bulk Actions menu open, so the honest whole-frame comparison opens the same menu locally. After the states agent's popover offset change, a paired capture at the native 1171x615 size with ten results gives:

| Region | Closed local menu | Open local menu |
| --- | ---: | ---: |
| Full frame | 18.88% | 15.73% |
| Top toolbar | 3.72% | 3.72% |
| Toolbar fill | 0.00% | 0.00% |
| Filters | 11.33% | 11.33% |
| Idle divider | 0.71% | 0.71% |
| Results toolbar | 26.37% | 26.75% |
| Filters/Results seam | 0.51% | 0.51% |
| Results list | 53.23% | 36.53% |
| Results outer edge | 0.75% | 0.75% |
| Reader header | 7.88% | 7.85% |
| Reader top edge | 0.01% | 0.01% |
| Reader canvas | 11.58% | 11.59% |

Matching the menu state cuts the full frame from 18.88% to 15.73% and the Results list from 53.23% to 36.53%, confirming that most of the earlier list residual was the missing open menu rather than frame geometry. The frame-owned primitives are unchanged. An enlarged Filters comparison shows the remaining 11.33% is control content: the reference shows a type picker with a selected chip and a different field set, while the local pane shows Keyword with its operator select and an empty tag input. Those controls belong to the detail and state reports; the pane's own width, header, background and border are already registered under two percent.

### Round 22 Results toolbar ink registration with the menu open

A row-and-column ink scan of the Results toolbar (x121..366, y33..60) with the bulk menu open in both images shows ink rows 43-50 in image 81 and 42-54 locally; both sit inside the 29 px toolbar band and the one-row difference is the local checkbox icon's taller glyph box, not a frame offset. The ink column runs differ in count and position because the label, result count and selected-type text differ between the reference's object profile and the local document fixture; this is label content, owned by the detail and states reports, not toolbar frame geometry. No frame change.

### Round 22 renewed search, final

A fresh search for Browser/document-reader screenshots returned the Vice ALPR manual (legacy Gotham map search, already distinct from the modern Browser reader) and a palantir.com Object Explorer docs page that 404s like the Browser docs page. No new direct Browser frame reference exists beyond image 81.

### Round 22 Filters frame with a selected type chip

After the states agent's selected-type input sizing change, a Document chip was added through the Filters tag input at the native 1171x615 size. The Filters pane stays 121 px wide with equal client and scroll widths (120 px), and Results still starts at x=121 and is 245 px wide, so the chip and its compact input stay inside the pane frame.

### Round 22 reader frame gutter correction

The comparator's threshold 0.1 masked a real gutter mismatch because the gray `#eeeff3` canvas and the white reader frame differ by only about 18 luminance units. At threshold 0.02 the reader top edge read 28.58% and the left edge 46.64%, against 0.009% and 4.32% at 0.1. A row-and-column scan of image 81 found the white reader frame starting at y=42 and x=378, a 10 px top gutter and 12 px left gutter from the x=366 pane edge, while the shipped `.gx-br-view` padding gave y=39 and x=372 (7 px top, 6 px left). The right edge was already correct at x=1164.

`.gx-br-view` padding is now `10px 6px 0 12px` and the Overview pane's `padding-inline` is `7px 6px`, keeping the tested Overview lanes at x=385/767.5 and x=776.5/1159. After the change the reader top, left and right edges and the header/card row spans (y=60 at x378..1164, y=200 card lane at x385..1157) match image 81 exactly; the strict threshold-0.02 reader-header crop improves from 19.12% to 15.62% and the full frame from 54.12% to 53.74%. `server/test/gotham-browser-frame.test.ts` and `server/test/gotham-browser-divider.test.ts` were updated to the new padding values and lane coordinates. The remaining header offset is the avatar glyph: image 81 shows an object photo, the local fixture a document icon, a content difference already covered by the existing 28×28 avatar sizing.

### Round 22 strict-threshold edge audit and tab strip boundary

Every frame primitive was rescored at threshold 0.02 as well as 0.1 against image 81, since the earlier gutter mismatch had hidden behind 0.1. Toolbar fill is 0.00% at both thresholds, the toolbar rule 0.00% / 0.05%, the Filters lower background 1.54% / 3.63%, the idle divider 0.71% / 0.71% and the Filters/Results seam 0.51% / 11.28%. The Results outer edge reads 0.75% at 0.1 and 62.00% at 0.02, the same separation the earlier `#ebebeb` and `#dcdcdc` trials found: the one-pixel rule differs from the compressed reference by a few luminance units, which is JPEG noise, not a geometry error. The three reader edges after the gutter correction read 0.00% / 14.37% (top), 4.21% / 44.79% (left) and 2.04% / 45.23% (right); their strict values are dominated by the 18-unit step between the gray canvas and the white frame under JPEG ringing.

The tab strip's lower boundary is the one remaining frame offset: on the column x=1000 the gray canvas begins at y=96 in image 81 and y=107 locally, with native header title ink ending at y=74 against y=76 locally. A re-sweep of the tab line height with the corrected gutter moves the boundary to y=103, 101 and 99 for 22, 20 and 18 px but leaves the reader header crop at 8.31%, 8.29% and 8.21% against 8.11% at the retained 26 px, so it is not retained. This confirms the earlier tab registration retest: the tab labels, header title and avatar differ between the reference's object profile and the document fixture, so a single height change cannot register all three offsets at once.

## Round 23 reader seam registration

Re-extracted image 81 from the same public G-Cloud 14 PDF and repeated Browser/document-reader video searches. Results were the previously reviewed legacy defense and Europa clips or unrelated Foundry material, not an additional modern reader. No new videos were downloaded. The local server ran on port 8916 against the assigned isolated database. Its workspace and asset routes require authentication, so the Chromium capture used the current production main bundle, Blueprint styles and bundled Source Sans 400/600/700 faces with intercepted fixture responses on that localhost origin. This verifies rendering and interactions, not backend persistence.

The previous single-variable tab-height trials missed a combined frame error: the header's unbounded title-stack line heights and 30 px action minimum made its nominal 38 px minimum render at 39.421875 px. The reader tab border was consequently at y107 instead of the reference's y96–97 transition, and cards began at y116 instead of the native y104–106 edge. The difference is visible in clean blank strips, independently of object content.

The retained change uses a 34 px header, 15/13 px title/subtitle line heights, 24 px minimum header controls, and 6 px top/left header inset. The tab strip has 6 px inline padding, 20 px line height plus a one-pixel light rule, and the pane has a 7 px top inset. Native positions now measure header `(378,42,787,34)`, tabs `(378,76,787,21)`, pane `(378,97,787,518)`, and card lanes starting at y104 with unchanged x385 and x776.5. Font sizes, menu content, card styling, outer gutters and all pane widths are unchanged. Smaller tab-font trials and a frame-shadow trial were rejected; the latter worsened the strict top-edge crop from 14.37% to 21.35%.

Paired captures use the same ten synthetic supplier documents and links, at 1171×647 with the 32 px shell removed. Pixelmatch defaults to threshold 0.1; strict diagnostics use 0.02. Side-by-side, overlay and diff images were inspected without committing imagery.

| Region | Before | After |
| --- | ---: | ---: |
| Full frame, bulk Actions closed | 18.69% | 18.35% |
| Full frame, bulk Actions open | 15.52% | 15.19% |
| Reader header, closed | 7.97% | 6.58% |
| Reader header, threshold 0.02 | 15.99% | 14.51% |
| Reader canvas, closed | 11.47% | 11.07% |
| Reader canvas, threshold 0.02 | 53.52% | 53.21% |
| Tab seam `(650,92,480,12)` | 9.51% | 0.76% |
| Tab seam, threshold 0.02 | 51.63% | 10.50% |
| Tab and card inset `(650,92,480,18)` | 17.15% | 0.56% |
| Tab and card inset, threshold 0.02 | 67.13% | 18.13% |
| Toolbar / separator | 3.42% / 3.20% | 3.42% / 3.20% |
| Filters / idle divider | 11.16% / 0.00% | 11.16% / 0.00% |
| Results toolbar / list, open menu | 26.24% / 35.94% | 26.24% / 35.94% |
| Toolbar fill / pane seam / Results outer edge / reader top edge | 0.00% / 0.51% / 0.50% / 0.00% | unchanged |

The two seam crops are now registered in `scripts/apps/compare-browser-frame.ts` and checked with exact synthetic corner markers in its regression. Existing wider crops remain, so the narrow seam improvement does not conceal the remaining whole-reader mismatch. The direct modern reference still shows an object profile, different tabs, object rows, thumbnails and a second open command group. It is not 1:1. Unshown tabs, dialogs, narrow/short viewports and resized panes remain N/A rather than matched.

A mounted regression first failed on the old 39.421875 px header, then verified the actual header, tabs, canvas and lane top coordinates. The six-file frame, divider, delete-frame, comparator, reader-title and reader-actions-exit run passed 16 tests/165 assertions after adding the seam comparator checks. It preserves the existing 320 px responsive checks, populated tab scrolling, deletion-dialog containment, long-title ellipsis, action reachability and Escape/Tab behavior. Biome 2.3.6 passes the touched CSS and tests. Runtime correction: `16e819223`; comparator registration: `91efbe362`.

### Compact empty and failed reader

A full-shell mounted audit at 320×200 found the empty and failed reader's Blueprint non-ideal state centered around its available height even when its contents were taller: the icon extended above the pane and New document or Retry ended at y220, below the viewport. At 320×240 the action ended at y240. The direct reader non-ideal state now scrolls internally and uses safe centering, retaining ordinary centered placement when the content fits. Keyboard focus scrolls each recovery action into view; clicking New document opens its dialog and Retry actually repeats the failed read. The regression first failed on clipped content and now passes at 1171×647, 320×240, 320×200 and 320×160 for both states. No public compact or error frame exists, so visual before/after values are N/A, not parity. All four populated tabs remained horizontally contained at those short widths in the same full-shell audit.

The seven-file frame, comparator, divider, delete-frame, empty-frame, reader-title and reader-actions-exit run passed 17 tests/197 assertions using the slot limiter. Because shared PostgreSQL had exhausted its connection pool during a stalled checkpoint, this database-free run was launched from `/tmp` with absolute test paths, avoiding the repository's database preload. It does not verify persistence. Biome passes the changed CSS and regression. Fix: `bb4635c2f`.

### Narrow keyboard divider visibility

An independent read-only audit found that resizing the Filters divider by keyboard at 240 and 320 px pushed the focused separator outside `.gx-br-cols` without scrolling: pressing End widened Filters to 300 px while `scrollLeft` stayed 0, moving the grip off-screen to x300, and pressing Home after scrolling to the reader moved it off-screen to x-20. `web/gotham/browser-filter-divider.tsx` now scrolls `.gx-br-cols` after keyboard resizes whenever the separator retains focus, keeping the grip inside the horizontal viewport with a 4 px margin while leaving pointer dragging and desktop layout unchanged. `server/test/gotham-browser-divider.pw.mjs` first reproduced the off-screen failure at 240 px and now verifies End, ArrowLeft and Home containment at 240 and 320 px; the seven-file database-free frame suite passes 17 tests/197 assertions. No public resized-divider capture exists, so visual before/after values are N/A, not parity. Biome reports only the pre-existing `role="separator"` element warning on the unchanged separator `div`. Fix: `cf226a401`.

### Short-pane audit

A production-cascade Chromium fixture with 15 long documents at 1171×615, 640×200, 320×160 and 200×160 shows Filters, Results and the reader ending at the viewport bottom; long result lists and reader content scroll within their panes. The apparent three-pixel vertical toolbar scroll overflow comes from the intentionally positioned lower-rule pseudo-element, not a clipped control: every toolbar child remains inside the 32 px box. No frame change was warranted. Public short-viewport comparisons are unavailable, so visual before/after values are N/A.

### Compact dialog frame audit

The long-title Delete confirmation at 320×200 extended to y257 despite the viewport ending at y200. A Delete-only dialog height cap and scrollable body now keep its footer inside the frame and preserve the full title. The regression first reproduced y257, then verified both desktop 1171×615 and compact 320×200 containment (`71374fb8d`).

A second independent audit found New document at 320×160 had its frame ending at y128 but its footer at y149 and Create at y141. Header, padded body minimum and footer could not fit inside the existing 96 px height cap. With the states owner's approval, only below 180 px viewport height, the New document body drops its vertical padding and remains scrollable, keeping the existing header and footer inside the frame. The test retains 1171×615, 320×340 and 240×240 cases and adds 320×160, including draft body entry and Create containment (`d53fda6ea`).

New list, Add to list and Remove from list all ended at y205 in the 320×200 and 320×160 mounted checks. All three share one Browser list dialog, which now uses the same bounded frame and scrolling body as Delete, with reduced vertical body padding at heights up to 180 px. The New list regression loads the Browser stylesheet and verifies both the dialog and Create at 320×200 and 320×160, while preserving its pending-write, composition and draft checks. The combined list and Delete test run passed 5 tests and 76 assertions; Biome passed the three changed files (`ec76b5a11`).

The Add to dossier chooser also overflowed at 320×200 during a failed destination load: the dialog ended at y232. A Browser-dossier-only class applies the same compact cap and body scrolling without changing its request, retry, pending or focus handlers. The mounted 503 scenario checks the footer and frame at 1171×615, 320×200 and 320×160; combined Delete, list and New document regressions pass 7 tests/119 assertions (`191e117a4`). The flows owner approved the isolated class edit, and the pairwise merge-tree with that branch is clean.

These dialogs have no public same-state target; these are containment corrections with N/A before/after pixel comparisons. The final nine-file frame, comparator, divider, empty-frame, list-dialog, new-dialog, delete-frame, reader-title and reader-actions-exit run passes 20 tests/275 assertions. Biome passes the dialog CSS/tests. Pairwise merge-tree checks with Browser detail, states and flows were clean after these isolated dialog additions; no branch merge was made.

### Narrow toolbar separator

The native one-pixel divider between All results and the title was shrinking to a fractional 0.31 px at 200 px in the actual Browser. Preventing that decorative divider from flex-shrinking preserves its one-pixel width without changing reference-width layout or making the toolbar overflow at 320, 240 or 200 px. The narrow regression first failed on its fractional width, then passed alongside keyboard/pointer resize and creation reachability (3 tests/18 runner assertions). No public narrow toolbar target exists, so visual before/after values are N/A (`d6d2f57bb`).

### Compact menu audit

The production-cascade Reader Actions popover extended to y250 at 320×200 and 320×160, and Sort extended to y169/right x322 at 320×160. With the states owner's approval, their scoped menus now cap their height and scroll like the bulk menu. The mounted test exercises End and Home at both sizes, checks the focused option is inside the menu and viewport, and verifies Escape returns to the trigger. Existing sort and reader menu exit tests also pass (8 tests/89 assertions). Popover handlers and placement props are unchanged. No public compact popover frame exists, so the corresponding pixel comparisons remain N/A (`d047c038d`). The regression also checks both horizontal menu edges remain in the viewport (`50e642913`). An independent production full-shell audit at 320×200 and 320×160 checked these menus, all four Browser dialog types, the empty state and the keyboard divider and found no additional frame defect.

### Populated Type picker

With ten distinct document source types the Type picker was about 318 px tall at desktop size but extended above the viewport at 320×200 and 320×160 (top y−114 and y−156). The states-approved compact menu height cap and internal scrolling now apply to the Type picker as well (`5c258414d`). The mounted regression checks ten choices, visible End/Home focus and Escape return at 1171×615, 320×200 and 320×160. The existing toggle-remount and empty-focus regressions also pass (3 tests/29 assertions combined). Loading, empty and error rows and the focus-sentinel handlers are unchanged. No public same-state frame exists; pixelmatch remains N/A.

### Populated annotation object menu

Twelve object-search hits produced a 360 px menu whose top was y−160 at 320×200 and y−200 at 320×160. A Browser-only viewport height cap preserves the 360 px desktop maximum and lets the existing list scroll internally (`14d089c8c`). The regression first failed in the compact case, then verified ArrowUp/ArrowDown keep the selected first/last hit inside the viewport and menu at 1171×615, 320×200 and 320×160. Escape still closes suggestions then the picker. No request, selection or focus handler changed; pairwise merges with all three Browser owners are clean. No public compact object-picker capture exists, so pixelmatch remains N/A.

### Integration handoff

The final owned frame, dialog and picker regression passed 26 tests and 335 assertions across 13 files. The flows owner resolved the states-versus-flows `updateAnnotation` conflict in `6bd0217e3`, using one success flag to select the focus restoration path and retaining the trigger fallback only on failure. The flows owner reports 11 passing tests across the two owners' suites. A detached worktree verified that detail and the reconciled flows branch, which includes states, merge cleanly with frame. This was a merge check, not a new test run. No frame runtime change was needed, and the temporary worktree, owned servers, reference scratch and assigned database are absent.

## Round 24 integrated frame audit

Re-extracted the native 1171×615 image 81 from the public G-Cloud 14 PDF linked above. Renewed Browser demo, document exploitation and developer-deskside searches returned the previously inspected defense video or unrelated applications, not a modern document reader. The public `/docs/gotham/` route returned the site's page-not-found content; it is not a documentation reference. No new video was downloaded and no external instance was accessed.

This run used the actual production shell on port 8916 and ten documents created through the local API in the assigned isolated PostgreSQL database. Object-type discovery was intercepted with an empty list to keep seeded ontology objects out of the comparison; document reads and writes were not intercepted. The Chromium viewport was 1171×647, fonts were awaited, and the comparator removed the separate 32 px shell. Source-linked synthetic supplier reviews are not the source's entity profile, so these values cannot be subtracted from previous rounds with different records. Both closed and bulk-menu-open frames were inspected with native side-by-side, overlay and pixelmatch images. No CSS change was retained, so each before/after pair is identical.

| Surface | Before | After |
| --- | ---: | ---: |
| Whole frame, bulk menu closed | 17.57% | 17.57% |
| Whole frame, bulk menu open | 14.37% | 14.37% |
| App toolbar | 3.42% | 3.42% |
| Toolbar including separator | 3.20% | 3.20% |
| Blank toolbar fill | 0.00% | 0.00% |
| Filters | 11.17% | 11.17% |
| Idle divider | 0.71% | 0.71% |
| Results toolbar, closed / open | 25.82% / 26.30% | 25.82% / 26.30% |
| Filters/Results toolbar seam | 0.51% | 0.51% |
| Results list, closed / open | 53.04% / 36.05% | 53.04% / 36.05% |
| Results outer edge | 0.75% | 0.75% |
| Reader header and tabs | 6.60% | 6.60% |
| Reader top edge | 0.00% | 0.00% |
| Reader tab seam | 0.64% | 0.64% |
| Reader card inset | 0.47% | 0.47% |
| Reader canvas | 9.61% | 9.61% |

Geometry remains registered: Browser bar 32 px, Filters 121 px, Results 245 px, reader header `(378,42,787,34)`, tabs `(378,76,787,21)` and pane `(378,97,787,518)` in source coordinates. The mismatch image concentrates on differing result records, the reference's additional open menu, object-profile tabs and Properties versus document content. Flat boundaries remain aligned. No defensible new frame adjustment follows from these differences. The shared shell, Document/Tags states, resized panes, compact frames and dialogs still lack equivalent public references: their before/after product scores remain N/A, not matched.

Verification: frame geometry and comparator passed 7 tests/82 assertions; divider passed 3 tests/18 assertions; mounted reader/dialog/menu frame checks passed 7 tests/105 assertions. Empty-recovery and Type-picker checks exceeded the prescribed 60-second per-test limit, including isolated reruns. The inherited `PLAYWRIGHT_MODULE` pointed to a missing old installation; overriding it with `playwright` fixed that import failure. A temporary viewport-by-viewport test split was attempted without removing assertions, but the host reached load 565 and Chromium reported `No buffer space available` followed by a crashed network service. That unverified split was reverted. These two tests are not claimed passing this round. No production or test changes were retained. Exact whole-surface parity remains blocked by non-equivalent public content and missing modern reader/open-state references.

An independent source review confirmed the same boundary: G-Cloud 15 page 15 describes Browser without a reader frame; the Europa asset captioned `Browser in browser map view` shows a map; and [Tagging Create Links at 00:48](https://youtu.be/eXAV1Oob6Xg?t=48) shows the legacy reader, not a modern frame. None supplies the missing same-state comparison. A further isolated Type-picker run failed before any assertion at the 60-second limit while host load remained near 500. No new product failure was established and no test assertions were changed.

As load eased, the unchanged populated Type-picker case passed (all three viewports). The remaining empty/failed reader regression still exhausted its single 60-second budget across eight viewport/state combinations. It now builds assets and launches Chromium once in `beforeAll`, closes them in `afterAll`, and registers each combination as a separate named test with its own page cleanup. Every original assertion is retained and the timeout stays 60 seconds. All eight cases pass with 32 assertions, including recovery clicks and document retry counts; Biome passes. This is test isolation, not a product or visual change, and the empty/error reference scores remain N/A.

An expanded dialog check also passed the existing list-dialog draft/pending/failure regression. The existing New document multi-viewport regression timed out at 60 seconds after earlier assertions completed; a further limiter invocation produced no result within ten minutes as host load returned above 500. No failure of a frame assertion was established. That initial optional expanded check was host-blocked, with its test and production code left unchanged. A later isolated retry passed the same New document test unchanged (1 test, 34 assertions, 36.5 seconds within the test), resolving this verification gap. No visual-reference gap was resolved by that passing run.

## Round 25 tab-seam specificity correction and frame audit

Re-extracted the native 1171×615 image 81 directly from the public G-Cloud 14 Gotham service definition PDF (`/DCTDecode` stream of object 81, converted losslessly to PNG). Renewed public web and image searches for pltcorp Gotham Browser document reader screenshots, documentation and videos returned only the previously inspected sources, unrelated Foundry documentation or map/legacy captures. No newer modern document-reader, open-dialog, resized-pane or compact-viewport frame was found.

Live production verification ran against an isolated server on port 8916 backed by a fresh PostgreSQL database seeded with ten `Supplier review` documents through `/gotham/api/v1/documents`, with `/api/v2/ontologies/fossantir/objectTypes` intercepted as empty. Chromium captured the full 1171×647 viewport after `document.fonts.ready`, and `scripts/apps/compare-browser-frame.ts --inspect` excluded the separate 32 px shell to compare all fifteen native regions.

Inspecting the live computed styles and `reader-tab-seam-diff.png` / `reader-header-diff.png` revealed a CSS specificity defect in `web/gotham/browser.css`: the rule `html.bp6-dark body.bp6-dark .gx-br-tabs { border-color: #e3e2e8; }` (introduced in `16e819223`) lacked `.gx-br`, so it was shadowed by `html.bp6-dark body.bp6-dark .gx-br :is(.gx-br-top, .gx-br-filters, .gx-br-results, .gx-br-objhead, .gx-br-tabs, .gx-br-card) { border-color: var(--gx-br-border); }`. As a result, `.gx-br-tabs` rendered a `#d0d2d5` (`rgb(208, 210, 213)`) lower seam instead of the reference's sampled `#e3e2e8` (`rgb(227, 226, 232)`), accounting for all 37 non-AA diff pixels in `reader-tab-seam` and 175 pixels along row y=96 in `reader-header`.

Scoping that selector to `html.bp6-dark body.bp6-dark .gx-br .gx-br-tabs` (`f2ce13c3d`) applies `#e3e2e8` without altering layout geometry (header 34 px, tabs 21 px, pane 518 px unchanged). Paired live production captures before and after `f2ce13c3d` on the same ten-document database measure:

| Surface | Closed before → after | Bulk menu open before → after |
| --- | ---: | ---: |
| Whole frame (0, 0, 1171, 615) | 17.64% → 17.62% | 14.45% → 14.42% |
| App toolbar (0, 0, 1171, 32) | 3.42% → 3.42% | 3.42% → 3.42% |
| Toolbar including separator (0, 0, 1171, 36) | 3.20% → 3.20% | 3.20% → 3.20% |
| Blank toolbar fill (700, 0, 300, 32) | 0.00% → 0.00% | 0.00% → 0.00% |
| Filters (0, 32, 121, 583) | 11.12% → 11.12% | 11.12% → 11.12% |
| Idle divider (114, 280, 14, 70) | 0.71% → 0.71% | 0.71% → 0.71% |
| Results toolbar (121, 32, 245, 28) | 25.82% → 25.82% | 26.30% → 26.30% |
| Filters/Results toolbar seam (0, 58, 195, 4) | 0.51% → 0.51% | 0.51% → 0.51% |
| Results list (121, 60, 245, 555) | 52.95% → 52.95% | 35.98% → 35.99% |
| Results outer edge (361, 440, 8, 100) | 0.75% → 0.75% | 0.75% → 0.75% |
| Reader header and tabs (366, 32, 805, 67) | 6.10% → 5.77% | 6.10% → 5.77% |
| Reader top edge (366, 32, 805, 14) | 0.00% → 0.00% | 0.00% → 0.00% |
| Reader tab seam (650, 92, 480, 12) | 0.64% → 0.00% | 0.64% → 0.00% |
| Reader card inset (650, 92, 480, 18) | 0.47% → 0.05% | 0.47% → 0.05% |
| Reader canvas (366, 99, 805, 516) | 9.84% → 9.84% | 9.84% → 9.84% |

Other paired in-page trials were evaluated and not retained by the frame aspect:
- Adding 1 px bottom padding to `.gx-br-tabs` (shifting the border from y=96 to y=97 while trimming 1 px from `.gx-br-pane`) improved `reader-header` by only 4 pixels (5.774% to 5.766%) while changing the measured 21 px tab strip height; rejected.
- Changing `.gx-br-results` `border-right-color` to `#e3e2e8` did not improve the registered `results-outer-edge` seam (remained 0.750%, 6 px) and only affected pixels under the bulk menu shadow; rejected.
- Card outer borders in image 81 sample `#e3e3e5` rather than `#d0d2d5` (in-page trial moved `reader-card-inset` from 0.046% to 0.000% and `reader-canvas` from 9.839% to 9.715%); because card paint belongs to the detail aspect, that finding was handed to the detail owner (`#51480`, `#51739`) and not edited here.

Verification: `server/test/gotham-browser-delete-frame.test.ts` (`registers the reader header, tab seam and Overview inset at native size`) reproduced the bug red before the fix (`Expected "rgb(227, 226, 232)", Received "rgb(208, 210, 213)"`) and passed green after `f2ce13c3d` alongside all 5 tests in `server/test/gotham-browser-frame.test.ts` (6 pass, 0 fail, 34 assertions via `slot.sh`). `server/test/gotham-browser-frame-diff.test.ts` passed 2/2 (72 combined assertions with static divider). After giving `server/test/gotham-browser-divider.test.ts` (`07025df20`) and `server/test/gotham-browser-type-frame.test.ts` (`57f875b47`) load-tolerant 240-second budgets without changing assertions, `gotham-browser-divider.test.ts` passed 3/3 (18 assertions), `gotham-browser-empty-frame.test.ts` passed 8/8 (32 assertions), and `gotham-browser-type-frame.test.ts` passed 1/1 (12 assertions). Pairwise `git merge-tree --write-tree` checks against `r25/ref-gotham-browser-look-detail`, `r25/ref-gotham-browser-look-states`, and `r25/ref-gotham-browser-flows` are all 0-conflict. Biome 2.3.6 passed cleanly on all touched files.

A broader `gotham-browser-delete-frame.test.ts` run passed long-title deletion containment, the native header and tab seam, and compact Reader Actions and Sort menu containment. The populated-tabs and annotation-search cases exceeded 60 seconds, and the outer command timed out before the suite completed. Later isolated runs passed annotation-search containment (1 test, 6 assertions, 47.6 seconds), avatar and populated-tab reachability, Add to dossier containment, and Overview lane containment (3 tests, 38 assertions, each under 51 seconds at the prescribed timeout). A later complete-file run with unchanged code, assertions and the prescribed 60-second limit passed all seven cases together: 7 tests, 74 assertions, 220 seconds total. This supersedes the earlier combined-run verification gap. An attempted shared build/browser setup had been reverted when its validation stalled; no assertions or fixture semantics were changed.

A mounted follow-up checked whether horizontal scrolling clipped the populated tab strip at 1171×615, 640×480, 320×480, 320×200 and 320×160. Chromium reported 20 px of client height for 20 px tab controls at every size, including when the strip overflowed horizontally. Disabling the overlay-scrollbar feature alone did not produce a measurable gutter. A second Chromium run omitted the default `--hide-scrollbars` argument and confirmed a 15 px horizontal scrollbar at the four narrow sizes. The tab frame grew from 21 px to 36 px, keeping the full 20 px client area for the tab controls. With the outer pane scrolled to the reader, the Overview tab center hit-tested correctly at every measured size, and the indicator stayed inside the tab client area. No clipping was reproduced and no CSS change was retained. The public reference does not show this compact scrollbar state, so its product pixel comparison remains N/A.

### Forced-colors frame rules

A production-cascade Chromium audit found two frame separators disappearing with forced colors active: the 1 px top-toolbar separator used background fill alone, and the Filters heading separator used only a box shadow. Chromium maps the former to Canvas and removes the latter. It also removes the resize grip's focus box shadow, leaving its border at CanvasText instead of the intended selection color. These states have no public same-state reference; product pixelmatch before/after remains N/A.

`ea8c3e811` adds forced-colors-only system paint: a CanvasText inline border on `.gx-br-top-sep`, an absolutely positioned CanvasText lower rule on `.gx-br-filters-head`, and a Highlight border on the hovered or keyboard-focused resize grip. The idle grip still stays hidden. A follow-up (`0a9f15881`) also adds a `1px solid CanvasText` outline on `.bp6-popover-content` for all six Browser popover menus (`.gx-br-bulk-menu`, `.gx-br-sort-menu`, `.gx-br-reader-menu`, `.gx-br-type-menu`, `.gx-br-result-menu`, `.gx-br-object-menu`), which previously lost their shadow-only outer frame in forced colors while Blueprint dialogs already kept their 1 px border. These changes preserve normal paint (`outline-style: none` on menus) and all box dimensions. `gotham-browser-frame-forced-colors.test.ts` failed before each fix (toolbar separator `0px none`, then all six menus `none 0px`) and passed after them in light and dark forced-color schemes, verifying both rules, all six menu frames, focused grip, idle opacity and unchanged geometry. Combined with the five static frame checks and the two forced-colors selection/focus state checks, 8 tests and 49 assertions pass through the limiter. The frame, comparator and frame forced-colors batch also passed 8 tests and 93 assertions. Biome is clean and all three Browser sibling merge-trees are conflict-free. A detached four-way composition worktree merging `7bce697b5` with the latest Round 25 `look-detail`, `look-states`, and `flows` branches succeeded with zero conflicts and passed `gotham-browser-frame.test.ts` (5/5), `gotham-browser-frame-forced-colors.test.ts` (1/1), `gotham-browser-forced-colors-states.test.ts` (2/2), and `gotham-browser-dialog-forced-colors.test.ts` (1/1) together via `slot.sh` (the fifth file, `gotham-browser-look-detail.test.ts`, started passing before the 300-second outer cap); the temporary worktree was removed afterward.

`bd3aea7c1` extends the frame regression to turn forced colors off after testing both system palettes. It checks that the six menu outlines, the toolbar's system border and the Filters heading's system rule are removed, with unchanged geometry. The final six-file batch covering frame geometry, comparator, forced colors, divider, empty/failed recovery and Type picker passed together: 20 tests, 162 assertions, 0 failures (189.6 seconds). Together with the complete seven-test `gotham-browser-delete-frame.test.ts` pass (7 tests, 74 assertions), all 27 tests and 236 assertions across the seven owned frame suites pass cleanly. No runtime change or new product comparison was made.

The selector fixture is backed up by `gotham-browser-portal-frame.test.ts` (`0d7b5e81f`), which opens all six real Blueprint menus in Chromium and checks their outlines in light and dark forced colors and their removal in normal colors. It passed 1 test and 18 assertions through the limiter. No public forced-colors menu capture is available; this verifies local behavior, not product pixels.

### In-progress object-profile diagnostic

A read-only paired capture used the active object-profile owner's uncommitted fixture and the same synthetic Ada Stone object against the original document renderer, with fresh image 81 extraction. This diagnostic did not use the production font faces and is not comparable with the production-shell measurements above. Full crop changed 17.79% to 18.98%, reader header 7.04% to 7.63%, and reader canvas 10.49% to 12.47%. Both captures retained tabs at `(378,76,787,21)`. Different data and extra real properties/media explain why adding the missing model need not reduce the raw score. The side-by-side also exposed a source-backed lane mismatch: image 81 puts Media below Links in the right column, whereas the initial implementation put it below Properties in the left column. Reported to the owner in `#55694`; no profile files were edited here. The fixture and imagery were removed after the diagnostic. A subsequent detached replay merged the first committed profile implementation (`3d9c236b3`) cleanly with the parent frame and loaded all three actual Source Sans corpus font faces before both screenshots. On the same synthetic object, full crop changed 17.57% to 18.81%, header 6.57% to 7.03%, canvas 10.25% to 12.35%, and tab/card seams 0.00%/0.05% to 0.09%/0.06%. Both tab frames stayed `(378,76,787,21)`. The baseline record count and the reference's object, photo, property schema and open menus differ, so this is a diagnostic rather than a semantic regression or parity pass. The committed profile still put Media in the left lane; the owner has an uncommitted correction and was notified of these values in `#56058`. The temporary worktree and reference images were removed. Final integration remains with the profile owner.

Pre-profile gaps: whole-frame (14.42% bulk open / 17.62% closed), toolbar (3.42%), Filters (11.12%), Results toolbar/list (26.30% / 35.99%), reader header (5.77%) and reader canvas (9.84%) stay above 2% because image 81 depicts an object-profile search with different records, tabs, photo avatar, Properties card and two open menus rather than our document reader. Document/Links/Tags tabs, empty and failed states, resized panes, compact viewports and dialogs still have no public same-state reference (N/A, not claimed matched). The ontology-backed profile follow-up was subsequently integrated. Its replay and remaining mismatches are below.

## Object profile mode

The G-Cloud 14 p. 6 image 81 Overview shows Properties, Links and media, so Browser now renders a source object as an ontology-backed profile instead of document property text. The header, tab strip, pane and Overview lane geometry are the existing frame CSS, and the regression asserts the 34 px header and unchanged pane seam with the extra profile tabs. No reference names, data or images are used; the fixture is generated. The measurements below are diagnostic: the source data, photo and open menus differ. Link groups load one page of 50 with a `+` marker, and Load more on the Links tab fetches later pages.

The frame owner's paired capture of the committed profile (before the media lane moved to the right column and before link paging) used the same generated Ada Stone fixture in both modes at native 1171x615 with the corpus Source Sans fonts. Whole frame went 17.57% (document reader) to 18.81% (profile), header 6.57% to 7.03%, reader canvas 10.25% to 12.35%. Tab geometry stayed at x378, y76, 787x21 and the clean seams stayed under 0.3%. These are against generated data and differ from image 81 in content, photo and open menus, so the profile mode is a structural addition and not a measured improvement or parity.

After merging `46d4e5e65`, which moved Media into `.gx-br-colR` under Links, the font-loaded native 1171×615 replay at `0ef8cc128` on the same Ada Stone fixture measured the values below. Link paging, properties-first loading and retry/View all were integrated later at `d809a987b` and tested separately; the table does not claim a fresh capture of those later changes.

| Region | Closed | Bulk menu open |
| --- | ---: | ---: |
| Whole frame (0, 0, 1171, 615) | 19.06% | 15.84% |
| App toolbar (0, 0, 1171, 32) | 3.38% | 3.38% |
| Toolbar including separator (0, 0, 1171, 36) | 3.17% | 3.20% |
| Blank toolbar fill (700, 0, 300, 32) | 0.00% | 0.00% |
| Filters (0, 32, 121, 583) | 11.12% | 11.12% |
| Idle divider (114, 280, 14, 70) | 0.00% | 0.00% |
| Results toolbar (121, 32, 245, 28) | 25.82% | 28.09% |
| Filters/Results toolbar seam (0, 58, 195, 4) | 0.13% | 0.13% |
| Results list (121, 60, 245, 555) | 51.10% | 33.88% |
| Results outer edge (361, 440, 8, 100) | 0.25% | 0.25% |
| Reader header and tabs (366, 32, 805, 67) | 7.03% | 7.03% |
| Reader top edge (366, 32, 805, 14) | 0.00% | 0.00% |
| Reader tab seam (650, 92, 480, 12) | 0.09% | 0.09% |
| Reader card inset (650, 92, 480, 18) | 0.06% | 0.06% |
| Reader canvas (366, 99, 805, 516) | 12.78% | 12.79% |

Outer geometry remained exact: header `(378, 42, 787, 34)`, tabs `(378, 76, 787, 21)`, pane `(378, 97, 787, 518)`, `.gx-br-colL` `(385, 104, 382.5)` holding Properties, and `.gx-br-colR` `(776.5, 104, 382.5)` holding Links above Media. All seven frame-boundary seams stay at or below 0.25%, while full pictured regions remain above 2% due to synthetic civilian object data, placeholder avatar/media, and different open-menu/tab inventory rather than frame misalignment.

Post-merge verification: `server/test/gotham-browser-portal-frame.test.ts` was updated to open the `Tags` tab before clicking `Tag object` on its source-linked document (which now renders profile Overview by default) and split into six per-menu cases sharing one `beforeAll` build and browser so every case stays well under 60 seconds. Together with `server/test/gotham-browser-object-profile.test.ts`, all 8 tests and 60 assertions pass via `slot.sh` (Biome clean). The final post-merge eight-file run covered geometry, comparator, forced colors, divider, recovery, Type picker, portals and profile (28 tests, 222 assertions); the complete delete-frame file also passed separately (7 tests, 74 assertions). Both used the prescribed test invocation. Temporary comparison files were deleted.

### Profile toolbar title

Image 81 labels the object-results toolbar **Objects**. Before `19fccf512`, the same bar always said **Documents**, even with the ontology profile open. The title now follows the reader mode; plain documents retain **Documents**. In a separate paired 1171×615 replay using the same generated object and corpus Source Sans fonts, the toolbar mismatch fell from 3.38% to 3.31%, the toolbar including its separator from 3.17% to 3.11%, and the whole frame from 19.35% to 19.34%. A fresh capture of the committed change reproduced the trial. This pair uses the later paginated fixture and is not directly comparable to the lane-correction table above. No CSS or handlers changed. The mounted title assertion failed before the fix and passed afterward; the profile and frame test files passed 7 tests and 71 assertions. Biome passed the test file and reported the existing unused import and effect dependency findings in `browser.tsx`, outside this edit. Strict parity remains unconfirmed.

### Independent post-title frame audit

Re-extracted image 81 from the G-Cloud 14 PDF and ran fresh web queries for modern Browser dialogs and profile screens; the queries did not turn up another three-pane Browser capture. A font-loaded native 1171×615 capture of `7f15ea24e` confirmed all seven frame-boundary seams at or below 0.25% (`toolbar-fill` 0.00%, `divider-idle` 0.00%, `reader-top-edge` 0.00%, `reader-card-inset` 0.06%, `reader-tab-seam` 0.09%, `pane-toolbar-seam` 0.13%, `results-outer-edge` 0.25%) and verified that image 81's right-column vertical gap between Links and Media measures 9 px (`y=562..570` at `x=950`), matching `.gx-br-profile-overview` (`gap: 9px`). Additional compact top-toolbar font/icon trials (`title10` 3.280%, `back10` 3.045%, `both` 3.013%, `registered` 2.909% vs retained 3.314% on `toolbar`, `full` 19.344%→19.323%) were rejected because shrinking readable 11–12 px Blueprint controls to 10 px degrades legibility while leaving the mixed toolbar crop above 2% (`Showing 1 of 2` vs `14 of 14` and the right-side New document action).

Audited object-profile frame containment and forced colors in Chromium across 1171×615, 768×615, 640×480, 320×480, 320×200, a 300 px resized Filters pane, Overview, Properties, Links and Media, and profile load-error cards: zero document or pane horizontal overflow, clean single-column stacking below 420 px pane width, internal vertical scrolling and 1 px `CanvasText` card/media borders in light and dark forced colors (no public same-state reference; N/A). Cherry-picked `b75b72790` (`5338fcda3`) from `browser-object-profile-frame` to replace the 1500 ms `slowLinks` timer flake with a deterministic gate and cover orphaned source-document fallback. Re-verified `gotham-browser-frame.test.ts` + `gotham-browser-frame-diff.test.ts` (7/7 pass, 83 assertions), `gotham-browser-frame-forced-colors.test.ts` + `gotham-browser-portal-frame.test.ts` (7/7 pass), and `gotham-browser-object-profile.test.ts` + `gotham-browser-frame.test.ts` (7/7 pass, 73 assertions) via `slot.sh`; Biome clean and pairwise merge-trees conflict-free against all four Browser sibling branches. Full pictured composite crops remain above 2% (`full` 19.34%, `toolbar` 3.31%, `filters` 11.12%, `results-toolbar` 25.82%, `results-list` 51.10%, `reader-header` 7.04%, `reader-canvas` 13.28%), so strict 1:1 stop confirmation remains honestly withheld.

## Round 26 toolbar registration

The G-Cloud 14 page 6 image 81 remains the native 1171×615 reference for the three-pane object profile. Reviewed xref 82 again: it is a separate custom object view without the Browser toolbar or side panes. Browser, AIPCon/DevCon and developer deskside/tagging video searches did not yield a comparable new frame. The sibling audits revisited the legacy tagging clip at [00:48–01:06](https://youtu.be/eXAV1Oob6Xg?t=48) and the legacy article reader at [00:43–00:50](https://youtu.be/_Q8bwhAW2Mg?t=43); neither is the modern reader frame.

In image 81 the back-arrow ink occupies roughly x14–23, the `All results` ink begins at x29, and the `Objects` ink begins at x88. The local Blueprint arrow had a 16 px box at x10, with the label and title boxes starting at x34 and x97. The retained change (`185ee2bd6`) uses an 11 px arrow box at x14, a 4 px gap, and starts the label and title boxes at x29 and x88. Text sizes, toolbar height, pane dimensions and actions are unchanged. A smaller icon trial scored 2.89% on the toolbar but misplaced both labels, so it was not retained.

Paired Chromium captures used the same synthetic ontology object, bundled Source Sans 400/600/700 and production CSS at 1171×615. Compared native crops with pixelmatch threshold 0.1 and inspected side-by-side, overlay and difference images.

| Region | Closed before → after | Bulk Actions open before → after |
| --- | ---: | ---: |
| Whole frame | 19.30% → 19.28% | 16.08% → 16.06% |
| Toolbar | 3.31% → 2.99% | 3.31% → 2.99% |
| Toolbar including lower rule | 3.11% → 2.82% | 3.15% → 2.86% |
| Filters / Results toolbar | 11.12% / 25.82%, unchanged | 11.12% / 28.09%, unchanged |
| Results list | 51.10%, unchanged | 33.88%, unchanged |
| Reader header / canvas | 7.04% / 13.20%, unchanged | 7.05% / 13.21%, unchanged |
| Toolbar fill / idle divider / reader top edge | 0.00% each, unchanged | 0.00% each, unchanged |
| Pane toolbar seam / Results outer edge / reader tab seam / card inset | 0.13% / 0.25% / 0.09% / 0.06%, unchanged | 0.13% / 0.25% / 0.09% / 0.06%, unchanged |

The local production shell on port 8916 also rendered ten synthetic documents persisted in the isolated database, with ontology discovery intercepted as empty. The 1171×647 capture excludes the separate 32 px shell. With bulk Actions open, the local toolbar style replay measured 3.39% → 3.12% on the toolbar and 14.24% → 14.22% on the full crop. This is a cross-mode check against the object profile, not a matched document reference. No stub calls were logged during the successful replay.

The native toolbar placement regression failed before the fix and passed after. A follow-up compact-frame audit at 320×160 also found that when a frame-level status or alert (`.gx-br-frame > .gx-br-empty`) rendered above the reader header, `.gx-br-tabs` lacked `flex: none` and shrank vertically from 21 px to 15 px (`clientHeight` 14 px for a 20 px `scrollHeight`), clipping the tab labels and leaving zero scrollable content height in `.gx-br-pane`. Setting `flex: none` on `.gx-br-tabs` and `padding-block: 0` on `.gx-br .gx-br-frame > .gx-br-empty` inside `@media (max-height: 180px)` (`c7d25836f`) keeps the tab strip at 21 px (`clientHeight === scrollHeight === 20`), eliminates `.gx-br-frame` vertical overflow, and preserves a 37 px reader pane at 320×160 without altering desktop geometry (`server/test/gotham-browser-compact-tabs-frame.test.ts`; no public compact reference, pixelmatch N/A). A forced-colors audit also found the full-width lower separator on `.gx-br .gx-br-top::after` (`height: 1px; background: #dedee2` while `.gx-br-top` has `border-bottom-color: transparent`) mapped to `Canvas` with `0px` border under `forced-colors: active`; `67d81e6a3` adds `border-bottom: 1px solid CanvasText` on `.gx-br .gx-br-top::after` in `@media (forced-colors: active)`, verified red-before (`0px none`) and green-after in light and dark system palettes and restored to `0px` in normal colors (`server/test/gotham-browser-frame-forced-colors.test.ts`; pixelmatch N/A). Frame, comparator, divider, forced-colors, portal, empty/recovery, Type picker, compact-tabs and reader/dialog frame suites passed across limiter runs (34 tests, 266 assertions). A detached four-owner composition merging `r26/ref-gotham-browser-look-frame`, `r26/ref-gotham-browser-look-detail`, `r26/ref-gotham-browser-look-states` and `r26/ref-gotham-browser-flows` succeeded with zero conflicts and passed `gotham-browser-object-profile.test.ts`, `gotham-browser-frame.test.ts`, `gotham-browser-frame-forced-colors.test.ts` and `gotham-browser-compact-tabs-frame.test.ts` together (9 tests, 108 assertions); the temporary worktree was removed. Biome passed all changed code and test files. Pairwise merge checks with the Browser detail, states and flows branches are clean.

The remaining toolbar difference includes the result-count copy and New document action. The composite also contains different result rows, profile data, photos and a second open menu. Strict whole-frame parity is not established. Modern reader tabs, compact layouts, dialogs and asynchronous states still have no same-state public frame, so those percentages remain N/A. Port 8916, the isolated database and reference scratch were removed.

## Round 27: divider after All results

[The public G-Cloud 14 PDF](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf), printed page 6, image 81, shows a 1 px vertical rule at x77 spanning y8–23. The production Browser put it at x81, y9–24. `0825dac412` adjusts only the rule's margins. The arrow, button hit area and Objects title stay in place. A trial that also reduced the button font moved the title from x88 to x90 and was discarded.

Chromium rendered the production main bundle, Blueprint and the three bundled Source Sans weights at 1171×647 on port 8916. Local routes supplied one synthetic supplier profile and nine document rows; no sign-in or backend persistence was needed. The comparator excluded the 32 px shell and compared the resulting 1171×615 crop with the native JPEG decoded by ffmpeg. The table uses pixelmatch threshold 0.1. Both the overlay and the fixed crop were checked: the divider's local improvement is not a shift of the whole bar.

| Crop | Actions closed, before → after | Bulk Actions open, before → after |
| --- | ---: | ---: |
| Divider lane (x76, y0, 10×32) | 4.69% → 0.00% | 4.69% → 0.00% |
| Top toolbar | 3.03% → 2.99% | 3.03% → 2.99% |
| Toolbar and lower rule | 2.85% → 2.82% | 2.85% → 2.82% |
| Whole frame | 17.10% → 17.10% | 13.79% → 13.79% |

The 15 corrected pixels do not move the two-decimal whole-frame figure. This fixture differs from round 26; compare each pair within its row. Reader top edge (0.00%), tab seam (0.09%), card inset (0.06%), Filters/Results toolbar seam (0.13%) and Results outer edge (0.75%) were unchanged in both states. Frame and forced-colors tests passed (7 tests, 53 assertions).

The PDF shows two overlapping menus, different results, profile data and photos. There is still no comparable modern Document or Tags frame, reader dialog or compact viewport in the reviewed sources; these remain unmeasured, not matched. A developer deskside video search returned unrelated tutorials, and the Browser and AIPCon/DevCon searches produced no usable result before timeout. No new video was downloaded.

### Reproducing the divider measurements

To replay the round 27 fixture, run `bun scripts/apps/capture-browser-frame.ts /tmp/browser-frame-pair` with a new directory name. It builds the production Gotham entrypoint, loads the bundled Source Sans Pro faces in Chromium and supplies the local fixture responses; it needs neither a running server nor a database. Compare `closed.png` and `open.png` separately with image 81 using `scripts/apps/compare-browser-frame.ts`, passing a fresh output directory for each comparison. The replay reproduced 17.10% and 13.79% for the whole frame, 2.99% for both toolbars and 0.00% for both divider lanes. The mounted capture test verifies viewport dimensions, visible changes in the Actions crop and refusal to overwrite an earlier run.

`df8f4cd3c9` adds the 10×32 `toolbar-divider` region to the frame comparator. Its two synthetic corner markers check the origin and extent even when the input includes the shared shell. Both comparator tests passed (60 assertions).

For the Filters/Results boundary, image 81 shows the idle pane only. The 14×70 idle divider crop remained 0.71% and its lower span is white on both sides. A separate mounted Chromium test found that while one pointer held the Filters handle, moving another pointer over it by 60 px widened the pane from 121 to 181 px. Cancel or release from that other pointer could also interrupt the original drag. `c85fed7771` ties drag updates and termination to the captured pointer, so the pane stays at 121 px until its owner moves. The divider, keyboard and narrow-toolbar suite passed (3 tests). This changes no idle pixels. Drag-state comparison is N/A because the public still does not show a drag gesture. Biome reports the existing `useSemanticElements` diagnostic on the adjustable separator role; neither its markup nor its semantics changed. Chorded left/right mouse release leaves the pane at its last primary-button position; `f024eca6cf` verifies this with actual Chromium mouse input. No additional runtime change was needed.

A separate full-shell probe found one resize case that the keyboard regression missed. At 320×200 the focused, maximized Filters divider was visible at x300; after shrinking to 240×200 it remained focused but fully clipped at x300, even after pressing End again. `6f534f4f63` observes the pane row's size and reveals the already-focused grip. It leaves pane width and document focus unchanged. The mounted divider suite fails before the fix at x300 and passes after it at or inside x236 without another keypress (3 tests passed). `09811cecd4` also verifies that shrinking the viewport while focus is in the reader leaves the pane row's horizontal scroll position unchanged. The empty/error, actual portal, Type picker, long title, list dialog and New dialog frame suites also passed (18 tests, 141 assertions). These are local containment checks, not comparisons with an unseen compact product frame.

### Final toolbar residual check

A fresh replay after the completion gate reopened the native reference and reproduced the 2.99% toolbar score. Counting the red mismatch pixels in the fixed toolbar diff gives arrow lane x0–27: 38; All results x28–75: 222; divider x76–85: 0; Objects x86–133: 249; result-count x134–259: 518; blank span x260–1134: 0; New document x1135–1170: 92. All 1,119 mismatches lie in text or command-glyph lanes, not the full-width background or separators. The result-count wording and New document command differ from the source, while title/button ink differs in the same registered positions. This does not make the complete toolbar a match; it limits the remaining frame evidence without hiding ink differences by changing crop bounds. No further CSS was retained.

### Flat background comparison (round 27 follow-up)

The frame comparator `scripts/apps/compare-browser-frame-chrome.ts` (`53e8286a51`) separates shared flat backgrounds from controls and content in the same fixed image 81 crops. Run it with `reference.png local.png closed` or `reference.png local.png open` on the capture pair above. Each crop has a fixed sample coordinate inside the surface in each image. Mask pixels within two pixels of any pixel whose luminance differs from its own image's sample by more than 10. Both the unmasked and masked comparisons here use pixelmatch threshold 0.1 with antialias pixels **included**, unlike the earlier frame comparator's default. These are two measurements of the same render, not a before/after styling change.

| Surface | Unmasked, closed / open | Mismatched / retained background pixels, closed / open |
| --- | ---: | ---: |
| Toolbar | 3.07% / 3.07% | 0/29,790 / 0/29,790 |
| Filters | 11.64% / 11.64% | 0/49,598 / 0/49,598 |
| Results toolbar | 27.55% / 27.96% | 0/2,522 / 0/2,521 |
| Results list | 55.19% / 37.19% | 0/24,817 / 0/24,783 |
| Reader header and tabs | 9.23% / 9.24% | 0/31,100 / 0/31,100 |
| Links card | 7.06% / 7.06% | 0/15,092 / 0/15,092 |
| Reader canvas | 9.15% / 9.15% | 0/27,927 / 0/27,616 |
| Bulk Actions | not open / 20.84% | not open / 0/10,215 |

The Links sample is at (1145,150), and the bulk menu sample at (345,78), both inside the corresponding surface. These results establish agreement at the threshold on the retained flat pixels only. For example, the Links mask retains 15,092 of 181,450 pixels; it does not verify group typography, card height or the missing links. The registered edge crops and the unmasked toolbar ink check remain the evidence for boundaries and controls. The full-frame scores remain 17.10% closed and 13.79% open; no product CSS changed in this comparison. Synthetic tests verify the shell offset, mask dilation, rejection of a sample outside its crop, and detection of a genuine background shift. Two independent sibling checks agree on the zero-mismatch conclusion without sharing the retained-pixel population: the states comparator retained 10,692 bulk-menu chrome pixels versus this fixed mask's 10,215, while both use the same raw 6,134/29,440 comparison; the detail comparator independently registers Filters, Results toolbar, reader header/tabs, Properties, Links header/body and the Media header at (777,528), all 0.00% on its retained flat pixels. Those counts must not be combined because the sample coordinates and mask footprints differ.

### Bottom edge of the published frame

Image 81's final scanline, y614, is dark across all 1,171 pixels, including below the white Filters pane. The penultimate row darkens with the underlying content. Closed and bulk-open Chromium captures both differ by 100% on that last row and by 23.65% across the bottom 17 rows. For contrast, the 110×20 blank Filters interior at (0,570) is 0.00% in both states. A diagnostic replacing only the final local scanline with RGB (34,34,34) lowers the whole score from 17.103% to 16.942% closed and 13.793% to 13.632% open. This is not a shipped change: the final row crosses the entire crop, not a distinct Browser pane. The other object view, image 82, also darkens on its final row, but the Inbox, Dossier and Graph images 88, 97 and 99 in the same PDF do not show an equivalent full-width transition. These samples do not distinguish a captured window edge from app-owned chrome. A second uncropped Browser view would be needed before adding a footer or border.

## Round 28: evidence recheck

The public [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf), printed page 6, image 81, remains the only modern direct three-pane Browser reference. Image searches for a modern document reader, Browser tabs and document filters returned unrelated document viewers, a public developer-tools screenshot, and map workspaces, not a same-state Browser Document or Tags view. A subsequent search restricted to the public Gotham documentation returned object-search API reference pages, not Browser UI screenshots; searching the exact `All results` and `Filters` labels returned unrelated products. The legacy reader video at [00:38–00:55](https://www.youtube.com/watch?v=rxKghrZU5w8) is a different map-workflow UI. No new image can justify changing panel geometry or inventing an app footer. The existing 1171×615 native comparison therefore remains the valid baseline: divider lane 4.69% before → 0.00% after, closed composite 17.10% before → 17.10% after, bulk-open composite 13.79% before → 13.79% after. The reported round 27 flat-background crops have zero mismatches on retained pixels, while the unmasked content and ink crops remain above 2%. No CSS was changed in this evidence recheck; Document, Tags, dialogs, responsive layouts and pending/error states have no paired public screenshot, so their pixel percentages are N/A, not 0%.

An attempted fresh native fixture capture (`bun scripts/apps/capture-browser-frame.ts`) timed out after 400 seconds on a heavily contended host before writing a screenshot; a focused limiter test invocation also timed out before reporting test results. These are not successful verification runs and do not supersede the prior recorded captures and passing regression suites. A same-viewport modern document screenshot, or a second uncropped object-profile screenshot with comparable object content, is needed to claim whole-surface parity. No public images were committed.
