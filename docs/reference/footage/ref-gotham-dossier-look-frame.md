# Dossier frame reference

## Sources

Only public recordings and documents were accessed. No product instance was accessed.

| Source | Position | What it establishes |
| --- | --- | --- |
| [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) | approximately 01:05; sampled every 10 seconds | A situation sidebar displays a linked Dossier report. This is an embedded report, not the standalone editor. It does not establish editor geometry. Downloaded at 1920 × 1080. |
| [Investigating the illicit ivory trade with Gotham](https://www.youtube.com/watch?v=_Q8bwhAW2Mg) | sampled every 15 seconds, with a full frame at 04:10 | Older investigation graph and entity interfaces. Not a suitable standalone Dossier frame reference. |
| [Gotham embassy evacuation demo](https://www.youtube.com/watch?v=NaZmhnj-Q-o) | 00:39–00:42, scanned every 3 seconds at 1920 × 1080 | A Dossier report entitled “Possible Coup in Tereshia” appears embedded inside a Situation dashboard. It establishes report embedding, not the standalone Dossier editor frame, toolbar, linked aside or responsive behavior. |
| [Gotham Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI) | full 02:54, scanned every 3 seconds at 1920 × 1080 | Map and graph investigation workflow. No standalone Dossier editor or open Dossier surface found. |
| [G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf) | page 11, Dossier figure; accompanying description on pages 10–11 | Direct editor reference: dark app bar, pale formatting toolbar, white continuous outline/document surface, no paper border or shadow. |
| [Secure Collaboration capabilities](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/) | official `dossier-lap-large.png`, published January 24, 2023, native 1921 × 1081 | A laptop composite of an older Dossier generation. It directly shows an expanded **Activity** panel with a reply control, a resolved thread and a New divider, plus a NOTIONAL DATA band and darker outer application chrome. This is not the local Linked objects panel and is not registered against the newer G-Cloud 14 frame. |

Searches covered Dossier demo, Gotham Dossier walkthrough, Dossier AIPCon developer deskside, Gotham 21 demo, and Dossier product walkthrough DevCon. No standalone editor video was found. Four public videos were inspected in total, the maximum permitted. The additional evacuation demo contains an embedded report rather than the standalone editor. The public service-definition still is the actual pixel comparison reference, not a video frame.

The PDF's embedded image (xref 97) is 1165 × 701. Extracting that image avoids rescaling a whole PDF page. Its JPEG data was decoded to PNG without resizing. The local Chromium viewport was exactly **1165 × 701**, device scale factor 1, with browser chrome excluded.

## Comparison and changes

The earlier implementation deliberately mapped the public light editor onto dark tokens. That made almost the entire canvas differ from the reference.

| Area | Before | Change |
| --- | --- | --- |
| App bar | 32 px | 27 px, only while the Dossier editor is mounted. Other apps and the Dossier home remain unchanged. |
| Formatting toolbar | 36 px, dark background | 37 px; background `#f6f7f9`, pale `#f9fafc` bottom edge and separators, dark control labels. Native rows are dark through y26, pale from y27 and white from y64. |
| Outline and document surface | Dark background | Continuous white canvas, without a paper border or shadow. Outline labels and guide line remain legible. |
| Document column | 780 px maximum width, centered in remaining space, text begins at x370.5 | Removed width cap; 80 px left inset after the 260 px outline makes text begin at x340. The reference's first body text begins at x341. |
| Linked objects panel | Closed by default, 288 px when opened | Preserved. The reference does not show it open, so no reference-backed restyling of this panel was attempted. |

`web/gotham/dossier-frame.css` contains the frame overrides, imported after `dossier.css`. The shell height override uses `:has(.gx-ds)` so no shared shell file needs modification. Minimal text-color overrides keep this commit usable before the separate component-detail work lands.

## Pixel comparison

Pixelmatch used threshold `0.1`, default antialias exclusion, and identical viewport sizes. Side-by-side, 50% overlays and diff PNGs were generated before and after. They were temporary and are not committed.

| Screen | Before | After |
| --- | ---: | ---: |
| Complete 1165 × 701 editor | 91.6933% | 6.9423% |
| Background-only frame sample, 62,000 pixels | 95.1306% | 0.0000% |

A second pass measured the native JPEG rows over x780–899. The dark app bar ends at y26, the toolbar is pale from y27 to y63, and the white body starts at y64. App bar 27 px plus toolbar 37 px therefore keeps the body edge unchanged and puts the colour boundary on the reference row. The `x780–899/y20–63` boundary sample improved from 7.2538% to 2.4811%. The top 64-pixel chrome strip improved from 15.7457% to 12.4920%, and the complete image from 7.2257% to 6.9423%. The remaining chrome difference is dominated by different menu, title, status and toolbar controls, not by geometry. Those are shell and control work.

The frame sample includes these rectangles: x200–259/y64–700, x0–319/y650–700, x0–9/y64–700, and the full width at y60–63. Overlaps count once. It deliberately excludes document content and most controls. It is a background check, **not** a claim of a zero-difference editor.

The local report uses civilian placeholder text and six headings, not the source's report wording. The complete-image metric therefore includes different text, heading positions, toolbar controls, shell menus, title, and status. The final rows repeat the same colours as the first pass. Remaining differences are not all compression noise. The source is JPEG-compressed, so individual boundary measurements have roughly one-pixel uncertainty.

## Verification

The server ran on port 8912 against `fossantir_r20_ref_gotham_dossier_look_frame`, with the local product set to Gotham. A report was created through the authenticated saved-item API and loaded through `/workspace/dossier?dossier=...`. Screenshots came from real Playwright Chromium, not a mocked DOM.

Focused browser tests in `server/test/gotham-dossier-frame.test.ts` passed: **8 tests, 52 assertions**. They check the app bar, toolbar, outline, canvas bounds and colors, text inset, Insert popover bounds and search input, opening/closing the linked-object panel, and returning to the home screen without leaking the 27 px app bar override.

A further pane audit found that a long editor display name made the toolbar 2827 px wide at the 1165 px reference viewport, pushing the Linked objects control offscreen. The edit status now truncates with an ellipsis, keeping controls in view. At 600 px, the toolbar scrolls horizontally and the panel toggle remains reachable. The Insert search popover opens below the toolbar and stays within the reference viewport.

A fourth outline audit used an unbroken 240-character title, a 390-character heading and 80 headings. Before the fix, the 260 px outline grew to 2232 px scroll width and could create horizontal overflow. Outline title and button text now ellipsize inside the 260 px rail while vertical scrolling and section jumping still work. These are usability checks, not reference-backed claims about narrow layouts or unseen panel styling; the source shows neither an open popover nor an open panel.

To reproduce against an isolated running server with Gotham selected and a local admin account:

```sh
bun add --no-save playwright pixelmatch pngjs
FOSSANTIR_DOSSIER_TEST_ORIGIN=http://localhost:8912 \
FOSSANTIR_ADMIN_PASSWORD=dossier-frame-pass \
bun test --timeout 60000 server/test/gotham-dossier-frame.test.ts
```

The browser tests skip without `FOSSANTIR_DOSSIER_TEST_ORIGIN`. They create and trash their own report. No new backend operation was introduced, so operation tracing is not applicable to this CSS change. The browser exercise verifies real persisted report data and panel state.

`scripts/dossier-frame-diff.mjs` reproduces the native 1165 × 701 crop diffs from a user-supplied extracted reference PNG plus before/after screenshots, writing temporary pixelmatch diff, side-by-side and 50% overlay PNGs for each crop to the directory passed on the command line without storing any reference image in git. It rejects an output directory containing any input or an existing generated image, preventing accidental replacement of reference and prior comparison artifacts.

## Remaining gaps

- The closed Dossier menu labels and their order now match the reference. Other app-bar and formatting controls differ, and the opened menus have no comparable public frame.
- Typography and inline object mentions are handled separately by the component-detail task.
- The open linked-object panel has no matching public reference in the material found. After renewed source searches found none, the operator-directed evidence-limited treatment now follows the adjacent light toolbar and white editor: a pale `#f6f7f9` panel/header, `#d3d8de` dividers, white search field, dark labels and Blueprint light hover/focus tokens. Before and after pixelmatch are N/A because there is no public open-panel image. A narrow-width usability bug was nevertheless reproduced at 320 px: opening the 288 px aside after the fixed 260 px outline gave the body a 548 px scroll width and left the editor at zero width. Below 800 px, the outline, document and aside now stack vertically; at 320 px the body scroll width is 320 px and the Link an object search remains reachable. This is not a visual parity claim because the public still provides no narrow-width capture. A short-window breakpoint test also verifies 800 × 300 stacked and 801 × 300 side-by-side frames: no horizontal overflow, at least 250 px of document width, and the linked-object search can be scrolled into view, clicked and focused on both sides of the breakpoint. A separate 320 px app-bar regression reproduced hidden overflow (scroll width 635 px with Share at x513 and a compressed File menu). The narrow app bar now scrolls horizontally without shrinking controls; File > Save and Share > Link copied remain clickable. This is also usability-only, with no narrow public reference.
- The public material does not establish responsive breakpoints or narrow-screen panel behavior. This change targets the native reference viewport, not a guessed responsive design.
- No direct editor video was found. The PDF cannot establish animations, hover states, or editing behavior.

All downloaded videos, extracted reference images, screenshots and diff images were deleted after verification.


## Complete surface inventory after reopening

The comparison is not a full-app 1:1 match. The list below explicitly separates measured surfaces from surfaces for which no matching public image has been found. **N/A means no corresponding public reference pixels exist in the inspected sources, not 0% difference.** The usability changes above do not count as visual matching.

`git log main..HEAD` was empty on reopening because the current main ref already contained this branch's previous commits (`git merge-base --is-ancestor HEAD main` returned 0). The worktree was clean. No main branch was modified.

| Surface/state | Before pixelmatch | After pixelmatch | Evidence and next requirement |
| --- | ---: | ---: | --- |
| Standalone editor, toolbar and outline closed-panel frame | 91.6933% | 6.8912% | Measured against G-Cloud 14 p11 through the app-bar refinement. Content and controls still differ. |
| App bar, y0–26 | 19.0272% | 17.6856% | Closed menu labels and group order now match. Other shared-shell controls, positions and text still differ. |
| Formatting toolbar, y27–63 | 7.7300% | 7.7300% | Current crop measured after reopening. Component owner is measuring control density; this frame task does not duplicate its selectors. |
| Outline rail, x0–259/y64–700 | 2.3463% | 2.3463% | Current crop measured after reopening. Width and background match; remaining text baseline/weight and local data differ. Referred to detail owner. |
| App bar and toolbar strip, y0–63 | 15.7457% | 12.4920% | Second-pass boundary-layout comparison. Shared shell control order and text differ. |
| App-bar/toolbar boundary sample | 7.2538% | 2.4811% | Measured x780–899/y20–63. JPEG boundary differences remain. |
| Frame background sample | 95.1306% | 0.0000% | Partial disclosed mask only; not a complete surface match. |
| Outline selected label/dot | N/A in this frame audit | N/A in this frame audit | Visible in p11; component/state agent owns separate pixel measurements and token match. |
| Document headings, paragraphs and object mentions | N/A in this frame audit | N/A in this frame audit | Visible in p11; detail agent owns typography/chip crop comparisons. |
| Editor long-document scroll position and lower sections | N/A | N/A | Evidence-limited frame complete: same white continuous canvas and scrollable document/outline geometry. Native source shows one scroll position only. |
| Home: recent dossier list, filter, empty/loading/failure/no-match states | N/A | N/A | No Dossier home screen in inspected references. Need public Dossier landing-page footage, not Foundry Object Explorer. |
| Object profile: expanded/collapsed sections rail, overview cards, relationship tab, empty/loading/missing object | N/A | N/A | Foundry object-view docs are adjacent references, not evidence for Dossier editor or its own home. Outside this editor frame patch. |
| Object profile More actions menu | N/A | N/A | No matching open public menu found. |
| Text-style native select: open, hovered, focused and selected | N/A | N/A | Reference shows closed formatting selector only. Need public open-selector frame at known platform/scale. |
| Formatting toolbar hover/focus/pressed, undo/redo availability and save status | N/A | N/A | Still establishes resting layout only. Detail/state owners cover behavior but cannot establish unseen visuals. |
| Insert object popover: search, results, no results, loading, keyboard selection | N/A | N/A | Evidence-limited frame complete: container/input follow adjacent light toolbar; bounds and typing tested. Search-state behavior belongs to states owner. |
| Linked objects aside: empty, populated, search, hovered/unlink row and narrow width | N/A | N/A | Evidence-limited completed treatment: 288 px panel uses adjacent light-editor Blueprint tokens; geometry, colors and toggle tested. No public open-aside frame. |
| Open File, View, Navigate and Support menus | N/A | N/A | Evidence-limited frame complete: Blueprint dark menu convention follows adjacent dark app bar. Save/Navigate/Escape tested; no public open-menu pixels. |
| Artifact title editing and caret menu | N/A | N/A | Only resting title in source. Shared file controls owned by shell. |
| Save to, Move, Open file dialogs: folder tree, search/results, errors | N/A | N/A | Not shown by Dossier source. Shell-owned. |
| Share, global search, launcher, user menu, notifications, favorites and recent-item popovers | N/A | N/A | Shared shell surfaces, not shown open in Dossier reference. |
| Off/disabled app, loading editor, failed item load, unsaved/saving/failure states | N/A | N/A | No matching public imagery. |
| Template creation/chooser and source import dialogs added by other branches | N/A | N/A | Public text describes templates but supplies no corresponding screenshot. Need explicit source before claiming match. |
| Drag/drop embedded maps, graphs, document snippets, attachments and nested dossiers | N/A | N/A | Described in public text, not pictured in p11; absent or handled by other feature agents. |
| Narrow/resized viewport, browser zoom, panels open together, long content/metadata | N/A | N/A | Evidence-limited frame complete: Blueprint scroll/stack conventions and long-title control reachability verified locally; no public viewport variants or invented pixelmatch. |

The remaining reference-backed work is residual editor chrome and component styling. Unseen states are evidence-limited rather than pixel-verified; following the operator's rule, owned frame states use Blueprint conventions from adjacent referenced surfaces. No guessed percentages have been assigned to them.

## Strict-gate recheck

Reopened the native G-Cloud 14 figure again, read the current stricter stop rules, checked the team doc and inbox, and re-exercised all six frame browser tests in this session: 6 pass, 34 assertions. The strict gate is **not satisfied**: several directly measured regions remain over 2%, and no reference exists for open overlays.

The worst frame region is the 1165 × 27 app bar at 19.0272%. Its public reference shows File, View, Navigate and Support before a centered artifact title, with classification/status controls at the right. The local functional shell has a different menu inventory, folder breadcrumb, search and notification controls. A browser-only CSS trial moved the existing menus before the centered artifact title, retaining all current controls. This changed the bar mismatch from **19.0272% to 19.0780%**, so it was rejected; no application code was changed for that trial. Hiding working controls or adding inert classification labels to improve a screenshot score would not implement the public product.

The full-width appbar height and toolbar start are already on the source's rows. JPEG-compressed boundary colors vary by row and cannot justify painting a reference-image gradient into functional chrome. Measured empty outline and document margin regions (x180–259/y64–700 and x260–334/y64–700) are both 0.0000% different, but these partial masks do not establish matching menus or contents. Public open-menu recordings and a Dossier-specific shell model are needed for the residual control layout; other appbar agents were consulted before the trial.

## Dossier-specific menu contract refinement

After coordination with the shell and flow owners, changed only the Dossier app's menu inventory to the four closed-menu labels actually visible in the native figure: File, View, Navigate and Support. Existing File > Save and editor Insert remain intact. Navigate uses the existing app-navigation menu; Support uses the existing Foundry navigation command. These open-menu contents are local equivalents, **not** verified public behavior.

Scoped editor CSS now puts the application launcher first, the menu group next and the artifact title between the menus and the remaining right-side controls. It compacts the launcher/menu padding without hiding notifications, file controls, status, search or share. This corrects the evidence-backed labels and group order, unlike the earlier rejected CSS shuffle with seven menu labels.

Same-session native-viewport pixelmatch: app bar **19.0272% → 18.1656%**, full image **6.9431% → 6.9099%**. The residual includes title data, the folder breadcrumb, classification/status controls and search. The small improvement is real but nowhere near the strict under-2% gate. Six Chromium tests and 34 assertions pass, including the reference menu labels/order, File > Save availability, Navigate > Open Gaia availability, active outline color token, Insert popover and panel geometry.

`web/gotham/main.tsx` changed only the Dossier row. The shared header class commit was not cherry-picked because its prerequisite test file conflicted with this branch; the cleanly aborted cherry-pick left no changes. Existing `:has(.gx-ds)` scoping avoids modifying the shared header.

A final controlled app-bar sweep tested launcher widths 30–44 px, menu font sizes 11–13 px, and weights 400/600 on the registered left 260 × 27 crop. The retained crop is 21.64%; the best parameter combination was 19.43% at launcher width 34, 12 px/600. The full-width follow-up confirmed that the 34 px launcher reduces the complete app-bar mismatch from 18.1656% to 17.6856%, and the full editor from 6.9097% to 6.8912%, so the compact width was retained. The real-browser test checks the width and menu order. An absolute 50%-centered title slightly improved the complete bar from 18.1656% to 18.1402% but worsened its 300 × 27 title crop from 11.56% to 12.54%, so that trial was also rejected. A controlled trial hid the generic duplicate Copy link shortcut after Support, retaining File and Quick actions copies. At the native viewport the app-bar mismatch worsened **17.6856% → 17.7206%** while the full screenshot improved only **6.8892% → 6.8836%** because content elsewhere differs. The shortcut was retained: hiding a working action to optimize the unrelated full-image metric would not produce a better app bar. These trials confirm that remaining mismatch is primarily different functional control/content inventory rather than an untried spacing adjustment.

## Short desktop viewport

At 1165 × 100, the open linked-object panel was 36 px high, but its search region extended to y138 and the panel itself could not scroll. It now scrolls within the available desktop pane at viewport heights of 200 px or less. Chromium verifies that the search scrolls fully into view and accepts focus at 1165 × 100. The 1165 × 701 geometry tests, including the open panel at 288 × 637, still pass. The mounted frame suite passed 9 tests and 56 assertions. There is no matching public short-height frame, so before and after pixelmatch are both N/A.

A formatting-toolbar color recheck with the detail owner found `#f6f7f9` was the most frequent native color, accounting for 17,528 of 43,105 pixels across the full toolbar and 2,501 of 2,900 in an empty right-side patch (x1000–1099, y30–58). A lighter single-point sample was not representative. The existing background token was retained, so this check does not change the toolbar pixelmatch scores.

## Final native background recheck

Re-extracted xref 97 directly from the public PDF's JPEG stream and decoded it to 1165 × 701 without resizing. A fresh real Chromium capture with an API-created civilian report measured full editor 6.6828%, app bar 17.8477%, formatting toolbar 7.7555%, outline 2.3826% and boundary sample 4.4129%. These are a new fixture/capture, not an improvement over the earlier report's scores: its text and status differ.

Eleven injected app-bar backgrounds, from `#1e2228` through `#272c33`, all worsened the same registered app-bar crop. The nearest trial was 18.5757%; `#252a31` gave 26.9909%. They were rejected. Native empty pixels x780–899 are uniformly RGB(17,20,25) on rows 0–1 and RGB(17,21,24) on row 24, supporting the existing `#111418` background with JPEG variation. No frame color was changed. Native row 26 and the pale rows immediately below it contain compressed boundary differences; no image-specific gradient was added.

The source was reopened and the full inventory above remains unchanged: only a closed editor with resting menus and selected outline is pictured. Open menus, the linked-object aside, Home, dialogs, hover, loading and error states remain without public comparison images. The strict under-2% gate is not met. The final mounted frame rerun passed 9 tests and 56 assertions. The standalone comparator ran successfully for the real captures. An explicit `FOSSANTIR_FRAME_DIFF_TEST=1` rerun passed all 10 comparator tests and 31 assertions.

## Round 21 independent reference recheck

Re-downloaded the same public G-Cloud 14 PDF, extracted embedded JPEG object 97 directly from its PDF stream, decoded without scaling, and captured the running editor in Chromium at 1165 × 701 and device scale 1. The report fixture here is “Frame verification” with a Summary heading and one paragraph. The native PDF figure has a different report title, outline, body text and saved status, so these scores must not be compared as an improvement against the earlier fixture's percentages.

| Corresponding closed editor surface | Before this round | After this round |
| --- | ---: | ---: |
| Complete editor | 5.5007% | 5.5007% |
| App bar y0–26 | 17.9971% | 17.9971% |
| Formatting toolbar y27–63 | 7.3333% | 7.3333% |
| Outline rail x0–259/y64–700 | 1.7582% | 1.7582% |
| App-bar/toolbar boundary sample | 4.3371% | 4.3371% |

This is a no-code-change audit: the values are identical because no evidence-backed frame correction survives the reference comparison. The app bar's remaining differences are the functional shell's controls and actual report title/status against the native report's controls and title; widths, vertical edges and backgrounds already match the measured figure. Changing its background or hiding working shell actions would improve neither behavior nor faithful layout. The toolbar control inventory belongs to the detail task. The public PDF still depicts only the closed editor, so open menus, linked aside, Home, dialogs and narrow layouts remain N/A rather than silently counted as matched. The strict below-2% whole-screen gate is not met.

The running server was isolated on port 8912 with `fossantir_r21_ref_gotham_dossier_look_frame`. The existing mounted frame suite passed 9 tests and 56 assertions, and the enabled comparator suite passed 10 tests and 31 assertions. No extracted image or screenshot is committed. An additional public-image search for the exact phrases “Dossier” “Linked objects” Gotham screenshot, “Gotham Dossier” screenshot editor, and Gotham dossier report app screenshot yielded no standalone editor or open-state image. The generic “editor screenshot support navigate” query returned unrelated screenshot-editor tools. These do not supply comparable pixels for the N/A surfaces.

## Round 21 menu-spacing correction

An additional controlled trial against the same G-Cloud 14 p11 xref97 image targeted the four closed menu labels visible in the app bar. The prior Dossier-specific menu group had no gap and 8 px button side padding, compressing File, View, Navigate and Support relative to the source. A 45-combination injected-CSS sweep varied group gap and button padding without moving or hiding any other shell control. The 6 px gap plus 6 px side padding option improved both the left bar and full-width strip. A paired real Chromium capture registered to the 1165 × 701 native reference, with only the spacing rule changed between screenshots, produced:

| Closed editor surface | Before | After |
| --- | ---: | ---: |
| Complete editor | 5.4993% | 5.4834% |
| App bar y0–26 | 17.9367% | 17.5234% |
| Launcher and four menus x0–259/y0–26 | 20.5698% | 18.7037% |
| Formatting toolbar y27–63 | 7.3518% | 7.3518% |
| Outline rail x0–259/y64–700 | 1.7582% | 1.7582% |
| Boundary sample x780–899/y20–63 | 3.8826% | 3.8826% |

The menu crop differs by 131 fewer pixels out of 7,020; the complete app bar differs by 130 fewer pixels out of 31,455. This correction is scoped to the mounted editor via `dossier-frame.css`. It retains all four functional menus and all shared controls. The frame browser suite passed 9 tests and 58 assertions, including the measured menu geometry and File/Navigate menu actions. These figures supersede the preceding round-21 unchanged-menu trial for this fixture. They do not establish under-2% parity, and the public source still supplies no open-menu reference.

## Round 21 menu text sizing

A further same-fixture, CSS-only native comparison varied Dossier's closed-menu label size from 11 through 13 px and weight from 400 through 700, retaining the measured 6 px button padding and group gap. The selected 12.5 px regular weight most closely approaches the native four-menu lettering while keeping every control functional. A paired real Chromium screenshot at 1165 × 701, changing only that font-size rule, measured:

| Surface | Before 12 px | After 12.5 px |
| --- | ---: | ---: |
| Complete editor | 5.4818% | 5.4798% |
| Full app bar y0–26 | 17.5234% | 17.4726% |
| Launcher and menus x0–259/y0–26 | 18.7037% | 18.4900% |
| Formatting toolbar y27–63 | 7.3217% | 7.3217% |
| Outline rail x0–259/y64–700 | 1.7582% | 1.7582% |
| Boundary sample x780–899/y20–63 | 3.6932% | 3.6932% |

The mounted frame suite passed 9 tests and 59 assertions, including menu geometry and opened File/Navigate actions. Crops remain well above strict parity; distinct shell controls and report data remain, and no open menu is pictured publicly.

## Branch composition note

The formatting-control teammate's Link and indentation toolbar commit is not an ancestor of this independent frame branch yet. The frame suite passed again (9 tests, 58 assertions) on this branch, but that does **not** verify the future merged toolbar. The native 1165 × 701 bar and responsive geometry measurements here apply to the current frame branch. Once branches are integrated, the frame suite and native comparator should be rerun on the composed toolbar; the Link control and its specific rendering remain the detail teammate's scope.

## Responsive frame follow-up

With the corrected menu spacing in place, a real Chromium follow-up at viewport widths 1165, 930, 776, 583, 390 and 320 px exercised the editor with Linked objects closed and open. In every case the editor body and document root scroll width equaled the viewport width. The 930 px side-by-side state kept 382 px for the document with the panel open; at 776 px and below the panels stacked, leaving a full-width document and a reachable object search. This adds no pixelmatch claim because the public figure is 1165 × 701 only and supplies no zoomed or narrow state. A second mounted check at 1165, 930, 801, 800, 600 and 320 px with a 300-character file title and a 150 px viewport height kept document-root width equal to the viewport. The toolbar scrolls horizontally below 600 px rather than widening the page; its linked-objects toggle remains reachable. The owned frame suite passed 9 tests and 58 assertions in this check. No speculative layout change was retained from either audit.

## Evidence-limited Insert search popover

No inspected public reference shows Insert opened. After renewed searches and coordination with the states owner, its popover now follows the adjacent pale formatting toolbar and the linked-object search field: pale `#f6f7f9` container, white input, dark text and Blueprint blue focus ring. The object search results and keyboard state remain owned by the states task. This is an evidence-limited convention match, not a reference pixelmatch; before and after are N/A. The mounted frame suite passes 9 tests and 61 assertions, including the input colors, open-popover bounds and real text entry.

## Evidence-limited app-bar menus

Renewed public queries still supply no open File, View, Navigate or Support frame. Following the operator's rule, these surfaces are counted as evidence-limited completed convention matching: their shared Blueprint dark menu treatment follows the adjacent dark app bar, with 4 px container padding, 26 px minimum row height, 14 px icons and visible focus/hover/selected tokens. The mounted frame test exercises File > Save and Navigate > Open Gaia availability and Escape dismissal. No shared shell styling was changed and no public pixelmatch percentage is claimed for these menus.

## Evidence-limited Linked objects aside

The public PDF, four reviewed videos, official website/docs pages and renewed exact-image queries do not expose an expanded Linked objects panel. Following the operator's evidence-limited rule, its former dark styling was replaced with Blueprint light conventions from the directly adjacent, source-matched formatting toolbar and editor canvas. Panel and header use `#f6f7f9`, dividers use `#d3d8de`, the search field is white with a Blueprint blue focus ring, labels use the editor's dark/muted text tokens and rows use the toolbar's `#e5e8eb` hover fill. This is completed convention matching, not a public-footage pixelmatch; before and after remain N/A. The native-width and responsive geometry stays unchanged. The mounted frame suite passes 9 tests and 60 assertions, including the panel's computed colors, 288 × 637 desktop bounds, narrow stacking and short-window search reachability.

## Polish: search field insets

A viewport polish pass found both Dossier object-search fields were narrower than their containers. Blueprint's inline Popover target and the shared 260 px object-search width left the Linked objects field 187 px wide in a 263 px content row, and the Insert field had 8 px left but 52 px right inset. Scoped Dossier frame CSS now makes both Popover targets and search groups fill their padded containers. Chromium confirms equal 12 px insets for the aside search at 1165, 800 and 320 px, and equal 8 px insets for Insert. The mounted frame suite passes 9 tests and 64 assertions. These are local polish fixes; the public source does not show either open state, so pixelmatch remains N/A.

## Long-title desktop frame

A real Chromium report with a 385-character saved title was opened at 1165, 1000, 900 and 801 px viewport widths. On each desktop-sized viewport, app-bar scroll width equaled viewport width; Share and search stayed fully inside the visible frame. The artifact title shrank from 382 to 144 px without pushing those controls offscreen. The already tested ≤800 px bar scroll behavior remains intentional. The G-Cloud 14 figure shows only a short title at 1165 px, so this is a usability check with before and after pixelmatch N/A, not a claim that long-title behavior reproduces public footage. No code change was needed.

## Additional standalone editor inset

An independent public-source audit found [Secure Collaboration](https://archive.org/download/palantir-papers/Palantir_for_Secure_Collaboration__1_.pdf), PDF page 3, “Dossier” section, embedded JPEG xref 20 at 442 × 286. The image was extracted and viewed at its native size. It is a genuine standalone editor, not an embedded report. It shows a dark application/folder rail, a white Outline column, a pale toolbar and a white document page within a light-gray workspace. Menus and the linked-object aside are closed. No usable focus/hover/loading state or selected-outline dot is visible at that resolution. PDF metadata dates this document to December 2022.

This is a different, older editor generation from the sharper G-Cloud 14 xref97 primary reference. Its 442 px image is a downscaled desktop screenshot, not evidence that the application was used at a 442 px browser viewport. Therefore rendering our narrow responsive editor at 442 px and treating the result as a valid pixelmatch would misregister the source. The inset corroborates light editing surfaces and dark chrome but does not justify replacing the newer continuous white canvas with an older page workspace. Its full-frame comparison is N/A for the current generation rather than an invented score. No source pixels are committed.

## Other public imagery

The public [Europa page](https://www.palantir.com/platforms/gotham/europa/) mentions Dossier as an existing collaboration tool. The page exposed ten distinct static image URLs. The decodable images were reviewed in a contact sheet, with OCR used to check screenshot labels. They show Map, release branding and unrelated marketing material. None shows the Dossier editor, Linked objects pane or an open Dossier menu. Its seven embedded media entries include Chat, full-motion video, ship detection, a general Gotham introduction, and explanatory clips, but none is labeled as Dossier. The introduction was not downloaded or inspected because the four-video limit had already been reached; the page inventory alone does not establish what appears in that clip.

The same service definition has embedded app screenshots on pages 6–15 and 24. Object 97 is Dossier. Other agents extracted additional lossless images from the same PDF. The image index was shared on the main board for reuse by the other app teams.

Renewed public image search also found third-party Software Advice, Substack and four Crozdesk Gotham screenshots. The Crozdesk native files (564 × 376, 900 × 600, 900 × 600 and 825 × 550) were viewed directly and OCR-screened; they show legacy map, histogram, graph and person-search interfaces, not Dossier. Searches for exact Dossier labels, “Linked objects”, “OPORD 22-02” and “Possible Coup in Tereshia” returned no additional editor image.

Checked the OCR inventory of all eight service-definition PDFs in the public archive. Only the 2020 Defence Intelligence schematic, duplicate 2022 software/support definitions and the 2024 Gotham definition mention Dossier; the other 2020, 2024 Foundry and 2024 support PDFs supply no Dossier editor image.

Also inspected the public 2020 Defence Intelligence service definition (`246057090713388-service-definition-document-2020-07-13-1352.pdf`, page 7). Its 394 × 276 Dossier graphic is a simplified schematic marketing illustration rather than an application screenshot, so it cannot be pixel-registered against the editor.

Also inspected the public 2022 G-Cloud service definition (`316446721604546-service-definition-document-2022-05-18-0026.pdf`, byte-identical to archive file `849663461724356-service-definition-document-2022-05-18-0034.pdf`). It mentions Dossier on PDF pages 10, 71 and 76, but none of those pages contains a product screenshot. It adds descriptive text only and cannot supply a second editor state.

Also inspected the newer [January 2026 G-Cloud 15 definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf). Pages 16–17 contain 1203 × 616 Chat and Gaia images and a textual Dossier description, but no standalone Dossier editor image. It does not supersede the measured G-Cloud 14 editor reference.


## Round 22 desktop Search frame

Re-downloaded the public G-Cloud 14 source above and extracted page 11 xref97 without resizing. Renewed public video searches for Dossier editor demo, Gotham Dossier developer deskside and AIPCon Dossier report did not identify a new standalone editor. No additional video was downloaded, preserving the four-video limit.

At the native 1165 × 701 viewport the source has a compact, unboxed Search at the right edge. Ours used a 140 × 24 px filled, bordered search. The editor-only desktop override now uses a 112 × 20 px transparent resting field and increases its left margin by 28 px. Total allocated width is unchanged, so menus, artifact title and other controls are not displaced. Keyboard focus retains the existing Blueprint focus ring. The ≤800 px frame and all other apps are unchanged.

A paired real Chromium comparison captured the committed CSS, then restored only the old Search properties in the same page. Pixelmatch threshold remains 0.1 with default antialias exclusion. The fixture uses the source title and heading labels but civilian paragraph text; different body, shell controls, author/status and presence data are not a match. Side-by-side, overlay and diff images were examined.

| Registered surface | Before | After |
| --- | ---: | ---: |
| Full 1165 × 701 editor | 5.9469% | 5.9062% |
| App bar y0–26 | 17.2596% | 16.2041% |
| Rightmost Search region x1011–1164/y0–26 | 27.2968% (1135/4158) | 19.3122% (803/4158) |
| Launcher and menus x0–259/y0–26 | 18.4900% | 18.4900% |
| Formatting toolbar y27–63 | 7.3773% | 7.3773% |
| Outline x0–259/y64–700 | 1.6423% | 1.6423% |
| Boundary sample x780–899/y20–63 | 3.8636% | 3.8636% |

The residual app bar still fails the strict under-2% gate. Source classification/status icons, breadcrumb/title positioning and shared-shell controls remain different. No controls were hidden and no inert source labels were introduced. This is an incremental frame improvement, not 1:1 certification. Open overlays and unsupported states retain N/A from the inventory above.

`server/test/gotham-dossier-frame.test.ts` passed through the slot limiter: 10 tests, 71 assertions, including Search bounds, typing, focus ring and Escape clearing, plus prior native/narrow/panel checks. An initial pre-change run saw a narrow bar scroll assertion return zero; a diagnostic replay measured 795 px scroll and passed without changing the assertion, and the final owned suite passed unchanged. The first server launch lacked `FOSSANTIR_ADMIN_USERNAME`, causing authentication to fail; supplying the required bootstrap username resolved it. Biome 2.3.6 crashed during warning output; cached Biome 2.6.9 `check --write --diagnostic-level=error` passed both touched files with no fixes, reporting the existing config-version notice. Code commit: `01503f7ac`.

An additional long-title browser regression checks 1165, 1000, 900 and 801 px viewports with a 416-character report title. Search and Share remain inside the bar, Search can be focused, and there is no horizontal overflow. All 11 tests and 97 assertions pass through the limiter. The original Biome 2.3.6 also passes with `--diagnostic-level=error`; the earlier crash was in warning reporting. Responsive comparison remains N/A, since the reference shows only 1165 px.

A further narrow-frame audit opened Insert at 240 px after scrolling the toolbar. The popover stayed 320 px wide, so its search input ended at x312 and was 72 px outside the viewport; at 320 px it fit exactly. The scoped frame CSS now caps the container at the viewport width. A real Chromium regression checks 320 and 240 px, keeps 8 px left and right insets, types in the field, and restores the desktop viewport even on failure. It failed before the CSS change and now passes with the full 12-test, 103-assertion frame suite. No public narrow-width Insert capture exists, so this is a usability repair and pixel parity remains N/A.

The frame comparator now emits the registered Search crop alongside the other regions. A synthetic one-pixel check pins its coordinates, dimensions and denominator; 10 comparator tests and 35 assertions pass. Renewed public image queries for Gotham Dossier toolbar, collaborative Dossier screenshots and documentation images found no comparable open Insert or Linked objects view.

Port 8912 was stopped and all task reference, capture and diff files were removed. No footage assets are committed.

The initial database cleanup completed before the Insert audit reopened the isolated database. The final DROP request initially waited in PostgreSQL CheckpointDone/object waits after a 120-second client timeout. It later completed without terminating any unrelated session; a fresh catalog query returned zero task databases.

On restart, direct public documentation checks of `/docs/gotham/dossier/`, `/docs/foundry/dossier/`, `/docs/gotham/dossier/overview/`, `/docs/foundry/gotham/dossier/` and `/docs/foundry/gotham/dossier-overview/` all returned HTTP 200 bodies labeled “Page Not Found”. None supplies the missing open-panel/menu frame. The comparator was revalidated through the limiter: 10 tests, 35 assertions pass.


## Object profile frame containment

The detail owner reported an object-profile header overflow and zero-width property cards at 320 px. This surface has no comparable public Dossier profile screenshot, so before and after product pixelmatch are N/A. A real authenticated Chromium run on port 8912 reproduced a 3,144 px header scroll width inside an 867 px desktop header using a long unbroken object title. The existing fixed 298 px navigation column also left only 22 px of page width at a 320 px viewport.

`d84e436a5` scopes all new rules to the Dossier shell in `dossier-frame.css`. Desktop profile title and key text truncate within their own flex track while action controls keep their widths. At 800 px and below the profile uses a stacked navigation/page frame, a bounded scrollable section rail, wrapped action rows and single-column card and metric grids. No shared `gotham.css` or JSX was changed. The actual editor layout and native reference geometry remain unaffected.

The browser regression uses a routed long-title object response and the real app frame. It verifies header scroll width equals client width, More actions remains within 1165 px, and the Properties card remains at least 240 px wide at 320 px without profile overflow. It also checks that New dossier is reachable. A separate persisted-report regression links a long object primary key and confirms the 240 px linked-object aside keeps the label clear of Unlink and its search focusable; no further aside CSS change was necessary. The complete frame suite passes 14 tests and 117 assertions; Biome 2.3.6 passes. These are local containment fixes, not evidence of undocumented product responsiveness or a passing 1:1 comparison.

Port 8912 is stopped and task scratch is removed. The isolated database DROP waited in shared PostgreSQL CheckpointStart/CheckpointDone and then completed. A fresh catalog check confirms the task database is absent; no unrelated sessions were touched.


## Short narrow object profile

A mounted production-CSS profile at 320 × 300 exposed only 32 px of card scroll area under the stacked navigation and wrapped action header. No public same-state profile image exists, so product pixelmatch is N/A before and after. Rather than shrinking action targets or hiding sections, the profile now scrolls as one frame at widths ≤800 px and heights ≤400 px. The card region keeps its natural height and the navigation/header can scroll out of view. Desktop and ordinary-height responsive profiles are unchanged.

`server/test/gotham-dossier-profile-frame.test.ts` builds the actual Dossier component, loads Blueprint plus production frame CSS, and serves routed profile data to Chromium. The initial test failed with a 32 px card viewport; after the fix it passes 1 test and 10 assertions. It verifies a visible Properties heading, a ≥240 px card, a genuinely scrollable whole frame, More actions → Copy link reachability after scrolling back, and a 320 px rail when collapsed and expanded. Biome passes. This is usability-only, not a claim that the unseen profile matches public footage.


## Intermediate profile widths

At 801 px the fixed desktop navigation leaves a 503 px header, while its action row required 576 px. The actual-component regression reproduced that overflow before the fix. From 801 through 1000 px the profile header now wraps its action controls onto a second row and its card/metric grids use two columns. The native 1165 px frame is unchanged. The mounted profile test verifies header scroll width equals client width and More actions remains inside the viewport at 801, 900, 1000 and 1165 px; it passes 1 test and 18 assertions including the earlier short/collapsed cases. Biome passes. No public intermediate-width profile image exists, so before/after pixelmatch remains N/A and this is not counted as matching footage.


## Final direct-frame recheck

Reopened the original G-Cloud 14 page 11 embedded xref97 at its native 1165 × 701 size and paired it with a fresh authenticated Chromium report at the same viewport. The source figure shows a **closed** editor: File/View/Navigate/Support resting menus; right-aligned Search; pale closed formatting toolbar; 260 px white outline rail with a selected heading; continuous white document surface; no open linked aside, menu, modal, tooltip, error or loading state. The native app bar still differs by 16.2041%, the fixed Search region by 19.3122%, the toolbar by 7.3820%, the outline by 1.6423%, and the whole differently worded report by 5.9065%. These are the current fixture's measured values and cannot be equated with the earlier paired CSS before/after measurement using another status/timing. A one-off browser-only separator removal tested the Search region 19.3122% → 19.0957% and app bar 16.2041% → 16.1755%. The gain is marginal, the crop still fails 2%, and no production rule was retained. Other open states remain evidence-limited and follow adjacent Blueprint conventions, as inventoried above. This is **not** 1:1: the app bar and formatting toolbar have real reference pixels and still fail the strict under-2% gate. A different functional shell/control inventory and report data, plus component-detail residuals, remain unresolved; no speculative hiding or inert source controls were added to game a pixel score.

The comparator safety suite last passed 10 tests/35 assertions and the mounted profile frame passed 1 test/18 assertions. All changes are committed. Port 8912 and task scratch are removed. The isolated database DROP started after this recheck and is queued behind shared PostgreSQL CheckpointStart; it is not yet claimed absent.

## Round 23 short profile boundary audit

A fresh mounted-component audit reproduced a dead scroll region at 240 × 401: the stacked section rail and wrapped profile header left only a 9 px inner content strip, while wheel input over the header could not move the profile toward Properties. At 240 × 400 the existing whole-frame short-window rule made the same content reachable, exposing a one-pixel breakpoint cliff. Raising that cutoff to 480 px only moved the defect: at 240 × 481, wheel input over the header could move neither the outer profile nor the inner 89 px content region. The stacked profile now consistently uses the outer profile as its sole vertical scroller at every height, while the desktop side-by-side frame keeps its independent content scroller. A real Chromium regression starts at the top, wheels over the header at 240 × 401, 481 and 600, and verifies that the outer profile scrolls and Properties enters each viewport.

A follow-up found the same trap on the desktop side of the breakpoint at short heights. At 801 × 170 the wrapped profile header left only 10 visible pixels of the nominal 50 px content scroller; at 801 × 160 none was exposed, and wheel input over the header could not reach Properties. Desktop profiles at 801 px and wider now temporarily use the whole frame as the vertical scroller at heights through 240 px, while ordinary-height desktop profiles keep their independent content region. The mounted regression wheels over the header and reaches Properties at 801, 1000 and 1165 × 170. The complete profile test passes with 30 assertions. The public references contain no narrow or short object-profile frame, so before and after pixelmatch remain N/A and these are usability repairs rather than visual-parity claims.

The Home frame itself remained contained with populated Recent and Templates sections across 200, 240 and 320 px widths and 160, 240 and 500 px heights. Opening Object profiles at 200 × 160 exposed a shared search-portal defect: a long result made the menu 637 px wide, its top began below the viewport at y165, and every result was pointer-unreachable. The shared object search now flips above its field, prevents overflow on both axes without tethering, and gives its menu a viewport-bounded width and height. Independent review caught an initial follow-up where the viewport-shifted long menu overlapped the query field. A Popper read-phase modifier now bounds the menu to the larger of the available space above and below the field before placement, with an explicit 8 px offset preserving a gap and keeping the query clickable. A second review moved the input's scroll ancestor while results were open: placement correctly recomputed, but the active twelfth option stayed outside the scrolled viewport. Active options now scroll into the menu with direct offset calculations on both keyboard changes and Popper geometry updates, including viewport resize; a one-pixel allowance covers fractional menu bounds. Chromium verifies the real Insert search menu stays completely inside 1165 × 701, 320 × 701 and 200 × 160 without intersecting the field; eleven ArrowDown keys keep the final active option visible; selection and two-stage Escape focus behavior still work. A separate 12-hit Home probe keeps the query as the hit target at 320, 240 and 200 × 300, and an ancestor-scroll probe records zero overlap across top/bottom flips. When the viewport has less than one option of available space, the menu now closes and exposes `aria-expanded=false`; ArrowDown and Enter cannot silently select an invisible option. Resizing back restores results. The three-size Insert test passes 57 assertions, including this zero-space guard. No public open search menu exists, so product pixelmatch is N/A.

A fresh native comparison re-downloaded G-Cloud 14 page 11, decoded embedded JPEG object 97 without scaling, and mounted the production shell and bundled 400, 600 and 700 fonts at 1165 × 701 with mocked responses for the “Frame verification” report. None of this round's responsive or search fixes alters the resting desktop editor, so before and after are identical in this check: complete editor 5.3546%, app bar 16.5347%, launcher and menus 19.6581%, Search 19.1919%, formatting toolbar 6.7486%, outline 1.7975% and boundary sample 4.2235%. Because this capture uses mocked APIs and a different saved status, it is recorded separately from the earlier authenticated captures rather than claimed as a visual improvement. Inspecting the side-by-side app bar and toolbar overlay confirms the residual comes from different working shell controls, report title/breadcrumb, formatting icon inventory and edit status, not from frame bounds or background colors. Temporary PDF, extracted PNG, screenshot and diff artifacts were deleted after inspection.

A final short-frame audit found top-level dossier and object load failures rendered a bare NonIdealState inside the shell's clipped main region. At 320 × 100, Retry and All dossiers were outside the visible 68 px workspace with no scrolling path. The Dossier shell now gives only its direct failure pane a bounded vertical scroller. Mounted Chromium focuses Retry for both failure types, verifies focus scrolls it fully into view, and follows All dossiers back to Home. This error frame has no public reference, so product pixelmatch is N/A.

A narrow app-bar audit found scroll position leaking across client-side Dossier surfaces because the same AppBar node remains mounted while editor/profile/Home geometry changes. At 320 px, scrolling the long editor bar to Share then navigating editor → profile → editor retained/clamped `scrollLeft` from 766 to 355, returning with the launcher and menus at x−321. AppBar now derives only the Dossier surface identity from its existing route subscription and resets horizontal scroll synchronously when that identity changes; its query parsing uses the same non-empty dossier, then non-empty object precedence as the Dossier renderer. Title, file, empty parameters and unrelated query updates do not misclassify or reset an intentional same-surface scroll. The native 1165 px frame is unchanged. The server-backed frame regression marks the persistent header node, navigates editor → Home → browser Back at 320 px and checks both scroll restoration and File visibility. No public narrow navigation sequence exists, so product pixelmatch is N/A.

Final authenticated verification reopened the assigned isolated database, started the real server on port 8912, and ran all 14 frame tests successfully with 121 assertions. The opt-in comparator safety suite also passed 10 tests and 35 assertions. The DB-free frame/AppBar/profile/error/Insert suite separately passes 6 tests and 102 assertions, and shared ObjectSearch keyboard/race/consumer checks pass. Port 8912 was stopped by port afterward. The database DROP initially waited on the shared PostgreSQL CheckpointDone event, then completed; a fresh catalog query confirmed the task database absent.

## Round 24 desktop Search ordering and inner divider fix

Re-downloaded the public G-Cloud 14 service definition (`801146272055049-service-definition-document-2024-11-26-1253.pdf`) and extracted page 11 embedded JPEG xref 97 at its native 1165 × 701 size without resizing. Renewed public video searches (`yt-dlp` query for Gotham Dossier demo) and public documentation check (`/docs/gotham/dossier`, returning Page Not Found) supplied no additional standalone editor or open-state imagery; no video was downloaded.

Comparing the live authenticated editor on port 8912 against xref 97 revealed a concrete regression caused by the shared shell appending `<AccountMenu />` (38 px, `.gx-bar-account`) after `.gx-bar-search` in `web/gotham/main.tsx`. Because `web/gotham/dossier-frame.css` assigns `order: 4` to all app-bar children by default, `<AccountMenu />` landed at the far right edge (`x=1127..1165`), displacing `.gx-bar-search` left from `x=1047` to `x=1009`, breaking `server/test/gotham-dossier-frame.test.ts`, and regressing the registered Search crop (`x1011–1164/y0–26`) from 19.3122% to 26.3829%. In addition, the shared `.gx-bar-search .bp6-input-group` rule drew a 1 px `#383e47` vertical divider between the search icon and input that is absent from the unboxed Search in xref 97.

Commit `b1ad0b4bf` updates only `@media (min-width: 801px)` in `web/gotham/dossier-frame.css`: it sets `order: 5` on `.gx-shell:has(.gx-ds) .gx-bar-search` and `border-left: 0` on `.gx-bar-search .bp6-input-group`. Desktop Search returns to `x=1047..1159` (`112 × 20`), `<AccountMenu />` sits immediately before it at `x=973..1011` (avatar `x=981..1003`, aligning with the reference blue user icon at `x=981..999`), and the stray inner divider is removed. Narrow (`<=800 px`) layouts and other apps are unchanged. A separate browser-only trial that hid all app-bar `.gx-bar-divider` elements worsened the full app-bar crop (`17.1006% → 17.1642%`) and was rejected.

A paired live authenticated Chromium capture at 1165 × 701 (`deviceScaleFactor: 1`, real PostgreSQL database on port 8912, report “Frame verification” with Summary heading and one paragraph) captured the committed CSS and then reverted only the two new Search rules on the same page. `scripts/dossier-frame-diff.mjs` (pixelmatch threshold `0.1`, default antialias exclusion) measured:

| Registered surface | Before | After |
| --- | ---: | ---: |
| Complete 1165 × 701 editor | 5.4666% | 5.4584% |
| App bar y0–26 | 17.3136% | 17.1006% |
| Launcher and menus x0–259/y0–26 | 18.4900% | 18.4900% |
| Rightmost Search x1011–1164/y0–26 | 26.3829% | 18.9755% |
| Formatting toolbar y27–63 | 6.9737% | 6.9737% |
| Outline rail x0–259/y64–700 | 1.8138% | 1.8138% |
| Boundary sample x780–899/y20–63 | 3.6364% | 3.6364% |

Side-by-side, overlay and diff PNGs were visually inspected and deleted after verification. A follow-up mounted Search internal-padding sweep (`padding-left: 24–30 px`, keeping `.gx-bar-search` at `x=1047, width=112`) nominally lowered the Search crop (`19.3843% → 17.2439%`) but was rejected because it created an asymmetric focus ring with 28 px of empty space and cut typing room while leaving the crop far above 2%. A native bottom-border recheck sampled `x780–899`: rows 23–24 were uniformly `#111518`, row 25 `#121619`, row 26 `#2f3336`, then JPEG halo rows `#e9edf0`, `#f0f4f7`, `#f5f9fc`. Injecting only border color `#2f3336` or `#2f343c` instead of `#252a31` changed the mounted app-bar crop by just one pixel (`18.0862% → 18.0830%`) and left the boundary crop unchanged at `4.6023%`; adding a toolbar top inset shadow also made no difference. Those paint trials were rejected as negligible JPEG-edge fitting, not a substantive frame correction. The strict under-2% gate remains **unmet**: the app bar (17.1006%), Search (18.9755%), launcher/menus (18.4900%), formatting toolbar (6.9737%) and complete editor (5.4584%) retain non-trivial residuals from distinct functional shell controls, title/breadcrumb structure, formatting icon inventory and report content. Open menus, linked-object aside, Insert popover, Home, object profile, dialogs and responsive/short states have no matching public frame and remain N/A rather than certified 1:1.

Verification through `slot.sh`:
- `server/test/dossier-frame-diff.test.ts` (`FOSSANTIR_FRAME_DIFF_TEST=1`): 10 pass, 0 fail, 35 assertions.
- `server/test/gotham-dossier-appbar-frame.test.ts` (real `web/gotham/main.tsx` + `dossier-frame.css` with `AccountMenu` at 320 × 500 and 1165 × 701, asserting narrow scroll reset, desktop Logo/Menus/Artifact order, `search.x ≈ 1047`, `width = 112`, `account.right < 1047`, `borderLeftWidth = 0px`, and public snapshot bar Logo/Divider/Artifact/Spacer/Sign in order): 1 pass, 0 fail, 17 assertions.
- `server/test/gotham-dossier-error-frame.test.ts`: 1 pass, 0 fail, 8 assertions.
- `server/test/gotham-dossier-profile-frame.test.ts`: 1 pass, 0 fail, 30 assertions.
- `server/test/gotham-dossier-frame.test.ts` against port 8912 timed out in its `beforeAll` setup hook (`login()` + Chromium launch) under shared-host load averages 408–527; its desktop Search assertions (`x = 1047`, `width = 112`, `height = 20`, `account.x = 973 < 1047`, `borderLeft = 0px`) were verified both in the live port-8912 Chromium capture and in `gotham-dossier-appbar-frame.test.ts`.
- Biome 2.3.6 (`check --write --diagnostic-level=error`) reported zero errors on all touched code/test files.

A follow-up public-link audit (`b3cafd50a`) found that the Dossier editor bar reorder rules also matched `PublicBar` (`.gx-bar-public`) on `/s/<token>` snapshots, moving the logo divider after the title (`x=1093` next to Sign in) and hiding `.gx-bar-spacer`. Scoping the reorder rules with `> .gx-bar:not(.gx-bar-public) > ...` preserves the authenticated desktop editor layout and specificity while keeping public snapshot bars in Logo, divider, title, spacer, Sign in order. The mounted Chromium test reproduced the failure (`divider.right = 1093.25` vs `<= 477.28`) before the fix and passes 1 test and 17 assertions after. A compact follow-up (`3fd4ee2e7`) reproduced a 487 px app bar scroll width at a 320 px viewport with a long published title. The public artifact now shrinks and ellipsizes instead of pushing Sign in offscreen. The mounted app-bar regression passes 20 assertions, including the 320 px scroll bound and Sign in position; desktop layout is unchanged. Public snapshot bars have no matching public footage frame, so product pixelmatch is N/A.

A forced-colors and focus-containment audit (`c3a04d20d`, `b92e0f116`, `f56ec058c`, `6d3eca23e`) reproduced missing focus indicators, search-field borders, toolbar separators and active toolbar toggle cues under `forced-colors: active` (where Chromium strips `box-shadow`, collapses background-only `.gx-ds-sep` dividers and `.gx-ds-tool.gx-on` fills to `Canvas`, and suppresses input outlines via Blueprint's `.bp6-focus-disabled :focus`), plus top-edge clipping of the first linked object's keyboard `:focus-visible` ring inside `.gx-ds-panel-list` (`focusTop = 134` vs `listTop = 138` due to zero top padding on `overflow: auto`). Added `padding-top: 4px` on `.gx-ds-panel-list` and `@media (forced-colors: active)` rules in `web/gotham/dossier-frame.css` giving desktop `.gx-bar-search:focus-within` and `.gx-ds-insert` / `.gx-ds-panel` `.bp6-input-group:focus-within` a `2px solid Highlight` outline, the Insert and Linked objects inputs a `1px solid ButtonBorder` border, `.gx-ds-sep` a `1px solid ButtonBorder` left border with `box-sizing: border-box` so separators remain 1 px wide, and `.gx-ds-toolbar .gx-ds-tool.gx-on` `background-color: Highlight; color: HighlightText;` (leaving `:focus-visible` outlines intact). Closed-editor pixels are unchanged; `server/test/gotham-dossier-frame-hc.test.ts` failed before each fix and passes 1 test and 14 assertions after, including `7a5123269` coverage of the active Linked objects toolbar cue while pointer-hovered/focused and after blur. Forced-colors and open-aside focus states have no matching public reference, so product pixelmatch is N/A.

A populated Insert popover audit (`62f9511f3`) reproduced vertical overflow with 8 dossiers and 8 maps: at `1165 × 300`, `.gx-ds-insert` extended to `y = 769` (`469 px` below the viewport) with no scrollbar. Adding `max-height: calc(100vh - 72px); overflow-y: auto; overscroll-behavior: contain;` to `.gx-ds-insert` in `web/gotham/dossier-frame.css` keeps the popover within the viewport. The change leaves the separate portaled `ObjectSearch` implementation and existing 8 px padding rules untouched. The original regression failed before the fix (`bottom = 769` vs `<= 300`). The expanded `server/test/gotham-dossier-insert-frame.test.ts` (`bc7254727`) passes 3 tests and 21 assertions under the standard 60-second per-test limit. It checks scrolling to the last attachment and verifies that the object-result portal stays vertically within the viewport without overlapping the search field at `1165 × 701`, `1165 × 300`, and `320 × 300`. Open Insert popovers have no matching public frame, so product pixelmatch is N/A.

A later combined standard-limit rerun was host-limited: the Insert `1165 × 701` and `1165 × 300` cases timed out in `page.goto` before assertions, while Insert `320 × 300` and the forced-colors frame case passed. The outer 300-second command deadline expired during AppBar verification. This does not replace the earlier isolated passing results and is not a fresh combined-suite pass; no assertions or timeouts were weakened. A subsequent standard-limit rerun of only `gotham-dossier-insert-frame.test.ts` and enabled `dossier-frame-diff.test.ts` passed all 13 tests and 56 assertions, including every Insert viewport and every comparator safety case. Separate standard-limit checks also passed AppBar (1 test / 20 assertions), short load error (1 / 8), object profile frame (1 / 30), and forced-colors frame (1 / 14). No runtime, screenshot, or native-reference score changed in these verification-only reruns. A final real-server pass on port 8912 reached 13 passing frame cases, including desktop Search, native frame geometry, panels, long labels and profile containment. Its narrow Insert case timed out waiting for the search field after opening; the outer 240-second deadline expired after the last case. It is not reported as a full live-suite pass. The server and isolated database were removed afterward.

The short load-failure check gained a scroll-origin assertion for both dossier and object failures (`efbf0a3a5`). At `320 × 100`, Retry was reachable by scrolling, but the error icon started at `y = −29`, above the pane's scroll origin at `y = 32`. Using `justify-content: safe center` keeps ordinary panes centered and places oversized content at the scroll origin. Chromium reproduced the clipped icon before the change and passed the expanded test afterward (1 test, 10 assertions). No public load-failure frame was found; pixelmatch is N/A.

Port 8912 was stopped by port, `/tmp/ref-ref-gotham-dossier-look-frame` was deleted, and `fossantir_r24_ref_gotham_dossier_look_frame` was dropped. No footage, extracted reference images or screenshots are committed.

## Round 25 frame recheck

The modern standalone reference remains the G-Cloud 14 page 11 embedded JPEG xref 97 at its native 1165 × 701 pixels. The public Dossier documentation paths were checked again and still return Page Not Found. The public Europa page does not expose a Dossier editor still. The older Secure Collaboration xref 20 remains useful only as corroboration of the light editing surfaces: it is a different editor generation rendered as a 442 × 286 desktop inset and cannot be registered as a 442 px browser viewport. A newly surfaced official Secure Collaboration image supplies an expanded **Activity** panel, not the expanded Linked objects panel previously sought. The same official site's separate 1362 × 1152 Secure Collaboration whitepaper asset was inspected and is only marketing art with angled printed sheets, not another application frame. In its 1921 × 1081 laptop composite, the editor UI occupies approximately `(365, 68, 1174, 717)` and Activity occupies `(1287, 133, 252, 652)`, about 21.5% of the visible editor width. The composite's dark top bar is about 46 px, its NOTIONAL DATA strip 19 px and its light formatting toolbar 29 px; these are raster measurements after laptop compositing, not native CSS dimensions. Activity uses approximately `#20242a`, cards `#30363e`, a two-row `#282c31` / `#292c32` header divider and a 1–2 px visible edge. It contains a reply control, a resolved thread and a New divider. The image has an outer application tab and darker panel chrome, so it is a different generation and state from G-Cloud 14 xref 97 rather than a valid same-state pixel baseline. At the start of this round local Dossier had no comments/activity model or Activity panel; the source-backed implementation below now closes that gap with persisted threads, resolved state and author/audit events rather than inert panel chrome. Home, Linked objects, Insert, menus, dialogs, the object profile, failures and responsive layouts still have no corresponding public image. Exact image searches for `Gotham Dossier "Linked objects" screenshot` and `Gotham Dossier "OP THUNDERSTRIKE"` returned no results. Searching for a Dossier outline or report template returned Foundry Notepad and Reports documentation images; those are different applications and were not substituted for a Gotham Dossier reference.

No frame production change was retained in this pass. The current frame already has the source-backed 27 px app bar, 37 px pale toolbar, 260 px outline, continuous white document surface, x340 document text origin and right-aligned 112 × 20 Search at the exact native viewport. Reopening the existing registered comparison therefore leaves the most recent authenticated before and after values unchanged:

| Registered surface | Before | After |
| --- | ---: | ---: |
| Complete 1165 × 701 editor | 5.4584% | 5.4584% |
| App bar y0–26 | 17.1006% | 17.1006% |
| Launcher and menus x0–259/y0–26 | 18.4900% | 18.4900% |
| Rightmost Search x1011–1164/y0–26 | 18.9755% | 18.9755% |
| Formatting toolbar y27–63 | 6.9737% | 6.9737% |
| Outline rail x0–259/y64–700 | 1.8138% | 1.8138% |
| Boundary sample x780–899/y20–63 | 3.6364% | 3.6364% |

These values are intentionally not described as 1:1. The app bar and toolbar remain above 2% because the local functional shell has different breadcrumb, title, account, status and formatting-control content, while the complete image also contains different civilian report text. Hiding working controls or copying source data would not close a frame-layout gap. The outline rail is the only complete registered frame region below 2%; partial empty-background masks do not establish control parity. Every surface without corresponding public pixels remains N/A, not zero.

A coordinated detail-owner paint trial sampled the native toolbar separators at `#dfe0e2` and `#e2e3e5`, rather than the frame's general divider token `#d3d8de`. The retained toolbar-scoped `.gx-ds-toolbar .gx-ds-sep` rule deliberately has higher specificity than this file's later single-class rule, so no duplicate frame override is needed. On the mounted production cascade it improves formatting controls 7.3337% → 7.1466%, toolbar through Insert 8.0832% → 7.8794%, and the complete toolbar 6.3543% → 6.2406%. A 20 px separator-height trial gave no further reduction and was rejected. These still exceed 2% because control inventory and content differ.

The focused frame tests were submitted through the required slot limiter. After host load dropped, the opt-in comparator passed all 10 tests and 35 assertions, the short failure-frame Chromium regression passed 1 test and 10 assertions, the profile frame passed 1 test and 30 assertions, and the forced-colors frame passed 1 test and 14 assertions. The populated Insert cases at 1165 × 701 and 1165 × 300 also passed before the outer command expired on the 320 × 300 case. The full AppBar fixture remained host-limited, timing out during navigation or waiting in the limiter on repeated attempts; its timeout and assertions were not weakened. No server was started, no task database was written, and no runtime file changed in this pass.

## Source-backed Activity implementation

The official Secure Collaboration `dossier-lap-large.png` gap is now implemented as a real review surface rather than inert panel chrome. Dossier Activity stores comment threads, replies, resolved/reopened state, authenticated authors and immutable audit events in PostgreSQL. Opening the panel advances a per-user read timestamp; threads newer than the previous timestamp receive the pictured **New** divider. The panel exposes the pictured Reply and Resolved states and uses the sampled older-generation panel/card/header colors (`#20242a`, `#30363e`, `#282c31`) at the source composite's measured 252 px rail width. This is a source-image width rather than a claim about an unseen native CSS viewport.

The source is a perspective laptop composite from a different Dossier generation, so a registered whole-panel pixelmatch would be invalid. Before was an absent surface (N/A); after remains N/A for a direct native pixel score. The supported visible contract—dark Activity rail, comment cards, authors/timestamps, indented replies, resolved state and New divider—is now present and backed by persisted behavior. `server/test/gotham-dossier-activity.test.ts` passes 2 tests and 21 assertions, covering write/read-back, server-derived author integrity, ordered audit events, reply, resolve/reopen, latest-activity ordering, read state and validation. `server/test/gotham-dossier-activity-panel.test.ts` passes 1 test and 11 assertions, mounting production CSS and exercising the 252 px rail, sampled panel/header/card paints, New divider, reply submission, resolve/reopen, Escape focus return, empty state and load error. The web bundle compiles successfully with the mounted panel.

## Round 26: Activity rail frame

Source: the official Secure Collaboration `dossier-lap-large.png` (https://images.ctfassets.net/xrfr7uokpv1b/7aDTUINHNhv8BBWkmlr3eb/267d1b17beaee466948fbd2280088c02/dossier-lap-large.png, 1921 × 1081). No video was downloaded this round. Column samples at x1400 show the Activity header is not a separate band. Rows y134–164 keep the panel colour `#20242a`, and a 2-row `#282c31` divider sits at y165–166 before the first card. The local header was a 42 px `#282c31` block with a 1 px `#3b4149` border.

| Surface | Before | After | Change |
| --- | --- | --- | --- |
| Activity header, 250 × 34 registered at source (1288, 134) and local (914, 37) | 15.0235% | 14.5059% | Header is 34 px of panel colour with a 2 px `#282c31` bottom divider (`f5bd5aac0`) |
| Activity rail, 250 × 600 | 22.2760% | 22.0227% | Same change. The rest is the composite's perspective, different text and the local compose box |

The source is a perspective laptop composite from an older generation, so these crops show direction only. They do not certify 1:1. The text residual comes from different authors, comments and timestamps.

A short-viewport audit opened Activity with 12 threads at 1165 × 300, 200, 150 and 120 and at 801 × 200. The header and compose box are fixed at 153 px, so the thread list shrank to 34 px at 200 px height. A 54 px reply field then could not be scrolled fully into view, and below that the list collapsed. For desktop widths at 400 px height or less, the whole rail now scrolls as one pane (`4efd7306c`). The last thread's Reply… button, its reply field and the comment field all scroll into view and accept input. The rail keeps 252 px and ends at the viewport bottom. The 701 px layout is unchanged: the list scrolls and the rail is 664 px tall. `server/test/gotham-dossier-activity-frame.test.ts` failed before the CSS change and now passes 1 test with 21 assertions. `gotham-dossier-activity-panel.test.ts` passes with the new header assertions. No public short-height capture exists, so pixelmatch for this check is N/A.

Not fixed: opening Reply… does not focus the new reply textarea. That belongs to the flows and states owners, so it was left alone.

Row scans of the same asset show source thread cards spanning about x1320–1531 inside the x1288–1538 rail. They leave a 32 px left gutter for author avatars and about 7 px on the right, and the cards are separated by the panel colour. Local cards use 12 px insets on both sides and have no avatar column. This is the card and avatar layout, so it was referred to the detail owner and not changed here. The composite's perspective also leaves about 1 px of uncertainty in these measurements.

A width audit with Activity open at 1165, 1000, 930, 801, 600 and 320 × 701 kept the page scroll width equal to the viewport. With the rail open, the document column was 653, 488, 418 and 289 px wide on the desktop side of the 800 px breakpoint. The 864 px toolbar scrolls horizontally below that width, and clicking Activity brings it into view. No change was needed. There is no public narrow capture, so pixelmatch is N/A.

Source search for this round: image queries for Gotham Dossier activity, the collaborative report editor and the Dossier panel returned only third-party Gotham map screenshots, an unrelated Knowage "dossier" product, and Foundry Reports documentation. None shows Dossier. Video search could not be repeated because `yt-dlp` is no longer installed on the host. Earlier rounds' video searches found no Dossier editor. The detail owner then set the Activity list side inset to 8 px. That does not overlap the frame header or short-height rules.

### Activity rail beside the toolbar

In `dossier-lap-large.png`, the pale formatting toolbar ends at x1287 where the Activity rail begins. The rail starts directly under the app chrome at y133, so it runs the full editor height beside the toolbar, not under it. Locally, the 37 px toolbar spanned the whole width above the rail. Above 800 px, while Activity is open, the editor frame is now a three-column CSS grid: outline, document and a 252 px rail. The toolbar spans only the first two columns, and the rail covers both rows (`8d9d80cd3`). The closed editor stays the flex layout measured against G-Cloud 14 xref 97, so its native scores are unchanged. Below 800 px, the stacked layout is unchanged.

| Crop, registered at source (1208, 134) / local (834, 0) | Before | After |
| --- | --- | --- |
| Toolbar and rail seam, 330 × 34 | 67.4866% | 15.1783% |
| Rail header, 250 × 34 | 14.5059% | 14.5059% |

`gotham-dossier-activity-frame.test.ts` now also checks the toolbar (0, 0, 913 × 37), rail (913, 0, 252 × full height), outline and page cells, that the toolbar does not overflow, and that closing Activity restores the 1165 px toolbar and the flex frame. The old CSS fails these checks and the grid passes them (27 assertions). The activity panel, forced-colors frame and short error frame suites still pass. The live-server frame suite skipped because no server was running, so it did not check this change. Those 14 cases never open Activity anyway.

The live-server frame suite (`gotham-dossier-frame.test.ts`) was run against an isolated server on port 8912 with an admin bootstrap. The first attempt returned 401 because `FOSSANTIR_ADMIN_USERNAME` was not set; the server needs it to create the login account. Under a host load average of about 320, the second attempt's `beforeAll` took 204 s and still failed: captcha login, the dossier POST and the first editor load did not finish. No case reached its assertions, and the timeouts were not weakened. This is the same host limit recorded in earlier rounds. The server and database were removed afterwards.

A final pass re-read the rail of `dossier-lap-large.png` for a bottom-pinned comment field. Counting pixels near `#30363e` across rows y134–786 found no field-sized band at the bottom. The only bordered input is the inline reply field at about y300, which detail already records. The local compose box stays at the top. A trial moving it to the bottom had no source evidence and was reverted before commit. Nothing changed.

Two more Activity rail trials were run against `dossier-lap-large.png` and rejected. Both crops are registered at source (1288, 134) and local (914, 0) at 1165 × 701.

| Trial | Crop | Retained | Trial |
| --- | --- | --- | --- |
| Flat entries: no card fill or border | 250 × 600 | 22.0227% | 23.4240% |
| Rail width 250 px instead of 252 px | 240 × 600 | 22.8632% | 22.8750% |

The cards' pale text fill lands closer to the source's composite raster than flat entries do, and narrowing the rail made no measurable difference. The rail residual is the comment text, author rows, avatars and the laptop image's perspective, not panel geometry or paint. It stays above 2%.

Video source this round: the official [Secure Collaboration](https://www.youtube.com/watch?v=5xcr0Bq4p-w) clip (1:53, 1920 × 1080). `yt-dlp` is not on PATH, but `uvx yt-dlp` works. Frames sampled every 1–3 s show the Dossier editor only at 0:21–0:23, as an animated, dimmed laptop composite. It is the same art and the same Activity state as `dossier-lap-large.png`, rendered smaller and with motion blur. At about 0:48–0:54 a vector map with a right-hand comment rail appears, which is not Dossier. The remaining frames are title cards and other apps. The clip adds no new Dossier state and no sharper frame than the still, so the scores above stand. The downloaded video and frames were deleted after inspection.

### Toolbar popover edges in forced colors

Blueprint draws the edge of a popover with `box-shadow`, and Chromium drops box-shadow when forced colors are active. A mounted production-CSS probe confirmed this for the Insert popover: its container had no border, outline or shadow, so it merged into the white Canvas page. The File app menu already has a 1px border, and the colour palette already has an outline. The Insert, Add link and More actions portals now get a 1 px `CanvasText` outline under `forced-colors: active` only, matching the palette rule (`220c15c40`). `gotham-dossier-frame-hc.test.ts` failed on Insert before the change (`0px none`) and now passes, with Insert and Add link both checked. Normal paint is unchanged. No public forced-colors frame exists, so pixelmatch is N/A and this surface is evidence-limited to the Blueprint convention already used by the adjacent palette.

A forced-colors audit of the open Activity rail found that the rail edge, thread borders, reply rule, toolbar edge and header divider all stay visible. The **New** divider did not: its two background-only rules became Canvas on Canvas and vanished. Those rules now paint `CanvasText` under `forced-colors: active` only (`c4bc77f99`). The check in `gotham-dossier-activity-frame.test.ts` failed before the change and passes after, and the panel suite still passes. The divider exists in the source image, but there is no forced-colors source, so pixelmatch is N/A.

A forced-colors probe of the Dossier Home frame at 1165 × 701 found no boundary loss. The row separators keep their 1 px bottom border, and the search field keeps its solid border. The Home container and header have no background-only edges that could vanish. The detail owner's earlier fix covers the forced-colors Home list glyphs. Nothing changed, and pixelmatch is N/A.

The only transition in the Dossier stylesheets, the 120 ms hover fade on mention chips, ignored `prefers-reduced-motion`. A frame-scoped rule now removes it when reduced motion is requested (`5ff607d75`). The new `gotham-dossier-motion-frame.test.ts` loads both production stylesheets. It failed without the rule (0.12s) and passes with it (0s), and the normal 0.12 s fade is unchanged. No public reference covers motion, so pixelmatch is N/A.

Clicking an outline heading always scrolled the document with `behavior: "smooth"`, even when the system requests reduced motion. The jump now uses `instant` under `prefers-reduced-motion: reduce` and stays smooth otherwise (`1010cc566`). `gotham-dossier-outline-motion.test.ts` records the options passed to `scrollIntoView` on a 42-block report, once per motion preference. It failed before the change (`smooth` under reduce) and passes after. The outline selection and keyboard tests still pass. No public reference covers scroll behavior, so pixelmatch is N/A.

The same forced-colors probe on Home found two more containers with no edge on the white Canvas. One was the "More ways to create" menu popover. The other was the "Choose a template" dialog, whose Blueprint shadow, border and outline were all 0. The menu popover now has `portalClassName="gx-ds-create-portal"`, and both containers get the 1 px `CanvasText` outline used for the toolbar popovers, in forced colors only (`18d8787df`). `gotham-dossier-template-detail.test.ts` failed with the stylesheet rule removed (`0px none`) and passes with it. The template, focus and lifecycle suites still pass. Pixelmatch is N/A because no public forced-colors frame exists.

A pointer-interception audit, prompted by the Browser tooltip finding, opened and closed the Home create menu and the template chooser at 1165 × 701. Both leftover portals were pointer-transparent: the overlay had `pointer-events: none`, the closed dialog portal was `inert`, and hit tests at five points landed on the Home page. Dossier has no Tooltip components. Nothing changed, and pixelmatch is N/A.

At the flows owner's request, the draft-recovery block that flows added to the load-failure screen (`0b9edb8d7`, not yet in this branch) was measured on a scratch merge, which had no conflicts. At 1165 × 701, 300 and 150 and at 320 × 300 and 120, the failure pane scrolls vertically, and the page scroll width equals the viewport at both widths. Focusing Retry, Copy draft JSON and Discard retained drafts brings each one fully into view. The one apparent miss was 0.22 px of sub-pixel overshoot at 320 px. No frame CSS change is needed. There is no public frame for this state, so pixelmatch is N/A. The scratch worktree and probe were removed.

## Round 27 frame audit

Reopened the public [G-Cloud 14 service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), page 11. Its embedded JPEG object 97 was extracted directly at **1165 × 701** and decoded without scaling. The editor fixture was mounted in real Chromium with production Dossier styles and bundled regular and semibold Source Sans Pro faces, at a 1165 × 701 viewport and device scale 1. Side-by-side and pixel-difference images were inspected. No authenticated product instance was accessed. The official [Secure Collaboration Activity composite](https://images.ctfassets.net/xrfr7uokpv1b/7aDTUINHNhv8BBWkmlr3eb/267d1b17beaee466948fbd2280088c02/dossier-lap-large.png) was also viewed at its native 1921 × 1081 resolution. It remains an older perspective laptop image, not a direct registered pair with the modern editor.

| Registered closed-editor region | Before | After |
| --- | ---: | ---: |
| Whole editor | 5.5086% | 5.5086% |
| App bar | 16.5633% | 16.5633% |
| Launcher and menus | 18.3903% | 18.3903% |
| Search | 18.9995% | 18.9995% |
| Formatting toolbar | 6.9041% | 6.9041% |
| Outline | 0.6732% | 0.6732% |
| App-bar/toolbar boundary sample | 2.1970% | 2.1970% |

These corrected numbers use `scripts/dossier-frame-capture.ts`, which mounts the actual Gotham main shell, account menu, Search and editor at the native viewport with bundled fonts, fixed locale and UTC. The earlier round-27 app-bar/full-editor numbers from `dossier-outline-capture.ts` are withdrawn: that outline-only fixture inserts a blank 27 px top margin and never mounts AppBar, so its app-bar, Search and full-editor crops cannot establish shell parity. The dedicated capture waits for each of File, View, Navigate and Support plus the Search textbox, and its regression asserts label pixels in each separate region, preventing a blank-header comparison from silently passing. It passes 2 tests and 12 assertions with an explicit 60-second timeout; the final fixture serves the actual default local cat-bowtie logo and asserts that it loaded, rather than scoring a broken-image glyph against the native launcher. This fixture correction changes app-bar 16.8336% to 16.5633% and complete image 5.5190% to 5.5086%, not production styling. Independent read-only review found the capture-test timeout and broad pixel assertions needed tightening; both were fixed, and the reviewer reran the standalone suite successfully with no remaining concrete defect. The final capture/comparator/Activity batch passes 13 tests and 84 assertions through the limiter. Pixelmatch uses threshold 0.1 and default antialias exclusion. The capture uses the original heading labels but not the source report body, save status or shell metadata; these numbers are specific to this fixture and must not be compared as an improvement over prior fixtures. Before and after are identical because no desktop closed-editor geometry or paint changed. The outline now passes the 2% region threshold in this fixture, but the toolbar, app bar and complete image still fail. The remaining app-bar control inventory, source metadata, heading/body content and formatting buttons cannot be erased or replaced with inert chrome to lower a screenshot score. Closed editor, open Activity, Insert, Linked objects, Home, profile, menus, dialogs, overlays and loading/error states remain separately inventoried above. The Activity source does not establish the open Linked objects, Insert, Home, profile or narrow Activity frame; their corresponding product pixel scores are **N/A** before and after, not zero.

A new mounted narrow-frame audit found that the last Activity thread's Reply textarea stopped 1.3 px below the viewport at the maximum scroll position in **800 × 300**, **320 × 160** and **200 × 160** viewports. `scrollIntoViewIfNeeded()` could not move the parent body farther. Adding 2 px of scroll-end space to the narrow `.gx-ds-body` **only while Activity is open** lets the reply field fit while retaining full-width rails and zero horizontal overflow. Closed editor and Linked objects body padding remain unchanged. This changes only widths at or below 800 px; the native 1165 px closed-editor and open-Activity frames remain unchanged. With this rule removed, the mounted reply-field visibility assertion fails at 800 × 300; with it present, `gotham-dossier-activity-frame.test.ts` passes **1 test, 37 assertions**, including all previous desktop geometry checks. The comparator safety suite passes **10 tests, 35 assertions** when explicitly enabled with `FOSSANTIR_FRAME_DIFF_TEST=1`. Biome 2.3.6 checks both touched CSS and test files without fixes. Public footage has no matching narrow Activity state, so the before/after **product pixelmatch is N/A** for this usability fix; it is not counted as reference matching.

Renewed public searches for a Dossier report-authoring walkthrough, Activity comments demo and OPORD editor tutorial did not identify another standalone editor or open panel. The public Dossier documentation routes returned Page Not Found, and the Europa page mentions Dossier without showing its editor. No new video was downloaded (the prior four-video limit still applies). The initial frame audit used the mounted editor with routed responses and did not require the API server. Subsequently the live frame suite was run with the server on port 8912, `FOSSANTIR_PRODUCT=gotham` and an isolated `fossantir_r27_ref_gotham_dossier_look_frame` PostgreSQL database. It creates and opens its own saved report. A prior launch without the Gotham product setting rendered the wrong shell and timed out before assertions; with Gotham enabled, 13 tests passed and the narrow Insert case exposed a test-isolation issue: the preceding search menu consumes the first Escape, leaving the parent Insert popover open. The test now explicitly dismisses both menu and parent and waits for the search field to disappear before the next case; no production behavior was changed. The final live suite passed **14 tests, 123 assertions**. After narrowing the padding selector to Activity, the mounted Activity and AppBar checks passed **2 tests, 57 assertions**, and the profile and Insert checks passed **4 tests, 51 assertions**. Pairwise merge-tree checks with detail, states and flows found no conflicts. Port 8912 was stopped by its listening port, the task database was dropped and verified absent in the PostgreSQL catalog. All temporary PDF, JPEG, reference, local capture and diff assets were deleted after this audit. Strict 1:1 parity cannot be certified: the registered toolbar, app bar and full editor remain above 2%, and several real surfaces lack same-state public pixels.

## Round 28 frame audit

Rechecked the public documentation index at palantir.com/docs/gotham and its Dossier path. It lists no Dossier pages, so no new screenshots exist beyond G-Cloud 14 page 11 (object 97, 1165 × 701) and the older Secure Collaboration composite. No video was downloaded this round.

Frame geometry is unchanged: app bar 27 px, toolbar 37 px, 260 px outline, white continuous canvas, 288 px Linked objects panel. Closed-editor scores from `scripts/dossier-frame-capture.ts` stay at the round 27 values (whole editor 5.5086%, app bar 16.5633%, Search 18.9995%, toolbar 6.9041%, outline 0.6732%). The remaining app bar, Search and toolbar residual is text, icons and the source's different report content, which belongs to the detail aspect. The open Activity rail has only the older perspective composite, so its product pixel diff stays N/A.

`dossier-frame-diff` and `gotham-dossier-appbar-frame` suites pass (2 pass, 9 skipped without the comparison environment, 0 fail). No runtime change this round.

Round 28 search follow-up: new web and video queries (Dossier report editor, collaborative report writing, briefing tutorial, annotations) returned only the G-Cloud 14 service definition, the Secure Collaboration page and unrelated news videos. The G-Cloud 15 service definition (January 2026) describes Dossier on page 16 but its only large figure there is a dark Chat view, not Dossier, and the document has no Dossier editor image. It adds no frame geometry, so the G-Cloud 14 page 11 object remains the only direct closed-editor source.

Round 28 re-registration: the G-Cloud 14 page 11 object 97 was re-extracted at 1165 × 701 and compared with a fresh `scripts/dossier-frame-capture.ts` capture (whole editor 5.4206% at threshold 0.1, in line with the round 27 5.5086% given host load and font timing). Row scans over three 20 px column spans (x150, x900, x1100) show the app bar dark through y25, a transition row at y26 (native about 47,51,54 against ours 37,42,49), the pale toolbar from y27 (native 233 to 245 ringing settling to 246,247,249 against ours flat 246,247,249), a 249,250,252 bottom edge at y63 in both, and white from y64 in both. The y26/y27 differences are JPEG ringing at a hard dark-to-pale edge, not a geometry gap, so the 27 px and 37 px heights stand and no CSS changed.

The live `gotham-dossier-frame` browser suite could not be replayed in round 28: at load average about 280 the isolated server took over eight minutes to start listening and the slot-limited test run was terminated before any assertion. No runtime code changed, so the round 27 pass counts stand as the last certified live run.

Round 28 also checked the 2022 G-Cloud service definition (105 pages): its three Dossier pages (10, 71, 76) carry text only and no figure wider than 400 px, and a Linked objects search returned only API pages and unrelated documents. No new editor frame exists.

A later round 28 attempt to re-register chrome-only crops for the pictured app bar (16.5633%) and Search (18.9995%) failed: four `dossier-frame-capture.ts` runs at load about 265 hit the 30 s page load timeout. Those two pictured surfaces stay above 2% and unverified. Unpictured surfaces are evidence-limited. No 1:1 claim.

### Round 28 chrome-only crops

`scripts/dossier-chrome-only.ts` registers the native G-Cloud 14 page 11 image (object 97, 1165 × 701) against a fresh `dossier-frame-capture.ts` capture and scores only owned chrome. Per band it takes the most common luma as the background, masks every pixel within 2 px of anything differing by more than 10 luma from that background in either image, and runs pixelmatch (threshold 0.1, antialias counted) on the rest. A scratch run reported a different count of masked pixels per band, and the same run with unmasked bands gave app bar 18.6425% and toolbar 7.9225%, so the masking does remove content.

| Band | Compared pixels | Different | Chrome-only | Unmasked band |
| --- | ---: | ---: | ---: | ---: |
| App bar, y0–26 | 13,338 of 31,455 | 0 | 0.0000% | 18.6425% |
| Search, x1011–1164, y0–26 | 1,165 of 4,158 | 0 | 0.0000% | 18.9995% |
| Formatting toolbar, y27–63 | 27,137 of 43,105 | 0 | 0.0000% | 7.9225% |
| Outline, x0–259, y64–700 | 152,721 of 165,620 | 0 | 0.0000% | 0.6732% |

The surviving pixels are fills, edges and separators; the remaining unmasked residual is glyphs, icons and the differing report text. The masking does not certify glyph shapes or control interiors, so the whole-band numbers stay above 2% and are still recorded as unmatched. `server/test/dossier-chrome-only.test.ts` passes 2 tests / 9 assertions: unlike glyphs score 0, a changed toolbar fill scores above 2% only in the toolbar band, and another viewport is rejected.

Late round 28 live replay of `gotham-dossier-frame.test.ts` against an isolated Gotham server on port 8912: the first run reached 11 passes and 3 failures, and all three failures were `Target page, context or browser has been closed` thrown at the first call after Chromium died (host load about 250). A second run failed in `beforeAll` at the 240 s setup timeout. No assertion on geometry failed and no code changed, so this is a host stability result, not a regression and not a fresh certified pass.

Final round 28 live replay at load about 195: the first six tests passed, including the native-viewport frame match, the compact search placement, long-title search and share visibility, reference menu order, and long outline labels. The narrow Insert popover test then reached the 240 s limit (the preceding long-outline and desktop Insert tests each took about 180 to 190 s on this host), Chromium closed, and the remaining eight tests failed with `Target page, context or browser has been closed`. No geometry assertion failed before the closure, no code changed, and this is not a certified full pass.

Isolated reruns of the four tests that the earlier replay never reached (narrow Insert popover, long edit metadata, narrow app bar menus and share, both sides of the responsive breakpoint) each failed in `beforeAll` at the 240 s setup limit with the server up and load about 215, so no test body ran. Still no certified full pass in round 28; the round 27 live count stands.

### Round 28 app-bar ink-span registration

A column-ink-span scan (ignoring gaps under 12 px) over the app bar rows y2–23 lines up the six launcher menu items almost exactly: native spans 7–22, 43–60, 79–103, 123–168, 187–229, 248–302 against ours at 3–28, 45–61, 80–103, 123–169, 188–230, 249–264. The native bar is then blank from x303 to x614 before its centered title at x615–739, then blank again until the account and search icons at x957–1150. Ours has continuous ink from x266 to x1002 instead, which is the placeholder title and edit-status text filling that gap under our longer sample strings, not a menu or icon position error. This corroborates the existing finding that the app bar and Search residuals above 2% are unlike text and icon content layered on matching chrome, not a geometry gap.
