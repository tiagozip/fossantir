# Gotham shell component detail footage audit

Checked 2026-11-30. This audit covers component detail in `web/gotham/main.tsx`: typography, weight, icon scale, color, padding and radii for the top app bar, search, popover menus, launcher, quick actions and recent activity. It does not treat the Titanium desktop wrapper as the web shell.

## Surface inventory and evidence-limited disposition

Operator disposition #15875 closes unavailable public states using adjacent Blueprint conventions after renewed searches. Component-detail scope is complete on that basis, not a claim of 1:1 fidelity. The launcher, quick actions, Recent, Share, generic menus and file dialogs retain scoped Blueprint typography, muted secondary labels, compact icons and rows. Mounted tests verify these conventions and their isolation from app menus. Search and artifact controls retain the source-informed styles documented below.

The earlier disposition applies only to states for which no comparable public frame was found. The pictured closed controls still have measured residuals above 2%. The table includes historical captures; the editor-shell diagnostic uses the actual editor layout with map initialization suppressed, not a production map replay. `N/A` means a matching public reference is missing, not zero difference.

| Surface and capture | Before | After | Limits |
| --- | --- | --- | --- |
| Web app bar in Gaia | 24.16% | 24.16% | Valid G-Cloud15 p17 crop y0..23, local 1604px bar scaled 0.75x; unmatched controls/order |
| Web app bar in Chat | 11.89% | 11.89% | Valid G-Cloud15 p16 crop y0..23, local 1604px bar scaled 0.75x; unmatched controls/order |
| Web app bar in Graph | 20.80% | 20.80% | Valid G-Cloud14 p12 y14..37 crop, native-width local proxy; height/raster scale not established |
| Dossier resting bar, same app | 19.01% | 19.01% | G-Cloud14 p11 vs mounted Dossier; control order and data differ |
| Dossier reference versus local Browser bar proxy | 21.98% | 21.98% | Historical proxy only; superseded by the same-app diagnostic above |
| Web app bar in Explorer, Dossier, Sheets, Slides, Workbench, Inbox, War Room, LogX, Maverick, Video, Satellites and Settings | N/A | N/A | No comparable isolated local/reference pair established |
| Closed launcher, Gaia editor shell (59 × 32, idle) | 14.8305% | 6.0911% | Q5 00:15; map rendering suppressed locally |
| Launcher mark, Gaia editor shell (23 × 22) | 42.4901% | 15.4150% | Same capture; mark remains unmatched |
| Launcher caret, Gaia editor shell (25 × 18) | 8.2222% | 1.5556% | Same capture; only this launcher subregion is below 2% |
| Closed launcher, local Gaia Home proxy (59 × 32, idle) | 16.7903% | 8.0508% | Compared to Q5 editor, not a Home reference |
| Whole Search, Gaia editor shell (140 × 22, idle) | 25.8766% | 25.0000% | Q5 00:15 editor-shell diagnostic before round 27; see gap trial below |
| Search text, Gaia editor shell (50 × 20, same y) | 28.9% | 21.4% | Q5 00:15 horizontal registration `(1790,5)` before round 27 |
| Launcher open list; current app; disabled-app configuration; hover/focus; sign-out and Foundry links | N/A | N/A | Public launcher-open frame |
| Gaia idle Search, registered 95x24 crop | 21.3596% | 15.3070% | G-Cloud15 p17, xref 110; still unmatched |
| Chat idle Search, registered 95x24 crop | 23.6404% | 15.7456% | G-Cloud15 p16, xref 107; still unmatched |
| Search focused, typed, submitted and empty query | N/A | N/A | Comparable public web states absent |
| File, Edit, View, Insert, Map, Tools, Help, Selection, Support and Format menus; selected, hover, keyboard focus, disabled rows | N/A | N/A | Matching open menus absent from reviewed footage |
| Artifact saved/unsaved title, breadcrumb path, rename input, rename error, favorite on/off, caret menu | N/A | N/A | Saved title visible in PDF; rename/error/caret-open absent |
| Quick actions open list, hover/focus and current app | N/A | N/A | No matching open-state frame |
| Recent activity populated, loading, empty and error | N/A | N/A | No matching open-state frame |
| Notification badge zero/unread, open notification popover | N/A | N/A | Gaia p17 left prefix contains a compact count but its meaning and equivalence to our notification badge are not established; no open popover reference |
| Share label, Gaia idle (isolated and registered 32x14 crop) | 32.59% | 18.08% | Partial only; font and color improved, still above 2% |
| Gaia File menu label (isolated 18x14 crop) | 24.21% | 21.43% | Bright 400-weight label is closer; order/phase differences remain |
| Graph File menu label (G-Cloud14 p12, 22x16 crop) | 26.99% at 13px | 23.58% best diagnostic at 14px, not applied | Assumes 0.75 local raster; capture scale unknown, so not a justified shell change |
| Share copied and copy-link utility, hover/focus/tooltips | N/A | N/A | Idle Share visible in PDF; remaining states absent |
| Save to and Move dialogs: loading, populated folder list, selected folder, breadcrumbs, empty, error, busy submit | N/A | N/A | No matching dialog frames |
| Open dialog: query, results with paths, empty/loading/error and keyboard selection | N/A | N/A | No matching dialog frames |
| App-disabled screen and transition to Foundry | N/A | N/A | No matching public transition or disabled-app frame |
| Status icons, activity dot and utility glyphs | N/A | N/A | Native stills do not establish equivalent local meanings/states; isolated shape matching would be speculative |

The shell owns no separate aside or data pane. App-specific sidebars and tables belong to the app agents. Layout/overflow regressions fixed here do not close these visual matching items.

## Sources

### pltcorp Gotham for Defense Decision Making

- URL: https://www.youtube.com/watch?v=rxKghrZU5w8
- Published: 2021-06-08 by pltcorp.
- Relevant timestamps:
  - `01:15`: Gaia beneath the desktop wrapper.
  - `02:34`: Workbench with a sharp global search and app menu row.
  - `03:38`: Dossier app menu row and artifact controls.
  - `04:40`: Graph app menu row and artifact controls.
- The footage shows the Titanium desktop wrapper. Its workspace tab/search row is above the app menu row. The global search has a subdued outline, recessed dark fill, a narrow separator after the search glyph and a `Ctrl Space` key hint. The key hint and extra row are Titanium-only and were not copied into the web shell.
- Across the app menu row, item labels use regular compact text. Artifact names are more prominent than File/Edit/View labels. Small artifact controls use roughly 13px glyphs in about 20px targets rather than standard 30px Blueprint buttons.

### pltcorp Gotham: Europa

- URL: https://www.youtube.com/watch?v=tZVx3BTkLlI
- Published: 2022-05-20 by pltcorp.
- Relevant timestamps:
  - `00:28`: Gaia under the desktop wrapper.
  - `01:20`: operation board.
  - `02:06`: chat.
- The capture corroborates the subdued dark chrome, regular app-menu labels and compact icons. It was not used as a precise web-shell geometry reference because the footage includes the desktop wrapper and cinematic effects.

### Embassy evacuation demo

- URL: https://www.youtube.com/watch?v=NaZmhnj-Q-o
- Published: 2022-10-14.
- Relevant timestamps:
  - `01:24-01:36`: global search and navigation.
  - `03:06-03:26`: app menus, Graph and Chat.
- The capture corroborates dense menu rows, small muted menu icons, slim dividers and compact label text. It is perspective footage and therefore was used only to corroborate component detail.

### UK defense demo

- URL: https://www.youtube.com/watch?v=mhwDDPQuUQ0
- Published: 2022-07-18.
- Relevant timestamps:
  - `03:30-03:55`: app chrome and Dossier.
  - `04:00-04:45`: Graph and Workbench.
- The capture corroborates the same desktop wrapper and app menu structure. It is a low-resolution screen recording and did not drive pixel values.

### G-Cloud 14 Gotham service definition

- URL: https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf
- Published: 2024-11-26.
- Relevant embedded figures:
  - Object Explorer, PDF image object rendered at `1161x653`.
  - Graph, PDF image rendered at `1157x648`.
  - Dossier editor, PDF image rendered at `1165x701` (earlier notes incorrectly called this Browser).
- These flat screenshots establish the modern one-row web app bar independently from the Titanium wrapper. The bar is about 32px tall. App menu labels are small and regular weight, the artifact title has greater emphasis, utility icons are compact and muted, and controls have little or no rounding. The screenshots contain domain-specific names and data; none were copied.

### pltcorp public Gotham page

- URL: https://www.palantir.com/platforms/gotham/
- Assets reviewed:
  - `Screen_Shot_2021-08-03_at_12.23.56_PM.png`
  - `Screenshot_2024-09-18_at_12.08.20_PM__3_.png`
- The page also lists `gotham_hero_1.4_.mp4`; it was not downloaded because the four-video budget was already used.
- The reviewed stills confirmed the dark neutral palette and dense controls but did not expose the launcher, quick actions or recent activity popovers sharply enough to override the G-Cloud figures. An independent read-only asset audit agreed that none of the inventoried public images shows an open current launcher, Quick actions, Recent activity, Share or file dialog. It additionally rejected the 5914 × 3316 `Screen_Shot_2021-08-03_at_12.23.56_PM.png`, G-Cloud14 alternate Graph p13’s app-context menu, the security settings images and the product hero as equivalent open-shell references. Four other native public-page images were reopened during the same check: `Screenshot_2024-09-18_at_12.08.20_PM__3_.png` (2508 × 1672), `My_project__9_.png` (2550 × 1700), `Screenshot_2023-06-20_at_4.45.51_PM.png` (1637 × 1091) and `53207559-34aa-40b4-a52d-a47c8178b56b.png` (1241 × 827). They show app bodies or the standalone Launchpad, not an opened current web-shell control. The public docs root also links the native 1500 × 844 `TGH_Launchpad.png` at `https://images.ctfassets.net/xrfr7uokpv1b/5KLaClttJ0unTDyyGlUIo5/0b2ed734fdee3484035b5275c9bc521f/TGH_Launchpad.png`. Reopened it during Round 22: it is a standalone tile hub, not the application-bar launcher popover, so its card interiors cannot be used as that popover’s typography or spacing reference. The local copy was deleted.

## Component observations and fixes

| Component | Reference detail | Previous fossantir detail | Result |
| --- | --- | --- | --- |
| Search | Recessed near-black fill, muted `#404854`-range outline, 14px muted glyph, slim separator before text, faint placeholder | Transparent fill, brighter outline, 16px glyph, no internal separator | Fixed in `web/gotham/gotham.css`; the web search remains one row and does not copy Titanium's key hint |
| App menu labels | Compact regular-weight text, approximately 13px, brighter than Share | 13px semibold initially; then regular but subdued `#d3d8de` | Fixed to regular weight with 7px inline padding and `#f6f7f9`; isolated File label improved 24.21% to 21.43%, still unmatched |
| Artifact title | Stronger than menu labels | Same regular weight as surrounding text | Fixed to 600 weight |
| Mini artifact buttons | About 20px target, roughly 13px glyph, 2px or flush radius, muted default | Blueprint 24px target with 16px glyph and 4px radius | Fixed; a selected favorite uses the existing annotation amber |
| Bar segment radii | Flush rectangular top-bar segments | Blueprint 4px button corners | Fixed to 0 on bar segments and menu buttons |
| Share label | Gaia p17 shows regular muted text, substantially dimmer than adjacent title | 600 weight, near-white | Changed to 400 and `#8f99a8`; isolated crop improved but is not a match |
| Popover menus | About 13px type, compact rows, about 14px muted icons, 2px radii, subdued labels and dividers | Blueprint defaults: 14px type, 30px rows, 16px icons, 4px radii | Fixed for launcher, app-bar menus and file-list menus; interaction states remain owned by the state audit |
| Launcher contents | Small icon-and-name list, app transition target | No sharp public launcher-open frame was found | Existing content preserved; only common menu component detail was corrected |
| Quick actions | Dense menu matching other app-bar popovers | No sharp public open-state frame was found | Existing contents preserved; common menu typography and icon detail corrected |
| Recent activity | Dense icon/title/date menu | No sharp public open-state frame was found | Existing behavior preserved; common menu type and 12px subdued date labels corrected |

## Pixel comparison

The current shell was rendered at `1920x1080` in Playwright Chromium. The sharp Workbench frame at `02:34` was extracted at `1920x1080`. The desktop wrapper means a whole-screen equality score is not meaningful, so the comparison used the 140x24 search control and the 1920x32 app-menu strip independently.

- Search crop, before: `24.46%` pixels differed.
- Search crop, after: `19.29%` pixels differed.
- App-menu strip, before: `22.88%` pixels differed.
- App-menu strip, after: `22.55%` pixels differed.

A 220x260 menu patch comparison against the perspective Embassy frame at `03:12` changed from `15.52%` to `15.98%`. This did not improve: the reference is a different menu with different rows, and perspective, labels and content dominate the patch. The menu change is a consistency adjustment based on observed compact component detail, not a demonstrated pixel-perfect launcher match. No sharp public launcher-open reference was obtained.

The remaining strip difference is dominated by different products, data, control order and the desktop wrapper's app-row background. A separate preliminary Graph comparison against the G-Cloud 14 flat screenshot at approximately the same `1157px` width produced `61.26%`. That crop incorrectly included the green banner above the app bar, so the number is invalid as an app-bar quality score. The shell frame audit subsequently identified this crop error. The one-row app structure is visible below the banner; no exact CSS height should be inferred from the downscaled PDF images.

## Verification

- `server/test/gotham-shell-search.test.ts` checks search fill, outline, glyph scale and color, internal separator, text inset, placeholder and focus ring.
- `server/test/gotham-shell-bar-detail.test.ts` checks title and menu weights, flush radii, mini button dimensions, icon scale and favorite color.
- `server/test/gotham-shell-menu-detail.test.ts` checks shell menu type, background, border, 26px row density, 2px radii, 14px icons and subdued labels.
- `server/test/gotham-shell-file-row.test.ts` checks that long Compass paths truncate inside the Open dialog without collapsing the file title.
- `server/test/gotham-shell-mounted-detail.test.ts` builds `web/gotham/main.tsx` with `Bun.build`, mounts the real shell in Chromium, and verifies regular menu labels, subdued Share text, and 26px/14px-icon rows across the opened launcher and quick-actions menus.

## Follow-up: open menus and dialog inspection

Following the initial pass, the launcher, File menu, quick actions, recent activity and artifact menu were opened in the live shell at `1280x800`. The launcher and quick-actions menus both showed 18 entries with 26px rows and remained within the viewport. The File menu had four entries; recent activity showed its empty row; the artifact menu had six entries. Menus were allowed to finish their closing transition before inspecting the next one, because Blueprint keeps a closing portal mounted briefly.

This exposed a stylesheet isolation defect in the first pass: `body:has(.gx-bar .bp6-popover-open)` selected every portaled Blueprint menu while any shell menu was open, potentially changing app-specific menus as well. It was replaced with an explicit `gx-shell-menu` class on the shell menus in `main.tsx` and the FileBar menu in `files.tsx`. The regression test now renders a shell menu and an unrelated app menu together, verifies that the app menu retains its 14px text and 16px icon, and confirms its computed styles do not change when the shell menu closes. This is a correctness fix, not a new claimed footage match.

No independently measurable public open-state reference was found for the launcher, quick actions, recent activity, folder picker or Open dialog. Their content and interaction states remain unchanged by this follow-up. Inspecting the Open dialog row structure also exposed an internal layout bug: Blueprint's secondary label was not width-bounded, so a deep Compass path reduced the file title to `0px`. The `.gx-file-list` path label is now capped at `42%` width with ellipsis so the artifact name remains readable. A repeat attempt to download the already reviewed Embassy video was blocked by YouTube's sign-in challenge; no credentials or challenge workarounds were used. The 2024 and 2026 public service-definition PDFs were available without authentication, but do not supply those missing open states.

## Reopened valid web-bar comparison

The shared team checklist is `shell/surfaces`. Component detail was compared again without treating the desktop search row as a web reference. G-Cloud15 Chat p16 and Gaia p17 use 1203x616 embedded images; their bar crops are y0..23. Local Chromium rendered each corresponding app at 1604x821, and its 1604x32 bar was Lanczos-scaled to 1203x24. Pixelmatch threshold was 0.1, with antialiased pixels excluded by its default behavior.

| Measured crop | Before | After | Conclusion |
| --- | --- | --- | --- |
| Chat complete bar, 1203x24 | 11.89% | 11.89% | Unmatched; data, control order and prefix differ |
| Gaia complete bar, 1203x24 | 24.16% | 24.16% | Unmatched; extra controls, title and prefix differ |
| Chat empty background, x500 y0 w250 h24 | 0.00% | 0.00% | Only this background patch matches; does not establish shell parity |
| Graph bar, 1157x24 after removing green banner | 20.80% | 20.80% | Unmatched native-width diagnostic; CSS/raster scale not established |
| Dossier reference versus local Browser proxy, 1165x27 | 21.98% | 21.98% | Different apps; not a valid same-surface quality score |

The full-bar residuals are dominated by control placement and different product/data. A second measurement isolates the same literal Share label rather than fitting the misaligned whole bar. The previous menu-size and search changes remain consistency improvements, not a demonstrated 1:1 match.

### Dossier resting bar follow-up

Compared the actual local Dossier editor instead of the Browser proxy. The reference is G-Cloud14 p11, image object 97, cropped at `(0,0,1165,27)`. Chromium mounted the real bundled shell with production Source Sans Pro and a synthetic saved Dossier at `1381x832`. The local top `1381x32` was Lanczos-scaled to `1165x27`, assuming the reference's visible 27px row corresponds to a 32px CSS bar. Pixelmatch threshold 0.1 found 5,980 of 31,455 differing pixels (19.01% before and after). The reference puts File/View/Navigate before the title, while the local editor puts the title first and has a different menu set. The reference also shows extra controls in the Share area. No title or data from the reference was copied.

An integer translation sweep over local offsets `dx = -4..4`, `dy = -2..2` gave the following best crops. Rectangles are `(x,y,width,height)` at comparison scale. These diagnostics do not remove the effects of scale uncertainty or neighboring controls.

| Region | Reference rectangle | Best local rectangle | Before | After |
| --- | --- | --- | ---: | ---: |
| File label | `(40,5,22,14)` | `(334,4,22,14)` | 37.99% | 37.99% |
| View label | `(79,5,28,14)` | `(394,3,28,14)` | 36.22% | 36.22% |
| Share area | `(1014,5,42,14)` | `(994,4,42,14)` | 35.88% | 35.88% |

These residuals do not isolate a defensible typography change. No CSS was changed and this is not a parity result.

### Gaia Share label follow-up

On G-Cloud15 p17 the Share text is visibly dimmer than adjacent menu/title text. The native `32x14` reference crop starts at x1070, y5. A live Chromium Gaia bar rendered at 1604px was Lanczos-scaled to 1203px; the local crop was translated to align the label, without scaling its size again. Pixelmatch threshold is 0.1. A registered trial of regular/semibold weights and four neutral colors gave:

| Weight and color | Mismatch |
| --- | ---: |
| 600 `#f6f7f9` (previous) | 32.59% |
| 400 `#8f99a8` (applied) | 18.08% |
| 400 `#abb3bf` | 21.88% |
| 600 `#8f99a8` | 22.77% |

A subsequent browser-only sweep at the current shell scale again registers the fixed reference crop against local offsets x1056..1072, y2..7. The retained 13px 400 color gives 81/448 pixels; alternatives give 111 at 11px, 98 at 12px, 127 at 14px, 134 at 15px, 106 for `#606976`, 87 for `#808998`, 92 for `#a0a9b8`, 108 for `#c0c9d8`, 102 for semibold, 109 for Arial and 126 for system UI. No alternative was retained. The sampled JPEG has compression and different subpixel rendering; the registered crop also includes a neighboring separator. It remains above 2%, so it is a partial improvement, not parity. `server/test/gotham-shell-bar-detail.test.ts` verifies the computed weight and color. This does not change Share position or interaction.

### Gaia File menu label follow-up

The same G-Cloud15 p17 Gaia bar has the literal `File` at x384..397 and the local bar has it at x298..311 after 0.75x rasterization. This horizontal offset is caused primarily by missing app-specific controls, not just typography. Registering only the `18x14` text crop removes the layout offset without pretending the full bar matches. At threshold 0.1 the regular-weight `#d3d8de` baseline differs 24.21%; `#f6f7f9` improves to 21.43%. Semibold trials were worse (30.56% or more). The brighter 400-weight menu label is applied only to `.gx-bar-menus .gx-bar-menu`. It remains far above 2%, and no control-order/spacing changes were made.

A later registered xref110 recheck with the aligned Search fixture swept local crop offsets x287..301 and y2..7 around the same reference rectangle `(382,5,18,14)`. The retained Source Sans Pro 13px 400 label's best result remains 54/252 at `(296,4)`. Best alternatives were 71 pixels at 11px, 65 at 12px, 74 at 14px, 79 at 15px, 61 for the former muted color, 57 for pure white and 89 for semibold. Arial or its unavailable-font fallbacks scored 77; system UI scored 70. These are registered diagnostics, not separate before/after changes. No alternative was retained.

The team reviewed all four already-budgeted videos and did not find an opened shell File/Edit/View menu, launcher, quick actions, recent activity or file dialog. Those rows remain blocked-reference with N/A before/after, rather than fabricated percentages. A modern public recording that actually opens these shell surfaces is required to continue their visual matching. Hover, focused, error and loading states also need their corresponding visible reference, not a guessed rendering.

### Gaia left-prefix badge inspection

A renewed native inspection of the G-Cloud15 p17 leftmost 100x24 bar region shows a compact numeric element near x48, but its label, state and meaning are not legible enough to establish that it is the same notification badge as the local inbox tag. A different count or app-prefix component would dominate the crop. No direct before/after percentage or badge CSS change was assigned on that proxy.

### Graph File label diagnostic

G-Cloud14 p12 is a 1157x648 Graph screenshot with a green banner above the 32px-looking row. Its `File` crop was registered to a local Chromium Graph bar rendered at 1543px and Lanczos-scaled to 1157px; the local crop was translated, not resized again. Threshold 0.1. Production-font 13px menu text differed 26.99%; 12px 27.56%; 14px 23.58%; 15px 24.72%. Even the best case remains >20%, and the original capture's CSS scale is unknown. The Gaia p17 label sweep independently selected 13px at the Gaia scale, so changing the shared bar would be unsupported curve fitting. No CSS change was made from this diagnostic.

## Reproducing the registered crops

`scripts/apps/shell-detail-diff.ts` takes external PNGs only. It does not download footage, align images automatically, mask data or change thresholds. The reference must be the G-Cloud15 p17 Gaia image at 1203x616. Render the local shell at 1604px width, crop its top 32px, then Lanczos-scale that crop to 1203x24. The fixed local coordinates reproduce the component-detail branch above; `shareBefore` uses x1047 for the old semibold label and `share` uses x1049 for the narrower regular label. A frame branch with a different control order must record new coordinates instead of reusing them silently.

```sh
bun add --no-save pixelmatch pngjs
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-before-scaled.png /tmp/shell-before shareBefore
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff share
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff file
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff gaiaSearch
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff gaiaSearchTop
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff gaiaSearchBottom
bun scripts/apps/shell-detail-diff.ts /tmp/reference.png /tmp/local-scaled.png /tmp/shell-diff gaiaSearchRight
```

The same Search rectangles also have `chatSearch`, `chatSearchTop`, `chatSearchBottom` and `chatSearchRight` regions; supply the Chat p16 reference and corresponding local Chat bar for those. They compare the fixed rightmost field region, not a separately registered glyph. An independent run of all eight named regions against freshly extracted xref 107/110 images and a production-font compiled-shell capture reproduced the vertical-alignment table exactly: Gaia 349/2,280, 0/140, 7/175 and 12/102; Chat 359/2,280, 0/140, 2/175 and 12/102. The comparator writes reference/local/diff crops only into the specified output directory and prints the selected source image, exact rectangles, threshold 0.1, count and percentage. `shareBefore`, `share` and `file` are G-Cloud15 Gaia p17; `background` is explicitly G-Cloud15 Chat p16 and only a background sanity check. It rejects input/output path collisions and unsafe output region names before writing, then creates outputs exclusively, so it never overwrites existing reference images or earlier results. A failed later output creation rolls back only fresh artifacts whose device and inode still match the handle created by that invocation; a concurrently replaced file is left in place. This is best-effort stat then unlink, not an atomic guarantee. The background region is a color sanity check, not a shell match. `server/test/gotham-shell-diff.test.ts` verifies identical images give 0%, one changed pixel in 10x10 gives 1%, invalid rectangles fail, and coordinates do not auto-register. The five image-comparison tests dynamically check for the optional no-save `pngjs` and `pixelmatch` dependencies and skip when unavailable, so a clean backend test install does not require the visual-audit packages. The output writer lives in dependency-free `scripts/apps/shell-detail-output.ts`; its three safety tests always run. After adding the named Search regions, an isolated temporary copy without `node_modules` verified 3 pass, 5 skip and 30 assertions; all dependency-free output-safety tests still run. The actual browser component regressions are not skipped by this dependency check.

## Additional public-source hunt

Renewed image searches for the actual product name plus Gotham launcher, File/View menu, Save to folder, recent activity and quick actions returned no comparable opened web shell. Two public first-party leads were examined:

- `https://www.palantir.com/docs/resources/foundry/cross-app-interactivity/dnd-gotham-foundry.gif`: 800x375, 4.3 seconds, cross-application drag demonstration. It does not establish the missing shell menus/dialogs.
- `https://www.palantir.com/assets/xrfr7uokpv1b/5X0BepNqM4yFbSKxs2Ic3L/63d51d87fdc713cd5a13a086d3366696/Screenshot_2024-12-04_at_2.20.22_PM.png`: 1420x904 public Titanium still. It shows the desktop composition, not the same opened web-shell state.

### Public Gaia integration stills rechecked

The public `https://www.palantir.com/docs/foundry/geospatial/add-ontology-data-to-gaia/` page links these native images under `/docs/resources/foundry/geospatial/`:

- `search-template-french-city-search2.png` (2804x1452)
- `add-function-backed-enterprise-map-layer2.png` (2794x1454)
- `gaia-map-geotemporal-series-sync.png` (2788x1442)

They show Gaia content rather than the shared shell. Native top-edge inspection of the first two shows Map layers, Data sources and Tools within the app body, not the shared File/Edit/View row. The initial thumbnail interpretation as a new shell-bar reference was rejected and corrected in team post #9944. These are not valid replacement sources for missing shell states; no pixel score or CSS change was assigned.

A further G-Cloud14 p10 Slides candidate (image object 90, 1157x636) was extracted from its lossless RGB stream and inspected natively. It begins below the shared bar; the top toolbar is the Slides preview toolbar. The Slides frame owner independently confirmed the crop boundary. It cannot supply a shared-bar score.

The exported comparator writer also now rejects path-like region names before creating its output directory. The regression first reproduced an escaped output with `../escaped`, then verified rejection of relative, absolute, nested, backslash and empty names. This is offline tooling safety, not visual matching.

## Local selected-menu detail correction

The base shell-menu styling originally forced every secondary label to `#8f99a8`, even after Blueprint marked its row active. This left a selected row's path/date grey while the primary row color became blue. There is no public opened shell-menu state to pixelmatch, so this is not counted as visual parity. The normal-state label remains muted; only `.bp6-active` labels now inherit their row color. `server/test/gotham-shell-menu-detail.test.ts` reproduced the grey/blue mismatch before the change and verifies equal computed colors after it.

## Round 21 merged-shell recapture

Rechecked the public G-Cloud15 service definition at `https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf`. Extracted native JPEG objects 107 (Chat, page 16) and 110 (Gaia, page 17), both 1203x616. These are the same closed-bar references, not new evidence of opened menus. The existing four-video audit was reused rather than downloading additional videos.

Ran the production server on port 8945 against `fossantir_r21_ref_gotham_shell_look_detail`, signed into the local instance, set its product to Gotham, and captured `/workspace/gaiaHomeApp` and `/workspace/gothamChatApp` in Playwright Chromium at 1604x821. Source Sans Pro 400, 600 and 700 were explicitly loaded and verified. The local top 1604x32 pixels were Lanczos-scaled to 1203x24; the reference uses rows 0 through 23. Pixelmatch threshold remains 0.1 with default antialias exclusion. Side-by-side, 50% overlay and diff images were inspected locally.

| Current production capture | Before | After | Result |
| --- | ---: | ---: | --- |
| Gaia full bar, 1203x24 | 23.5211% (6,791 pixels) | 23.5211% | No runtime change; app prefix, saved title, controls and ordering differ |
| Chat full bar, 1203x24 | 11.7346% (3,388 pixels) | 11.7346% | No runtime change; title and control inventory differ |
| Gaia File label, registered 18x14 | 21.4286% (54 pixels) | 21.4286% | Reproduces retained bright regular-weight label result |
| Launcher, Quick actions and Recent opened locally | N/A | N/A | Captured and inspected; no matching public open-state reference |
| Other surfaces and states in the remaining inventory | N/A for missing references | N/A for missing references | Historical closed-bar diagnostics above remain distinct; no new parity claim |

These fresh full-bar results are not paired improvements over older fixtures: merged shell controls and initial data differ. The File crop still uses reference `(382,5,18,14)` and local `(296,4,18,14)`. The old Share crop coordinates must not be reused on this merged shell: the narrower Gaia search moves Share horizontally. The registered follow-up below preserves both old and current recipes. No additional font or color change is justified by the remaining structurally mismatched pixels.

The actual mounted-detail regression previously omitted the production font declarations. It now follows the mounted-frame fixture: serve the three corpus fonts when available, load and assert each weight, and explicitly report fallback typography when the optional corpus is absent. It also verifies an actual populated Recent row, including its 13px primary text, 12px tabular date, muted date color, 26px row height, 14px icon and saved-file link. This is test coverage, not a visual fix or backend verification. Recent uses the same class on its popover and inner menu; the test selects `[role=menu]` to avoid ambiguous locators.

The mounted check also opens Share for a saved Graph with a synthetic Compass grant. It checks the 13px/26px row, 12px muted role label, 14px principal icon and Compass handoff link. The visible `Share 1` count is distinct from the accessible name `Share`, so the test checks both. No public open Share reference was found.

The same real-shell fixture now opens the Artifact actions Open dialog at 390px width with a deep Compass path. It verifies that the path ellipsizes without reducing the file title below 90px, and that the row retains 13px text and a 14px glyph. This confirms the earlier synthetic file-row regression in the real dialog, without a runtime styling change or public dialog parity claim.

The mounted shell now also checks Copy link, Quick actions and Recent activity tooltip text and verifies the three use identical Blueprint typography and corner radii. These are evidence-limited consistency checks, not a comparison with an unavailable public hover frame.

Verification: the six owned test files initially passed **12 tests, 111 assertions** through the slot limiter; the Round 22 mounted-detail follow-up below raises this to 115 assertions. Biome 2.3.6 reports no errors or changes. No shared runtime file was edited. Future exact comparisons require a comparable public web-shell capture, especially opened launcher, menus, Recent, quick actions, Share, file dialogs, search states and the Foundry transition. Those absent-reference details are complete/evidence-limited under operator disposition #15875, using the verified Blueprint conventions. This audit does not claim 1:1 fidelity.

### Registered merged Share follow-up

Recaptured the same production Gaia viewport with Source Sans Pro loaded, then injected only the former Share typography (`600`, `#f6f7f9`) into that page for a paired comparison with the retained `400`, `#8f99a8`. No production CSS was changed. The current Share button spans x1411..1469 CSS px; its text begins at x1425. The former heavier label expands left to a button x1408..1469 and text x1422. After the same 0.75 Lanczos rasterization, the registered local 32x14 crop is `(1064,4)` for current and `(1062,4)` for former styling. Both use reference `(1070,5,32,14)`.

| Isolated Share typography | Mismatch pixels | Percent |
| --- | ---: | ---: |
| Former styling injected into merged shell | 146/448 | 32.5893% |
| Retained current styling | 81/448 | 18.0804% |

This independently reproduces the historical partial improvement despite the merged frame moving Share 15 image pixels right. The inspected side-by-side, overlay and diff still include the adjacent separator and font-rendering residuals. The result is not parity and is not a new styling improvement.

Use `shareMergedBefore` and `shareMerged` in `scripts/apps/shell-detail-diff.ts` for these current coordinates. Historical `shareBefore` and `share` remain unchanged. A synthetic test sets pixels on and outside the new rectangle to verify exact inclusion boundaries rather than automatic registration. The comparator suite passes 7 tests/48 assertions and Biome 2.3.6 passes.

### Public security documentation cross-check

A fresh request to `https://www.palantir.com/docs/gotham/` still resolves to the public security overview. Followed its third-party-application and user-generated-token documentation, rather than assuming all Gotham documentation was unavailable. The native images `token_dashboard.png` and `3PA-third-party-app-page.png` under `/docs/resources/gotham/platform-security-third-party/` show light-theme settings pages with their own left navigation and content cards. They are not the shared dark app bar or launcher and were rejected as component-detail proxies. The public pages are `/docs/gotham/platform-security-third-party/user-generated-tokens/` and `/docs/gotham/platform-security-third-party/third-party-apps-overview/`. No credentials were used.

Fresh video discovery queries for Gotham recent activity/quick actions and search/developer deskside returned the already-reviewed defense recording, Maven footage and Foundry tutorials. No additional video was downloaded and no new same-state shell reference was established. A separate read-only review also supplied no new open-shell image. A renewed exact query (`palantir gotham global search top bar app switcher demo`) likewise returned the same reviewed material. These checks do not change any score or the source-blocked inventory.

## Round 22 integrated revalidation

The later Platform service-definition URL `https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/537897689861072-service-definition-document-2026-01-29-1213.pdf` has SHA-256 `829765f9c7fd1bff1b4cac3e1aa89bfe93090e12b2fc7e2ff5dfe95c908f8557`, byte-identical to the already reviewed `131276691828957-...-1212.pdf`. Its screenshot atlas adds no pixels or new shell state, so existing measurements are retained rather than duplicated.

Re-ran the six owned detail and comparator files on the integrated branch through the slot limiter: **12 tests, 111 assertions, all passed**. This exercises the actual mounted shell with corpus Source Sans Pro weights 400, 600 and 700, populated Recent rows, saved-Graph Share grants, launcher and Quick actions icons, Blueprint tooltips, and the narrow Open dialog. No runtime change was justified by this check.

Renewed public video queries covered `Gotham web application launcher search recent activity`, `Gotham quick actions recent activity launcher application menu demo`, and `Gotham developer deskside search app launcher`. Returned titles were unrelated ontology, AIP, company-explainer and notebook material, not a comparable opened web shell. No video was downloaded. The public Gotham documentation root remains reachable (308 to the slashless page, then 200), and the G-Cloud15 PDF remains available as `application/pdf` (200). The image/web search provider returned `search failed` for two additional exact queries; those failures are not evidence of source absence.

Historical measured crops are retained rather than relabelled as fresh measurements: Gaia 23.5211%, Chat 11.7346%, File 21.4286%, and registered retained Share 18.0804% all remain above the strict 2% gate. Missing open-state rows stay N/A. The evidence-limited disposition does not certify strict 1:1, and neither passing local tests nor an exact empty-background patch can supply that certification.

A read-only component audit identified missing regression coverage for the retained 7px horizontal app-menu padding and actual mounted FileBar mini buttons. The mounted test now asserts that padding, 20px targets, 13px glyphs, 2px radii, the favorite button's amber selected color, and the actual current launcher row’s matching blue text/icon/selection paint. The synthetic fixture already checked mini-button metrics, but did not prove real Blueprint composition preserved them. The final six-file run passes **12 tests, 117 assertions** including the selected-launcher follow-up. No runtime styles changed, and these checks are not additional pixel parity results. The independent source-search helper failed without returning a source, so it is not counted as a completed evidence audit.

### Independent scaled fixture comparison

Extracted G-Cloud15 images 107 and 110 and captured the compiled shell with all three corpus font weights in Chromium at 1604 × 821. This was a mounted fixture with synthetic API responses, not the production-server run or the frame audit’s native-size run. The local top 32 rows were scaled to 1203 × 24 with Lanczos. Pixelmatch threshold 0.1 with default antialias handling gave unchanged full-bar scores of **23.7393%** for Gaia (6,854 pixels) and **12.3511%** for Chat (3,566 pixels). Control placement and inventory visibly differ; the fixture scores are not before/after improvements over the earlier production capture.

The registered Gaia File crop reproduced **21.4286%** (54/252) and retained Share reproduced **18.0804%** (81/448), unchanged. The Chat empty-background patch reproduced **0.0000%** (0/6,000). Only the background patch matches; this does not justify any further shared component styling change or a 1:1 claim.

The fixed rightmost search rectangle `(1108,0,95,24)` was also compared with the same fixture and native Gaia reference. Idle search differs by **21.3596%** (487/2,280), unchanged before/after. A diagnostic filling the local field with `Search` instead of showing its idle placeholder increases the difference to **22.3246%** (509/2,280); it is a different input state and was not retained. The search crop includes rasterized frame edges, icon and placeholder content, so neither score establishes a component-only change. Reference, local, diff, side-by-side and overlay outputs were inspected, then removed. No runtime change followed.

A separate contrast check measured the idle placeholder `#738091` against `#161b20` at 4.31:1. A browser-only `#778495` trial raises it to 4.55:1, but worsens the registered search mismatch from 487 to 488 pixels (**21.3596% → 21.4035%**). The native placeholder is darker, not brighter. The CSS and proposed assertion were reverted rather than presenting an accessibility trade-off as a footage match; a deliberate accessibility policy would be needed to choose that divergence. The source score and shipped color remain unchanged.

A further populated compiled-shell inspection at 1280 × 720 exercised a saved graph with Compass breadcrumbs, title rename, a pinned favorite, Recent with a date, a two-principal Share list and a selected long-name project in Save to. No additional component-detail defect was reproduced. The script’s subsequent Open-dialog capture encountered Blueprint’s outgoing dialog portal still mounted alongside the new dialog; the strict-locator error is a capture-script sequencing issue, not a demonstrated product defect. Existing mounted Open-dialog regression remains green. These local states have no public equivalent frame and retain N/A visual scores; all inspection images were removed.

Port 8945 has no listener, the assigned `fossantir_r22_ref_gotham_shell_look_detail` database is absent, and the task reference scratch directory was removed after a public PDF availability check. No footage, frames, screenshots or PDF assets are committed.

## Round 23: Gaia and Chat idle search

Reopened G-Cloud15 objects 107 and 110 from the public service-definition PDF above. Both show the same short, dark idle search field. The prior local Gaia field had the short height but a lighter fill; Chat had both the lighter fill and a taller field. Scoped Gaia and Chat to `#111417`, with Chat using the same 20px height as Gaia. Other apps keep their previous styling: equivalent captures do not establish the change for them.

For a paired comparison the compiled shell was mounted in Chromium with synthetic APIs at 1604x821 and the three production Source Sans Pro weights loaded. The 1604x32 bar was Lanczos-scaled to 1203x24, then compared to the native JPEG reference at threshold 0.1 with default antialias exclusion. Search uses the fixed rectangle `(1108,0,95,24)` and full bars use `(0,0,1203,24)`. The same fixture and app state were used on each side of the change. Side-by-side crops, overlay and pixelmatch output were inspected.

| Surface | Before | After |
| --- | ---: | ---: |
| Gaia idle Search | 487/2,280 (21.3596%) | 416/2,280 (18.2456%) |
| Chat idle Search | 539/2,280 (23.6404%) | 430/2,280 (18.8596%) |
| Gaia complete bar | 6,854/28,872 (23.7393%) | 6,783/28,872 (23.4933%) |
| Chat complete bar | 3,566/28,872 (12.3511%) | 3,447/28,872 (11.9389%) |

All remain above 2%; differing placeholder, icon, rasterization and surrounding controls remain visible. These fixture measurements are not interchangeable with the native-width frame owner's production captures. Darker border, removed glyph divider and muted glyph trials were rejected: they did not improve both app crops reliably. No changes were made to unseen search states or other apps. The source has no matching open launcher, Quick actions, Recent or dialog image, so those rows remain N/A, not matched.

The scoped search regression first failed against the old Gaia fill and then passed with the new style. Search, mounted detail and all-app bar tests passed **3 tests, 669 assertions**; the all-app sweep preserves search widths and reachability. A subsequent compiled-shell check loads Gaia and Chat at 1604x821 and verifies each actual field's fill, height, width and 14px icon, with the icon and input contained inside the field. That mounted test passes **1 test, 60 assertions**. Biome 2.3.6 completed with pre-existing shared stylesheet warnings and no errors. Renewed public video discovery for launcher, developer deskside, AIPCon and Gaia returned the previously reviewed recordings or unrelated material; no extra video was downloaded. Image searches for launcher and recent activity produced no results, while another search failed. The public Gotham docs root and service PDF returned HTTP 200 but supplied no additional same-state reference.

### Search outline follow-up

Reopened the same native xref 107 and 110 JPEGs and captured the compiled shell at 1604x821 with production fonts, scaling its bar to 1203x24 as above. The source's flat vertical search edge is neutral `#3d4043`, rather than the local blue-gray `#404854`. The Gaia and Chat outline is now scoped to `#3d4043`; other apps retain their existing outline because no equivalent source has established a change. The fixed right-edge crop is `(1193,3,6,17)`, and the search and bar rectangles remain unchanged. Pixelmatch threshold is 0.1 with default antialias exclusion.

| Surface | Before | After |
| --- | ---: | ---: |
| Gaia Search right edge | 22/102 (21.5686%) | 11/102 (10.7843%) |
| Chat Search right edge | 20/102 (19.6078%) | 10/102 (9.8039%) |
| Gaia Search | 416/2,280 (18.2456%) | 408/2,280 (17.8947%) |
| Chat Search | 430/2,280 (18.8596%) | 418/2,280 (18.3333%) |
| Gaia complete bar | 6,783/28,872 (23.4933%) | 6,775/28,872 (23.4656%) |
| Chat complete bar | 3,447/28,872 (11.9389%) | 3,425/28,872 (11.8627%) |

The edge, whole search and complete bars remain above 2%; the border correction is partial. The top and bottom edge crops were unchanged by the border-color trial. Synthetic CSS and actual mounted app tests verify the scoped outline, size and fill; the former fails against the old outline. The final six-file detail suite passes **12 tests, 122 assertions**, and Biome reports no error-level diagnostics. A later disposable four-owner merge combining `29b1ea28d`, the controlled-disclosure state head and the shell-owned action guard `4f6887871` retains the two `main.tsx` JSX resolutions and the states `gotham-shell-recent-share-tab.test.ts` superset; it passes **14 tests, 185 assertions** across search, mounted detail, menu shortcuts, Recent/Share Tab and artifact-save tests. Temporary worktrees were removed.

### Search vertical alignment follow-up

The same xref 107/110 pair was recaptured with the 20px neutral-outline field. Moving Gaia and Chat's short field up one CSS pixel aligns its flat top edge and improves the text and glyph crops. The implementation uses an integer `margin-top: -2px` on the flex-centered field, moving its actual top from 5.5px to 4.5px; width and height stay unchanged. Other apps retain their prior alignment. The local bar was again rendered at 1604x821 and Lanczos-scaled to 1203x24. Threshold 0.1, default antialias exclusion. Fixed reference/local rectangles are top `(1155,2,35,4)`, bottom `(1155,16,35,5)`, right `(1193,3,6,17)`, whole Search `(1108,0,95,24)` and bar `(0,0,1203,24)`; the registered glyph and text offsets are documented below.

| Surface | Before | After |
| --- | ---: | ---: |
| Gaia and Chat top edge | 35/140 (25.0000%) | 0/140 (0.0000%) |
| Gaia bottom edge | 35/175 (20.0000%) | 7/175 (4.0000%) |
| Chat bottom edge | 35/175 (20.0000%) | 2/175 (1.1429%) |
| Both registered glyph crops | 76/225 (33.7778%) | 62/225 (27.5556%) |
| Both registered placeholder crops | 181/990 (18.2828%) | 131/990 (13.2323%) |
| Gaia right edge | 11/102 (10.7843%) | 12/102 (11.7647%) |
| Chat right edge | 10/102 (9.8039%) | 12/102 (11.7647%) |
| Gaia whole Search | 408/2,280 (17.8947%) | 349/2,280 (15.3070%) |
| Chat whole Search | 418/2,280 (18.3333%) | 359/2,280 (15.7456%) |
| Gaia complete bar | 6,775/28,872 (23.4656%) | 6,715/28,872 (23.2578%) |
| Chat complete bar | 3,425/28,872 (11.8627%) | 3,370/28,872 (11.6722%) |

Only the top edges and Chat bottom edge meet 2%; the whole controls and bars do not. For the remaining Gaia bottom edge, browser-only bottom-border trials `#4a4d51`, `#55585b` and `#404040` all left the fixed crop at 7/175, `#303337` worsened it to 42/175, and `#606367` left the crop unchanged while worsening whole Search 349 to 350 pixels. No bottom-only color change was retained. A capture-scale diagnostic rendered the same CSS geometry at Chromium DPR 1, 1.25, 1.5 and 2 before Lanczos scaling to 1203x24. Gaia whole Search mismatches were 349, 323, 339 and 337 pixels respectively; the complete bars were 6,715, 6,645, 6,650 and 6,654. The reference's device scale and resampling are not known, so these are not paired code improvements and do not justify CSS changes. All whole crops still exceed 2%. The 21px-height alternative lowered the whole counts further but did not align the bottom edge or placeholder, and changes field height. A fractional upward shift also scored slightly better but is not needed to align these source elements; the integral offset is retained. A browser-only placeholder trial gave 131/990 for the current `Search...`, 124/990 for `Search`, 132/990 for a Unicode ellipsis and 13/990 for an empty placeholder. The source may show a different input state, and removing the local search hint would change interface semantics, so no placeholder change was retained. A later grayscale color sweep confirms the same trap: the fixed 66x15 crop falls from 131/990 to 70/990 at `#404040`, but this largely erases the text absent from the reference and gives only about 1.8:1 contrast against the field. It is not an equivalent-state match and was rejected. A 12px text trial similarly changes the raster of the absent reference hint rather than establishing a source-backed size. Static regression failed before the change and passes after; actual mounted Gaia and Chat check the 4.5px top, 20px height, contained icon/input, border and fill. Six detail files pass **12 tests, 122 assertions**, and Biome has no error-level diagnostics. The compiled all-app bar sweep also passes **1 test, 606 assertions**, retaining Search width and reachability across narrow and medium viewports. A manually resolved four-owner merge including this alignment passes **14 tests, 185 assertions** across Search, mounted detail, menu shortcuts, Recent/Share Tab and artifact Save.

### Search glyph size check

The rightmost 95x24 crop is useful for comparing the end of the bar, but not for choosing an icon size. A browser-only 12px icon trial reduced that crop to 17.2368% in Gaia and 17.7632% in Chat. Chat's field is 20 CSS pixels wider: its glyph lies left of the fixed crop. The apparent improvement can therefore come from moving the placeholder, not matching the glyph.

Compared the glyph itself in a fixed 15x15 rectangle, with no per-trial translation: reference `(1111,3)`, local Gaia `(1112,3)`, local Chat `(1097,3)` after scaling. Both apps gave 77/225 mismatched pixels at the retained 14px size, 84 at 12px, 79 at 13px, 84 at 15px and 101 at 16px. Kept the 14px glyph. The unchanged 34.22% mismatch is not a match and does not justify shrinking the icon.

A later registered icon-inset sweep compared 4–10px left padding to the retained 7px on both apps. The fixed 15x15 glyph crop gave 77/225 at 7px, 97 at 4px, 88 at 5px, 75 at 6px, 90 at 8px, 100 at 9px and 106 at 10px. The whole rightmost crop favored 5px (Gaia 416 to 385, Chat 430 to 405), but the glyph itself worsened; the difference also moves the placeholder. A neutral `#8f8f8f` icon trial gave 72/225, but did not change the whole Gaia crop and the JPEG and antialias residuals remain large. Neither the 1–5 pixel isolated difference nor the mismatched placeholder justifies a style change.

A registered placeholder-region check used a 66x15 rectangle with origin `(1128,4)` in the reference and local Gaia, and `(1113,4)` in local Chat. The 12px trial changed 181/990 (18.28%) to 173/990 (17.47%) in both apps. Changing the gap from 8px to 6px gave 175/990 (17.68%), but widening it to 10px also lowered the count to 176/990 (17.78%). The small, non-directional gap result and dissimilar placeholder raster do not establish a different spacing or font size. No change was retained.

Two public orbital engineering figures shared by the Satellites team from `https://blog.palantir.com/frontend-engineering-at-palantir-plotlines-in-three-js-c0c47f310715` were also reopened at native 3296x1650 and 2954x1652. They show a standalone globe, list and timeline, but their top edges do not include the shared app bar or an opened shell control; they cannot replace the missing shell references.

An independent read-only audit of `main.tsx`, `files.tsx`, shell CSS and the six detail tests found no additional demonstrated component defect. It noted that artifact breadcrumbs, folder breadcrumbs and menu headings have less dedicated detail coverage; without matching public images, a coverage gap alone is not evidence for a visual adjustment. After adding fixed Search comparator regions, the final six-file detail run passes **13 tests, 140 assertions**.

The authenticated production server on port 8945 was also checked with Chromium at 1604x821. Gaia reports a 120x20 search field and Chat 140x20; both have `rgb(17, 20, 23)` fill, a 14px icon and Source Sans Pro text. This confirms the compiled-fixture changes reach the real shell. The server was stopped by its port and the assigned round-23 database was dropped afterward. A temporary detached four-owner merge with frame `c991af6a8`, states `66ba23d17` and flows `0c457e328` completed cleanly and passed **9 tests, 208 assertions** across selected detail, frame, search-state and shortcut suites. A later composition with frame `1f18b799d` and flows `01282a698` passed 25 of 26 tests: the disabled-Save Escape test timed out once waiting for its menu to detach. The same merged shortcut suite then passed **6 tests, 54 assertions** in isolation. The flows owner traced the failure to the test pressing Escape before the popover had transferred focus; `511a118c7` waits for the menu's enabled item or menu container to receive focus without changing runtime code. With that test fix, a fresh detached composition of frame `1dc5c25b2`, states `f93c544a3` and flows `d9c65096a` passes **26 tests, 306 assertions** across the eight selected shell detail, frame, picker, search and shortcut files. A subsequent composition with states `d98b73123` passes **9 tests, 199 assertions** across menu exit, shortcuts, mounted detail and search. The later flows capability commit `19bdb2896` conflicts with states in one `main.tsx` JSX hunk. A disposable resolution retained the flows `FileBar` capability props and the states `loadingStars || savingStar` accessibility attributes. That resolution passed **14 tests, 240 assertions** across mounted detail/frame, shortcuts, favorites-load, search/menu and folder picker, followed by **3 tests, 68 assertions** using the actual artifact-save, favorites-load and mounted-detail files. The later states `4bf8d7df9` adds a second conflict: retain its controlled `AppMenu` wrapper and the flows `menuItems(m, active, shown, file, key)` and `disabled={item.disabled}`. A disposable merge preserving both resolutions passes **12 tests, 313 assertions** across menu exit, shortcuts, artifact capability, favorites load, mounted frame/detail and search. Flows `899d4065a` extends the call to `menuItems(m, active, shown, file, key, off)` to disable inert commands for disabled apps. A new disposable merge retaining that argument and the same controlled wrapper passes **12 tests, 227 assertions** across menu exit, shortcuts, artifact capability, favorites load, search and mounted detail. A further merge with states `dcb7f9d38` and flows `e0c97dc61` passes **11 tests, 182 assertions** for menu exit including held Space, shortcuts, artifact capability and mounted detail. After the authoritative favorite-read retry in states `6caecb479`, a resolved merge with the same flows head passes **14 tests, 145 assertions** across favorites, load, hash, mounted detail, artifact capability and shortcuts. The subsequent Tab-exit state `87902bd81` and flows `0c86e2ee5` composition preserves both JSX resolutions and passes **12 tests, 218 assertions** across menu exit, shortcuts, mounted detail and artifact-save tests. The later controlled Recent/Share disclosure `b85cf1a8d` composes with the same flows head and passes **14 tests, 231 assertions** across menu exit, shortcuts, delayed Recent focus, Share access, mounted detail and artifact-save tests. The newer flows `7be421137` adds an add/add conflict in `gotham-shell-recent-share-tab.test.ts`; retaining the states version keeps both the Tab/Shift+Tab checks and its additional six Escape-then-Tab repetitions. With the two JSX resolutions above, that merge passes **4 tests, 113 assertions** across this test, delayed Recent focus, Share access and mounted detail. The cross-app handoff adds `key={active.id}` to the same flows `FileBar` opening element; keep it alongside the capability props and states star attributes. Flows `761ff1fde` plus states `977bdf9ac` and the current detail/frame changes pass **5 tests, 120 assertions** for app switch, Share access, Recent/Share Tab, Search and mounted detail after these resolutions. Flows `c119a4555` introduces a third `main.tsx` hunk: retain the states `shareRoute` layout effect and the flows route listener, replacing its old popover callbacks with `quick`, `inbox`, `recentMenu` and `shareMenu` controlled `setOpen(false)` calls and their setter dependencies. With the preceding resolutions, the four-owner composition passes **7 tests, 138 assertions** across route transients, search states, app switching, Share navigation, Recent/Share Tab, mounted detail and Search. Flows `7a6ffac4b` separates `menuRequest` from `searchRequest`: retain controlled inbox, Recent, Share and `AppMenu` wrappers with `menuRequest` keys; the shortcut closes all four controlled popovers and increments both counters, while route navigation closes them and increments only `menuRequest`. A fresh resolved merge passes **16 tests, 215 assertions** across route history, Search state, shortcuts, app switching, Recent/Share Tab, Search styling and mounted detail. Flows `8fe54412b` changes the shortcut listener to capture phase so focused Blueprint menu rows cannot activate on Ctrl+Space; preserve `true` on both add/remove listener calls in the controlled-state shortcut effect. A later resolved merge with this change passes **16 tests, 225 assertions** across the same seven files, including its focused-menu regression. Flows `ae75879bf` additionally asserts that the launcher shortcut does not open a background tab; a four-owner resolved composition passes **13 tests, 179 assertions** across shortcut, Search state, route transients and mounted detail. After flows merged current main at `f59ca81f6`, a disposable merge with detail succeeds cleanly and passes **15 tests, 209 assertions** across Search styling, mounted detail, menu shortcuts, route transients, Recent/Share Tab and file switching. Later FileBar dialog ownership fix `7aaf8e61f` also merges cleanly with detail; switch-file, folder picker, Open error, Search and mounted detail pass **7 tests, 105 assertions**. The follow-up Forward-navigation reset `2fbd67b70` passes the same composition with **7 tests, 106 assertions**. The subsequent delayed Save to owner guard `615a2e8e1` passes those five files with **7 tests, 109 assertions**. The Move failure keyboard-focus fix `37a6097ca` also merges cleanly and passes the five files with **8 tests, 112 assertions**. Shared file-dialog exit focus `0a5c22e40` composes with detail and passes **8 tests, 113 assertions** across Open error, folder picker, app switching, mounted detail and Search. The later unmounted FileBar Save guard `236355321` composes cleanly with detail and the expanded comparator: switch-file, folder picker, Open error, Search, mounted detail and diff pass **16 tests, 179 assertions**. Breadcrumb keyboard activation `7fceea4f9` also composes with detail; folder picker, mounted frame/detail, Search and diff pass **15 tests, 245 assertions**. Same-file rename generation `663a5477e` merges cleanly with detail and passes **8 tests, 108 assertions** across location races, app switching, folder picker, mounted detail and Search. The subsequent overlapping-dialog regression `9a0e2b049` composes with detail and passes **7 tests, 103 assertions** across switching, folder picker, Search and mounted detail. The dynamic launcher-settings focus fix `75decc9c7` composes with detail and passes **13 tests, 158 assertions** across launcher settings, menu shortcuts, Search and mounted detail. This is integration guidance, not a change to either sibling branch. Temporary worktrees were removed.

Strict 1:1 remains unverified for the pictured bars and impossible to assess for missing open states. Do not interpret these partial improvements as a complete visual match.

## Round 24 evidence recheck

Re-extracted and inspected the native 1203 × 616 RGB image streams from the public G-Cloud 15 service definition linked above (p. 16, Chat, object 107; p. 17, Gaia, object 110). The PDF has the same SHA-256 as the equivalent atlas recorded in Round 22. Both pictures show resting bars and neither shows an opened control. The frame owner's parallel search for launcher, quick actions and Recent activity, and an independent open-web/image search for those controls and the application switcher, returned no equivalent open-state image. The public Gotham documentation root still resolves to the security overview. No videos were downloaded this round; the `yt-dlp` executable was unavailable in this checkout's environment. Prior video timestamps still apply.

The two atlas images have identical decoded soft masks (objects 108 and 111). In the first 24 rows, only the final column, x1202, is translucent (alpha 79); all other pixels are opaque. The recorded comparison uses the embedded RGB streams, not the PDF page composite. Compositing that column could affect at most 24 of 2,280 pixels (1.05 percentage points) in the whole Search crop; it cannot explain the remaining 15% mismatch. None of the registered File, Share or right-edge crops intersects that column. No crop or threshold was changed.

Normal-color runtime styles did not change in this round. These are the last comparable scaled Chromium measurements from Round 23:

| Surface | Round 23 reference comparison | Equivalent Round 24 remeasurement |
| --- | ---: | ---: |
| Gaia full bar | 23.2578% | Unmeasured |
| Chat full bar | 11.6722% | Unmeasured |
| Gaia idle Search | 15.3070% | Unmeasured |
| Chat idle Search | 15.7456% | Unmeasured |
| Gaia File label | 21.4286% | Unmeasured |
| Gaia Share label | 18.0804% | Unmeasured |
| Open launcher, Quick actions, Recent activity, Search results and Foundry handoff | N/A | N/A |

The isolated server migrated the assigned database and bound port 8945. A fresh compiled-shell Chromium capture timed out at local navigation before rendering, and the mounted test attempts did not complete under shared-host load above 500. The isolated comparator suite subsequently passed all 8 tests and 66 assertions through the slot limiter. The isolated menu-detail test also passed 1 test and 4 assertions, checking compact type, icon size, row metrics and isolation from app menus. The artifact-bar and Open-row tests passed 2 tests and 5 assertions, covering mini-button dimensions, label weights and readable file names beside long paths. The final combined run of the five focused files, including the Account-aware comparator and forced-color launcher checks, passed 13 tests and 98 assertions. Pairwise merge checks against the frame, states and flows branches were clean; these are local checks, not new reference measurements. This does not establish a regression or a new visual score. A later standalone rerun after host load eased passed the mounted detail test with 60 assertions. The full six-file detail/comparator run then passed 14 tests and 158 assertions. This local verification does not add a reference measurement. Further matching needs an equivalent public web capture for open controls and a same-scale, same-state resting capture to distinguish text and glyph differences from data and rasterization. No unsupported styling change was retained.

### Current Chat bar placement diagnostic

A later loopback-only compiled-shell capture reached Chat with the corpus fonts loaded at 1604 × 821; the subsequent Gaia navigation timed out. The 1604 × 32 Chat bar was Lanczos-scaled to 1203 × 24. At threshold 0.1, the fixed rightmost Search rectangle `(1108,0,95,24)` differed in 536 of 2,280 pixels (23.5088%). The local 140px field retains the 20px height and neutral outline, but ends at CSS x1560 because the Account trigger follows it. The fixed rectangle now includes the Account trigger and excludes part of Search. The crop and its diff were inspected; this is a placement diagnostic, not a comparable Search component after-score. The unchanged blank background patch still scores 0/6,000. No control was moved or hidden to improve the score.

Registering the field by its right edge instead (reference `(1092,2,107,20)`, local `(1064,2,107,20)`) gives 388/2,140 differing pixels (18.1308%). With the same 28px horizontal translation, the top strip is 0/140, the bottom strip is 2/175 (1.1429%), and the right strip is 5/102 (4.9020%). The overlay and diff show matching flat top and bottom edges but residual differences around the icon and text. This is a new single-capture diagnostic, not a before/after improvement over the earlier fixed rectangle. The complete field is still above 2%. To reproduce these four rectangles with the Account trigger present, use the `chatSearchAccount`, `chatSearchAccountTop`, `chatSearchAccountBottom` and `chatSearchAccountRight` presets in `scripts/apps/shell-detail-diff.ts`. The comparator suite passes 9 tests and 74 assertions, including the fixed registration. The historical `chatSearch` presets are unchanged.

### Current Gaia and Chat resting bars

A loopback-only fixture captured both apps after booting the compiled shell once on Graph and switching routes with same-document navigation. Chromium used a 1604 × 821 viewport with the three production Source Sans Pro weights loaded. The local 32px bars were Lanczos-scaled to 1203 × 24, then compared with the native atlas streams at threshold 0.1 with default antialias exclusion. Both fields were 20px high at CSS y4.5, with `#111417` fill and `#3d4043` border. Gaia measured 120px wide at CSS x1440; Chat measured 140px wide at x1420. Account follows Search in both local bars.

| Surface | Reference rectangle (x, y, w, h) | Local rectangle | Differing pixels |
| --- | --- | --- | ---: |
| Gaia complete bar | `(0,0,1203,24)` | Same | 7,030/28,872 (24.3489%) |
| Chat complete bar | `(0,0,1203,24)` | Same | 3,533/28,872 (12.2368%) |
| Gaia Search | `(1108,2,91,20)` | `(1080,2,91,20)` | 288/1,820 (15.8242%) |
| Chat Search | `(1092,2,107,20)` | `(1064,2,107,20)` | 388/2,140 (18.1308%) |

Use `gaiaBar` and `chatBar` for the complete top strips. Use `gaiaSearchAccount` and its `Top`, `Bottom` and `Right` variants for the Gaia field and edge crops. These presets preserve the historical `gaiaSearch` rectangles and share the current Chat presets' fixed 28px local translation. The comparator suite passes 10 tests and 90 assertions, including both full-strip boundaries and source identities. The edge strips use the preceding Chat recipe for both apps. Gaia scores 0/140 at the top, 7/175 (4.0000%) at the bottom and 8/102 (7.8431%) at the right; Chat reproduces 0/140, 2/175 and 5/102. The tight diffs were inspected. These are current-branch diagnostics with Account present, not a paired CSS trial or an improvement over the historical rectangles. No runtime change was made; the directly pictured fields and full strips remain unmatched. The mounted corner-radius trial stalled before capture. A no-navigation Chromium fixture subsequently rendered the production field fill, border and dimensions without text or icons, at the same 0.75× scale. Using the fixed 28px horizontal registration, the top- and bottom-right 9 × 7 crops begin at reference `(1191,2)` and `(1191,15)`. At threshold 0.1, radii 0, 1, 2, 3 and 4px give Gaia mismatch counts of 1+8, 1+8, 1+9, 0+8 and 1+9; Chat gives 1+7, 1+7, 1+6, 0+8 and 1+8. The 3px trial improves Gaia by two pixels but worsens Chat by one. This isolated paint diagnostic does not support a shared radius change, so the 2px radius stays.

### Search in forced colors

The shell Search field normally uses an outer box shadow to mark focus and suppresses the input's outline. Chromium suppresses that shadow in forced colors. The field now uses a 2px system `Highlight` outline while focused in that mode, with a 1px offset from its border. The outline disappears on blur, and ordinary focus keeps the original shadow. With the new rule removed, Chromium reported `outline-style: none` after suppressing the shadow. With the rule restored, the focused test passed 1 test and 9 assertions through the slot limiter, both alone and alongside the broader mounted detail test. In the combined run, the mounted test reached 50 assertions and then hit its 60-second limit; a standalone retry reached 58 before the same limit. Blocking off-origin requests did not resolve the timeout. Separating the Search checks identified a navigation timeout on the loopback Gaia document before its first assertion; waiting for DOM content instead of the full load did not resolve it either. Neither fixture change was retained. This is a local accessibility fix, not a footage match: the public atlas does not show Search focused in forced colors, so the visual comparison is N/A before and after.

### Independent component-only review

A fresh read-only review of the recorded trials, Search and bar CSS, and fixed-crop comparator identified no additional defensible component-only correction. Existing source-backed Search height, fill, outline and alignment remain supported. Rejected icon, inset, placeholder, font and color trials do not establish another correction; Account placement cannot be repaired by changing Search typography. No files or scores were changed by the reviewer. The directly pictured residuals remain unmatched rather than evidence-limited.

### Launcher selection in forced colors

A Chromium menu fixture with the shipped Blueprint and Gotham styles confirms that the selected launcher row keeps a distinct background and matching icon and text colors in both light and dark forced-color schemes, even when Blueprint suppresses the focus outline. The expanded regression passed 1 test and 10 assertions, including after the fixture was corrected to apply Blueprint's focus-suppression class to the document root (`576fc0161`), as the shipped focus manager does. The subsequent link-accurate fixture also passes 1/10 while the selected anchor is hovered and focused (`927ce3e50`). No runtime change was needed. The public references do not show this state, so before and after remain N/A.

## Round 26: Gaia Search text baseline

The [Gaia map demo at 00:15](https://www.youtube.com/watch?v=Q5uVckUvGcQ&t=15s) shows `Search`. On the native 1920 × 1080 frame, the placeholder's bright pixels (green channel >100) span y11–20. On the compiled Gaia Home shell in Chromium at DPR 1, with the three production font weights loaded, they span y8–17. The [G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf), p. 17, image 110, shows the field and magnifier, but has no legible placeholder to register. It cannot independently establish the text baseline.

A browser-only trial translated the input vertically without moving the magnifier or field. The counts below use the fixed `gaiaVideoField`, `gaiaVideoCommon`, `gaiaVideoText` and `gaiaSearchAccount` recipes at pixelmatch threshold 0.1. The last column compares the 1604 × 32 capture scaled to 1203 × 24 with Lanczos. Negative offsets move the input up.

| Input offset (CSS px) | Demo whole / 3,080 | Demo common / 2,400 | Demo registered text / 700 | G-Cloud whole / 1,820 |
| ---: | ---: | ---: | ---: | ---: |
| -2 | 802 | 536 | 237 | 262 |
| -1 | 805 | 539 | 195 | 267 |
| 0 | 797 | 531 | 160 | 266 |
| +1 | 794 | 528 | 213 | 262 |
| +2 | 780 | 514 | 229 | 263 |

The existing registered-text recipe subtracts the observed 3px baseline discrepancy, so it measures letter shape, not absolute placement. A second 50 × 20 crop at y5 in both images (reference x1799, local x1790) keeps the real baseline difference: moving down 2px improves 289/1,000 to 249/1,000, and the whole demo field improves from 25.8766% to 25.3247%. This is evidence for lower text in the demo, not for translating the entire interactive input: that would also displace the caret and hit area in a 20px control. Neither reference shows those states. No runtime edit was retained. Shipped before/after is unchanged at **25.8766%** (demo) and **14.6154%** (G-Cloud).

The public Gotham docs entry still serves the Security overview. A renewed open-shell web query failed, and `yt-dlp` was unavailable; neither result establishes that footage does not exist. The corpus Sheets SVG `0de3d2fadee4d481d4eda2cd0165ca1627af193f897b7c4a7a30e7b6d32a0d7a` is a green Foundry resource icon, not a screenshot of the Gotham launcher. Open launcher, Quick actions, Recent activity and Foundry handoff comparisons remain N/A. The isolated live route redirected to login; no sign-in was attempted. Measurements are from the compiled fixture, not that redirect. The comparator passed 12 tests and 102 assertions.

### Idle Home placeholder correction

A follow-up isolated the paint of `::placeholder` from the input itself. In a compiled 1920 × 1080 Gaia Home capture, moving only that paint down 3px aligned its bright ink with the demo. At threshold 0.1, the whole field improved **797/3,080 → 770/3,080 (25.8766% → 25.0000%)**; the common field **531/2,400 → 504/2,400 (22.1250% → 21.0000%)**; the same-y text crop **289/1,000 → 214/1,000 (28.9% → 21.4%)**. The 2px and 4px alternatives scored 24.9% and 26.7% for that text crop. No field edge, magnifier, hit target or caret moves. The focused input uses its regular placeholder position. This initially changed only the local Home fixture. The applicability correction below also applies the paint to the Gaia editor, leaving Chat and other apps unchanged.

`186b81a61` retains the 3px adjustment. A fresh capture with the shipped stylesheet and no injected style was identical to the retained trial bar. The mounted Home regression failed before the change and passed afterward (1 test, 9 assertions), checking the idle and focused placeholder transform and stable input bounds alongside the focus styles. The complete pictured field still differs substantially; no parity claim.

### Closed Gaia launcher with Home fixture

At 00:15 in the same Gaia map demo, the instance mark and downward caret occupy the left 59px of the 32px bar. A 1920 × 1080 compiled Home fixture used the same configurable mark as the demo rather than comparing different instance artwork. The original 20px mark and 8px gap place both icons too far right. `ed875a6c9` uses a 17px mark, 7px gap and 10px leading inset on Home, retaining the 68px button width, configurable image, and menu behavior. The first implementation was limited to Home. The applicability correction below extends it to the Gaia editor without changing non-Gaia routes.

| Fixed native crop (x, y, width, height) | Before | After |
| --- | ---: | ---: |
| Pictured trigger (0, 0, 59, 32) | 16.7373% | 9.0572% |
| Mark (9, 5, 23, 22) | 45.0593% | 17.9842% |
| Caret (32, 7, 25, 18) | 8.4444% | 6.0000% |

Measurements use pixelmatch 0.1 with no rescaling or origin shift. The crop ends at the reference divider, not at the local trigger edge. The mounted route-switch test verifies mark and caret positions and an unchanged button width on Graph and Home (1 test, 2 assertions). The open launcher still lacks a paired frame. The Search text comparison above is now reproducible with `gaiaVideoSameYText` in `scripts/apps/shell-detail-diff.ts`; the comparator passed 12 tests and 105 assertions.

### Resting launcher caret paint check

A later paint-only comparison found a capture trap: a new Chromium page's pointer starts at (0, 0), inside the launcher. The earlier fixture's white caret is therefore hovered, not idle. Explicitly moving the pointer away makes the shipped caret `#abb3bf`, already close to the brightest native source pixels. With the pointer away and all positions held fixed, replacing idle paint with neutral `#b0b0b0` changes the Q5 caret crop by **7 → 7 / 450 pixels**. The registered 13 × 12 G-Cloud crops, reference x23/y6 and scaled-local x30/y6, change **21 → 20 / 156** (Chat) and **20 → 19 / 156** (Gaia). A brighter `#c5cbd3` yields 11, 22 and 20 respectively. One scaled pixel does not establish a color correction. No caret paint change was retained; the focused, hovered, expanded and forced-color states remain unchanged.

A fresh paired capture explicitly moved the pointer to (300, 300), verified `:hover` false and caret fill `rgb(171, 179, 191)`, and held button geometry otherwise fixed. It reproduces the retained size/inset improvement in the resting state: trigger **317/1,888 → 152/1,888 (16.7903% → 8.0508%)**, mark **215/506 → 78/506 (42.4901% → 15.4150%)**, caret **37/450 → 7/450 (8.2222% → 1.5556%)**. To reproduce, run `bun scripts/apps/shell-detail-diff.ts reference.png local.png /tmp/launcher-diff gaiaVideoLauncher` with both images at 1920 × 1080 and the local pointer outside the bar. Use `gaiaVideoLauncherMark` or `gaiaVideoLauncherCaret` for the other fixed rectangles. The comparator passed 13 tests and 111 assertions. Only the caret component meets 2%; the complete trigger and mark do not.

The earlier closed-Home launcher comparison above uses paired captures in the same hover state. Its size/inset improvement remains valid, but those caret percentages are not an idle-state baseline. The initial idle-color test failed because it also left the pointer on the trigger; the subsequent debug fixture explicitly confirmed the hover state, idle color and media-query state. No failing test or speculative CSS remains in the tree.

### Source applicability correction

Two local copies of the public Q5 encoding produced the identical native frame at 00:15. The full image shows a map, Layers and Selection, not the Gaia Home artifact list. Prior local Home captures are diagnostics for shared shell components only. `f90814c24` makes the measured launcher spacing and idle placeholder paint apply to the Gaia editor as well as Home. The styles preserve trigger and input dimensions; Graph and Chat still use their original marks and placeholder placement.

The scoped stylesheet fixture passed 1 test and 20 assertions. A compiled editor screenshot attempt timed out decoding the logo after the editor appeared; the mounted editor regression also timed out in its existing geometry check after the copy assertion. A second capture attempt with WebGL disabled timed out waiting for the map editor itself, so it is not a valid stand-in for that screen. No new paired editor percentages are claimed. The recorded Home-fixture percentages are unchanged.

The public read-only header has a static instance mark, not the launcher button pictured in Q5. `20ff3b09b` excludes that header from the two launcher-specific rules. Its mark and horizontal insets remain 20px and 14px/12px rather than inheriting 17px and 10px/20px from the editor. The stylesheet regression failed on all three values before the exclusion and passed afterward (1 test, 21 assertions). This restores existing public-header behavior; no public same-state pixel match is claimed.

### Recent title disclosure after resizing

In the open Recent activity menu, an artifact title that fit at 1604px viewport width became ellipsized at 720px. Blueprint initially measured unrestricted text and did not add a native title after the resize, leaving no pointer disclosure of the clipped name. `707dcfe6c` passes the full title to the text element of both Recent and Favorites rows. Row density, dates and links are unchanged. The mounted Recent regression failed before with a missing title and passed after (1 test, 3 assertions). `da2d85f3e` extends that regression to verify full-title disclosure on both a Recent item and a Favorite after resizing (1 test, 6 assertions). This is a local overflow fix; an equivalent open-state public comparison remains N/A.

### Editor shell diagnostic without map rendering

A compiled editor fixture finally captured the bar after suppressing only MapLibre initialization with a temporary build plugin. React rendered the actual Gaia editor and shell, not Home; its map scene was not rendered. Source Sans Pro was loaded, the pointer was outside the bar, and the instance mark matched the source configuration. This is a shell-only diagnostic, not a production editor replay. The fixed native Q5 recipes give:

| Region | Before the two detail corrections | After |
| --- | ---: | ---: |
| Whole Search | 797/3,080 (25.8766%) | 770/3,080 (25.0000%) |
| Same-y Search text | 289/1,000 (28.9%) | 214/1,000 (21.4%) |
| Launcher | 280/1,888 (14.8305%) | 115/1,888 (6.0911%) |
| Launcher mark | 215/506 (42.4901%) | 78/506 (15.4150%) |
| Launcher caret | 37/450 (8.2222%) | 7/450 (1.5556%) |

The Search numbers reproduce the Home proxy; the complete launcher differs because the map editor supplies different adjoining chrome. No additional runtime change followed this capture. Only the caret crop meets 2%; the other pictured regions remain unmatched. The temporary plugin and screenshots were removed, and no map behavior was inferred from the suppressed scene.

### What the whole Search diff counts

The compiled editor shell reproduced the shipped **770/3,080** mismatches in the Q5 fixed crop. Counting one pixelmatch mask (threshold 0.1, default antialias exclusion) avoids changing the treatment of pixels at region boundaries. Of the 770 mismatches, 358 lie inside the shared 120 × 20 footprint excluding its one-pixel perimeter, 129 on that perimeter, and 159 on the two rows immediately below it. The remaining 124 lie to the right: 19 in the six-column gap and 105 in the fourteen columns overlapping the local Account trigger. These are mutually exclusive counts, not five independently scored crops. The `gaiaVideoField` comparator prints them as `partition` alongside the whole-field score. Its synthetic boundary regression verifies that all five counts sum to the full diff. A second regression invokes the CLI with two 1920 × 1080 PNGs and verifies that five changed pixels at the local crop offset are reported once each, in the correct buckets. The comparator suite passed 15 tests and 118 assertions.

The 25% whole-crop score therefore cannot be attributed to placeholder typography alone. Removing Account would not resolve the interior mismatch and would remove a working control. An independent review of the source, rectangles and prior font, inset, glyph and border trials identified no further supported component-only change. A later replay with an initialized map canvas reproduced the same bar scores (see below). External map tiles and workspace data were not part of the comparison.

A temporal guard re-extracted the 160 × 32 rightmost source bar at 00:14.0, 14.5, 15.0, 15.5 and 16.0 from the same public encoding. Versus 15.0, the fixed 140 × 22 Search crop changes by 41, 28, 0 and 0 pixels respectively at threshold 0.1. All 41/28 differences occur in the shared 120 × 20 footprint; the 50 × 20 word area accounts for 20/15. The retained 15.0 frame and the two later frames are pixelmatch-identical in this region. The remaining local mismatch is not explained by an unstable transition at the selected timestamp. No CSS changed.

### Launcher mark size and position check

An isolated Chromium rendering of the configured mark reproduced the editor fixture's 78/506 differing pixels in the fixed native mark crop. Sizes 16, 17, 18 and 19px were compared at the shipped origin and with one-pixel offsets in both axes. The retained 17px mark at the shipped origin had the lowest count. The best 16px trial (one pixel right) scored 84/506; moving the 17px mark one pixel down scored 95/506. These trials do not justify another size or position change. The mark remains above 2%.

### Editor replay with MapLibre initialized

After host contention decreased, the unchanged full-map test passed in isolation. A separate paired capture mounted Graph, loaded the production fonts, then navigated to the Gaia editor in the same document. The compiled editor used the production MapLibre worker and initialized a 1592px-wide map canvas. External tile requests were blocked; this measures the shell, not map contents. In both captures the pointer was outside the launcher. Restoring the previous mark and Search styling in the browser yielded exactly the before and after counts in the editor diagnostic table above, including **280 → 115** launcher pixels and **797 → 770** Search pixels. Suppressing map initialization was not responsible for those residuals.

### Final six-file detail run

The six owned detail, Search and comparator files ran together through the limiter: **30 passed, 2 failed, 227 assertions**. The actual Gaia editor case timed out after its copy assertion, in the existing field-geometry evaluation; its browser closure cascaded to the subsequent Chat case before that case ran. All other cases passed, including Home launcher, Home placeholder, resized Recent/Favorites, menu density, forced-color indicators and all comparator cases. The Chat case passed in isolation (1 test, 6 assertions). An isolated Gaia rerun served the production MapLibre worker from the fixture instead of falling through to an HTML response. It still timed out at the existing 60-second limit after verifying the placeholder, this time during the font-load evaluation. The trial fixture change was discarded. These earlier runs were incomplete. Under lower load the unchanged isolated Gaia case passed (1 test, 2 assertions), followed by the complete mounted suite (13 tests, 83 assertions). A fresh run of all six owned files then passed **34 tests and 242 assertions**, including the new partition checks. No assertions or timeouts were changed.

## Round 25: registered closed-bar recheck

Reopened the native G-Cloud 15 p. 16 Chat and p. 17 Gaia streams (objects 107 and 110) from the public service definition above. They still show closed bars, not the launcher, Quick actions, Recent or Search result states. The public Gotham documentation root redirects to the security overview. Renewed public web searches for launcher, Recent activity, Quick actions and an AIPCon walkthrough did not identify a comparable open web-shell image. An independent public-source audit also inspected the official [Dossier Activity still](https://images.ctfassets.net/xrfr7uokpv1b/7aDTUINHNhv8BBWkmlr3eb/267d1b17beaee466948fbd2280088c02/dossier-lap-large.png), a [Gaia map-creation access-preset screenshot](https://www.palantir.com/docs/resources/foundry/administration/access_presets_apply.png) and a [Compass Share screenshot](https://www.palantir.com/docs/resources/foundry/compass/share-actions.png). These show a document-level activity panel, map creation and Foundry access settings respectively, not the open Gotham shell controls. The official Gotham hero video transfer was incomplete, so it was not used as evidence. `yt-dlp` was unavailable, so no new video search or footage download was possible; the four prior video observations remain the evidence above.

A fresh compiled-shell fixture at 1604 × 821 switched from Graph to Chat and Gaia without a document reload, loaded all three Source Sans Pro weights and captured the 1604 × 32 bar. The bar was Lanczos-scaled to 1203 × 24 and compared to the native RGB streams at pixelmatch threshold 0.1. These are fixed current-branch measurements, not paired before/after changes; the previous capture used a different fixture run. Both reference and local crop were inspected.

| Surface | Prior recorded comparison | Fresh comparison | Status |
| --- | ---: | ---: | --- |
| Chat full bar | 12.2368% | 12.7805% | Unmatched; data and control inventory differ |
| Gaia full bar | 24.3489% | 25.0242% | Unmatched; data and control inventory differ |
| Chat Search, Account-registered | 18.1308% | 18.2243% | Unmatched |
| Gaia Search, Account-registered | 15.8242% | 16.0989% | Unmatched |
| Chat Search top / bottom / right edge | 0% / 1.1429% / 4.9020% | 0% / 1.1429% / 6.8627% | Complete field remains unmatched |
| Gaia Search top / bottom / right edge | 0% / 4.0000% / 7.8431% | 0% / 4.0000% / 7.8431% | Complete field remains unmatched |
| Open launcher, Quick actions, Recent, Search results and Foundry handoff | N/A | N/A | No equivalent public frame |

The Search glyph and placeholder retain visible raster and placement differences; the right-registered edge excludes the trailing local Account trigger. Neither this comparison nor the previous radius, icon and text trials supports a further shared component change. A full screenshot attempt timed out on Gaia; a subsequent bar-only capture completed for both apps. The comparator passed 10 tests and 90 assertions; the isolated menu detail test passed 1 test and 10 assertions. An earlier combined run was stopped at the outer 120-second limit after the bar-detail test passed and before the menu test finished. No assertion was weakened. A later four-file run of the bar detail, file row, Search and fixed-crop comparator suites passed 13 tests and 104 assertions. Strict pictured-surface parity is not established, and unpictured surfaces remain N/A.

### Search placeholder copy from the Gaia demo

The public [Gaia demo](https://www.youtube.com/watch?v=Q5uVckUvGcQ&t=15s) at 00:15 shows a one-row web shell at 1920 × 1080. The idle global field reads `Search`, not `Search...`. The shared field now uses `Search`, preserving its accessible label and shortcut. A paired compiled Gaia capture at the same viewport, with production fonts loaded and no layout or Account change, compared pixelmatch at threshold 0.1 with antialias exclusion. These images were captured with only the placeholder attribute changed in the browser; no mask or rescaling was applied.

| Crop | Reference `(x,y,w,h)` | Local `(x,y,w,h)` | Before | After |
| --- | --- | --- | ---: | ---: |
| Whole reference field | `(1774,5,140,22)` | `(1756,5,140,22)` | 29.0584% | 28.8636% |
| Common field footprint | `(1774,5,120,20)` | `(1756,5,120,20)` | 22.8333% | 22.5833% |
| Placeholder, registered by visible text origin | `(1799,10,50,14)` | `(1790,7,50,14)` | 23.5714% | 22.8571% |

The three fixed recipes are reproducible with `bun scripts/apps/shell-detail-diff.ts /tmp/q5.png /tmp/gaia-1920.png /tmp/shell-q5 gaiaVideoField` (or `gaiaVideoCommon` or `gaiaVideoText`). Both inputs must be full 1920 × 1080 PNGs; the crop coordinates are not automatically fitted. Comparator regression passes 12 tests and 102 assertions, including the CLI's rejection of mismatched input dimensions. The whole reference field is wider than the local Gaia field, so that local crop includes 14 columns of Account; the common footprint excludes Account but omits the reference's rightmost 20 columns. An independent geometry review found no evidence that viewport width causes the difference: the 1604px viewport used for the G-Cloud comparison is an inferred scale, not a known source viewport, and that comparison favored 120 × 20 over 140 × 24. No responsive width or height change was inferred. The source is compressed video, and all full crops remain above 2%. This is a small copy correction, not parity. The mounted Chat test failed on `Search...` before the change and passed afterward (1 test, 2 assertions). A combined Search retry passed Chat and the Gaia placeholder assertion but timed out on Gaia's later geometry evaluation; two isolated Gaia retries reached the same assertion and timed out during that evaluation. The Search state and composition suites passed 2 tests and 26 assertions. A later post-change full mounted run passed eight cases and 59 assertions; Gaia timed out after its copy assertion and its browser closure cascaded to Chat. An independent investigation found that the bare Gaia route mounts the full MapLibre editor with software WebGL; aborting remote tiles alone did not prevent a GPU stall. A separate actual Gaia Home shell test with `?home=1` passed the copy assertion without a map canvas. The existing unmodified editor geometry case was retained and subsequently passed in isolation (1 test, 2 assertions) with the real map still mounted. A later full run passed 10 of 11 cases and 62 assertions; only the editor geometry evaluation timed out at 30 seconds after the copy assertion, while Chat and Gaia Home passed. The preceding timeout results remain recorded. The earlier pre-change full mounted suite passed 10 tests and 60 assertions. Biome reported no errors on the touched code and test.

### Gaia Search color trial

The Q5 frame's `Search` ink is brighter and less blue than the local placeholder. A browser-only Gaia-scoped `#a4a7ab` trial retained copy, geometry and all other colors. In the same 1920 × 1080 compiled-shell fixture and fixed Q5 recipes, the text crop improved from 160/700 (22.8571%) to 152/700 (21.7143%), but the common field worsened from 553/2,400 (23.0417%) to 565/2,400 (23.5417%), and the whole field from 908/3,080 (29.4805%) to 920/3,080 (29.8701%). The separate fixture's baseline differs from the copy trial above, so only the paired numbers here are comparable. Reference, local and diff crops were inspected. The color change was rejected because the complete field worsened; no runtime style changed. The first attempt waited for a test slot and timed out before capture; the subsequent slot run completed.

### Chat Search exterior lower edge

G-Cloud15 Chat p16 xref 107 and Gaia p17 xref 110 show a second bright native row along the flat Search bottom. At 1604 × 821 DPR 1 the compiled shell with Source Sans Pro loaded was captured in Chromium, and its 32px bar Lanczos-scaled to 1203 × 24. With the Account-registered presets and pixelmatch 0.1, a paired browser-only `0 1px 0 #303438` exterior shadow changed Chat Search **382/2,140 (17.8505%) → 306/2,140 (14.2991%)**, bottom **2/175 → 0/175**, right **5/102 → 2/102**, and top **0/140 → 0/140**. The Chat-only idle shadow is retained; focus keeps the existing blue ring and forced-colors outline. The static regression failed before the CSS and passed afterwards; Search, Recent indicator and comparator tests pass 16 tests and 121 assertions. The independent mounted-shell file passes all 11 tests and 63 assertions, including real Gaia and Chat search fields. An additional actual Chat shell regression verifies the idle shadow, ordinary focus ring, forced-color focus outline and blur (1 test, 6 assertions). Biome reports existing CSS warnings, no errors.

The same candidate improved the scaled Gaia field **282/1,820 → 236/1,820** and bottom **7/175 → 2/175**, but a separate full-size Q5 00:15 native paired capture improved its whole field **889/3,080 → 811/3,080** while worsening its common footprint **542/2,400 → 544/2,400**, with text unchanged at 160/700. No Gaia change was retained under the common-footprint guard. The Q5 crop includes the local Account area and is not interchangeable with the G-Cloud capture. All whole fields remain above 2%; source rasterization is unknown, and this correction does not establish parity.

### Chat magnifier color recheck

With the retained exterior lip, a fresh compiled Chat bar was captured at 1604 × 821 DPR 1 and Lanczos-scaled to 1203 × 24 against G-Cloud15 xref 107. Only the glyph color changed in the browser; the fixed Account-registered whole field and a 15 × 15 glyph rectangle, reference `(1111,3)` and local `(1069,3)`, use pixelmatch 0.1 with default antialias exclusion. Stock `#8f99a8` scored 46/225 glyph and 306/2,140 whole; neutral `#8f8f8f` scored 44 and 305; `#808080` scored 56 and 305; `#a0a0a0` scored 45 and 307. A two-pixel glyph and one-pixel whole improvement is not enough to distinguish color from source JPEG or scaling; no runtime change was made. The component remains unmatched.

### Gaia Search font-size trial

A separate compiled Gaia Home fixture loaded Source Sans Pro 400 at 1920 × 1080 and varied only the `Search` placeholder size. Q5 00:15 was compared with the same fixed `gaiaVideoText` and `gaiaVideoCommon` crops, threshold 0.1 and default antialias exclusion. The registered text/common mismatch counts were 182/700 and 520/2,400 at 11px, 174 and 529 at 12px, 160 and 542 at the retained 13px, and 213 and 571 at 14px. Smaller text lowered the common-field count while worsening the same-copy text crop; no size improved both, and all remain above 2%. No style change was made. This Home fixture and the earlier editor color trial are different captures, so their whole-field counts are not a paired comparison.

### Q5 File and Share applicability

Both labels are visible in the Q5 map editor at 00:15. Enlarging the native top row 3× with nearest-neighbor sampling and checking the words with OCR gives `File`, `Edit`, `View`, `Insert`, `Map`, `Tools`, `Help` in order. The `File` ink spans x352–369/y11–20; `Share` spans x1711–1741/y11–20, followed by `13`. These are resting controls; neither menu is open. This corrects the earlier negative identification from the top row.

An isolated Chromium typography trial used the production Source Sans Pro fonts, current ink colors, Q5 rectangles `(349,8,25,17)` and `(1708,8,36,17)`, and pixelmatch 0.1. Allowing each trial the best local registration within ±2px horizontally and ±3px vertically, the current 13px/400 File gave 86/425 (20.24%) versus 84/425 at 12px/400, 88/425 at 14px/400 and 122/425 at 13px/600. Share gave 158/612 (25.82%) at 13px/400 and 155/612 at 13px/600. These are shape diagnostics, not fixed-coordinate before/after scores of a mounted menu. Two or three pixels in compressed text do not justify altering shared typography. The fixed G-Cloud15 File and Share comparisons remain above 2%; runtime behavior and paint are unchanged.

### Gaia Search magnifier translation cross-check

In the compiled Gaia Home fixture with both paint fixes applied, browser-only SVG translations preserved its layout box and input position. Q5 native fixed whole/common/18 × 18 glyph counts were stock **797/531/91**, left 1px **795/529/89**, right 1px **824/558/118**, up 1px **826/560/116**, down 1px **773/507/67**, and left 2px **811/545/107** (3,080/2,400/324 total). Against G-Cloud15 xref 110 with 1604px Lanczos-scaled fixture, corresponding Account-registered whole/15 × 15 glyph counts were **266/45**, **237/54**, **278/74**, **275/71**, **264/55**, and **234/77** (1,820/225 total). Threshold was 0.1 with default antialias exclusion. Whole counts alone favor translation, but both left and down worsen the G-Cloud glyph; differing scale and rasterization make the direction unsupported. No runtime change was made; full fields remain above 2%.

### Gaia Search magnifier scale cross-check

After both Gaia paint corrections, a browser-only transform scaled the 14px SVG within its existing layout box, leaving the field, input position and color unchanged. At native Q5 00:15, fixed whole/common/18 × 18 registered glyph mismatch counts for scale 0.8, 0.9, 1, 1.1 and 1.2 were 823/557/117, 797/531/91, 797/531/91, 813/547/102 and 811/545/105. Against G-Cloud15 xref 110 with a 1604px fixture Lanczos-scaled to 1203px, whole/15 × 15 glyph counts were 267/80, 267/73, 266/45, 264/31 and 269/75 respectively. Totals are 3,080/2,400/324 for Q5 and 1,820/225 for G-Cloud, threshold 0.1 with default antialias exclusion. The 1.1 G-Cloud glyph improvement worsens both Q5 whole and glyph, and source capture scale is unknown; no change was made. Whole fields remain above 2%.

### Gaia Search exterior lower edge

After the transparent divider correction, a paired compiled Gaia Home fixture at native 1920 × 1080 compared Q5 00:15 using the fixed whole/common/text crops at pixelmatch threshold 0.1 and default antialias exclusion. A 1px `#202428` exterior lower shadow changed whole **877/3,080 (28.4740%) → 797/3,080 (25.8766%)**, while common stayed **531/2,400 (22.1250%)** and text **160/700 (22.8571%)**. All 80 counted changes in the whole diff lie on the lower row y25, not the local Account area. A separate compiled 1604 × 821 fixture Lanczos-scaled against G-Cloud15 xref 110 changed Account-registered whole **270/1,820 → 266/1,820**, bottom **7/175 → 6/175**, and right **8/102 → 6/102**. The darker lip is retained only in idle Gaia; focused Search still uses the original blue ring and forced-colors outline. An alternative brighter `#303438` improved G-Cloud whole to 223/1,820 but worsened Q5 common 531 → 532, so was not retained.

The new scoped style assertion failed before the CSS and passed after. Search, IME and comparator tests pass 14 tests/121 assertions; mounted Gaia Home idle lip, divider, focus and forced colors pass 1 test/6 assertions. Biome reports no errors and 39 existing CSS warnings. Whole-field scores remain far above 2%, and the Q5 whole rectangle includes the local Account area; this is a partial correction, not parity.

### Gaia Search outline cross-check

After the transparent divider change, Gaia's uniform 1px outline was varied only in the browser, holding geometry and other paint fixed. At native Q5 00:15, stock `#3d4043` yielded whole/common 877/531 pixels; `#303438` 860/514, `#404040` 877/531, `#505050` 995/649 and `#606060` 997/651 (3,080/2,400 pixels). The paired 1604 × 821 Gaia bar scaled against G-Cloud15 xref 110 gave Account-registered whole/bottom/right counts 270/7/8, 343/42/10, 271/7/8, 271/7/6 and 352/7/10 respectively (1,820/175/102 pixels). Top counts were zero except the last trial's 6/140. Threshold was 0.1 with default antialias exclusion. The darker Q5 improvement worsens the complete G-Cloud field and bottom edge, so no outline change was made; full fields remain above 2%.

### Gaia Search font-family cross-check

After the Gaia divider correction, paired browser-only font-family overrides retained 13px size, 400 weight, stock color and geometry. With Q5 at native 1920 × 1080, the whole/common/registered-text crops scored 877/531/160 pixels for the production Source Sans Pro, 896/550/203 for Arial or the host sans-serif fallback, and 903/557/223 for system-ui (3,080/2,400/700 total). The 1604 × 821 Gaia bar Lanczos-scaled against G-Cloud15 xref 110 gave Account-registered whole counts 270/1,820, 290/1,820 and 294/1,820 respectively. Pixelmatch threshold was 0.1 with default antialias exclusion. Both alternatives worsen every crop, so the production font remains. All whole fields remain above 2%; this is not a parity claim.

### Gaia Search divider paint

The Q5 00:15 Search close crop does not show a clear separator after the magnifier. In paired compiled Gaia Home captures at 1920 × 1080 DPR 1, making only the input group's 1px left border transparent kept text and icon geometry unchanged. The native Q5 fixed whole/common/text crops changed **889/3,080 → 877/3,080**, **542/2,400 → 531/2,400**, and **160/700 → 160/700**. The corresponding 1604 × 821 fixture, Lanczos-scaled against G-Cloud15 xref 110, changed the Account-registered whole field **282/1,820 → 270/1,820**. Threshold was 0.1 with default antialias exclusion; the native field-only pixel comparison shows the paint changes in a single 19px column. This supersedes the earlier pre-copy fixed-right-edge divider trial, which used a different crop and state. Gaia alone now keeps the separator's 1px layout width but paints it transparent. The same trial in Chat changed its Account-registered whole field only 306/2,140 → 305/2,140, so Chat keeps its prior divider.

The static scoped-color regression failed before and passes after; Search, comparator and forced-color dot tests pass 16 tests/124 assertions. The actual mounted Gaia Search geometry test passes 1 test/2 assertions. An additional mounted Gaia Home test verifies the transparent 1px divider, normal focus ring, forced-colors outline and blur (1 test/5 assertions). The Search/IME/comparator suite also passes 14 tests/120 assertions. A later all-app bar reachability run hit its existing 480-second timeout after 544 assertions under host load around 370; no assertion failed, but the run is incomplete and not a pass. Biome reports no errors and 39 existing CSS warnings. Q5 whole remains 28.4740%, common 22.1250%; G-Cloud Gaia whole remains 14.8352%. These are partial corrections, not parity.

### Gaia Search text inset cross-check

The Q5 field-left registered local `Search` text starts about 9px farther right than the visible reference. To test whether input padding alone can improve it, a compiled Gaia Home fixture held field and glyph geometry, color and font fixed while varying input `padding-left` in the browser. At 1920 × 1080 DPR 1, fixed Q5 whole/common mismatches for padding 0, 2, 4, 6 and 8px were respectively 876/529, 879/532, 870/523, 889/542 and 877/530 pixels (3,080/2,400 total). A separate 1604 × 821 fixture Lanczos-scaled against G-Cloud15 xref 110 yielded Account-registered whole counts 293, 282, 293, 282 and 293 of 1,820 respectively. The 4px Q5 best worsens G-Cloud versus the retained 6px, and raster-scale and field-width differences remain unresolved; no CSS change was made. These whole crops remain above 2%.

### Gaia Search flat-fill sample

Reopened Q5 00:15 and G-Cloud15 xref 110. A blank Q5 Search sample `(1850,8,35,13)` most often decodes to RGB `14,18,20`; the G-Cloud15 sample `(1160,5,30,10)` most often decodes to `17,20,23`, matching the local `#111417` fill. Q5 is compressed video, so the small color discrepancy does not establish a CSS difference. In an isolated one-pixel pixelmatch comparison at threshold 0.1, `17,20,23` versus either `14,18,20` or another common Q5 value `11,17,19` produces no counted difference. The sample is not a whole-field comparison or a match claim; no fill change was made.

### Gaia Search magnifier color cross-check

A Q5 00:15 native 1920 × 1080 paired Gaia Home capture held glyph size, placement and all other styles fixed while sweeping neutral icon colors. The full/common/text crops at stock `#8f99a8` differed by 889/3,080, 542/2,400 and 160/700; `#a0a0a0` gave 884, 537 and 160. A fixed magnifier crop, reference `(1780,6,18,18)` and local `(1762,6,18,18)`, improved from 91/324 to 86/324. The same browser-only color in the 1604 × 821 compiled Gaia fixture, Lanczos-scaled against G-Cloud15 xref 110, worsened the Account-registered whole Search from 282/1,820 to 283/1,820 while a fixed 15 × 15 glyph crop improved 45/225 to 44/225. The sources do not jointly support a color correction, so no CSS changed. Different source scaling and video compression remain confounders; all whole-field crops remain above 2%.

### Gaia Search font-weight trial

Reopened Q5 00:15 and rendered the compiled Gaia Home shell at native 1920 × 1080 DPR 1 with Source Sans Pro 400, 600 and 700 loaded. Changing only the idle `Search` placeholder weight in the browser, with stock color and geometry, gave whole/common/text mismatch counts of 889/3,080, 542/2,400 and 160/700 at 400; 912, 565 and 217 at 600; and 932, 585 and 225 at 700. Pixelmatch threshold was 0.1 with default antialias exclusion and the fixed native recipes. Both heavier weights worsen every crop, so no runtime change was made; the pictured field is still unmatched.

Renewed public image queries for Gotham Chat Search, its toolbar and workspace returned no images. A web query for the open launcher and Quick actions produced unrelated results; another Chat interface query failed, which is not evidence of absence. No additional equivalent open-state reference was identified.

### Older Europa Search reference

An independent public search also found the official [Europa clip](https://videos.ctfassets.net/xrfr7uokpv1b/3HIn60zGmzKL0pxZtR401w/0fbc2e7074aa7a13c97a97cab48c2b48/ship_detection_PM.mp4), 00:00, native 2616 × 1636. Its topmost workspace row shows `Search...` and `Ctrl Space` in a search control at `(80,45,346,49)`. The separate row below contains the Gaia app menu, making this the older Titanium workspace wrapper rather than the current single-row web shell in the Q5 comparison. It does not justify adding the shortcut hint or reverting the web-shell copy. It is not an equivalent same-state pixel baseline; before and after are N/A.

### Share ink cross-check

The Q5 `Share 13` word crop peaks at green 255, comparable to `File`; the G-Cloud 15 Share crop peaks at green 152. These are decoded pixels, not exact CSS colors. The differing labels and save context prevent treating them as the same state. In an isolated Q5 word trial using 13px Source Sans Pro 400 and the same best-registration window as above, the shipped `#8f99a8` gave 158/612 differences (25.82%), `#abb3bf` gave 198/612, `#d3d8de` gave 189/612, and `#f6f7f9` gave 169/612. Brightening the label did not improve the entire word crop, so no paint change was retained.

### Additional closed Share reference

The public engineering article [Redefining Real-Time Map Collaboration](https://blog.palantir.com/frontend-engineering-at-palantir-redefining-real-time-map-collaboration-8845ebb928d1) links a [1917 × 744 viewport-sync composite](https://miro.medium.com/v2/1*q-uAIg2qO_AeRK6zMKM2ng.png). Its left Gaia view shows a closed Share label at x192–211, y14–21 and a green check at x178–188, y14–21; the dark bar background is `#121418`. The image has white margins and a gutter between views, so its capture scale and whether the bar was redrawn cannot be established from the image. The associated article returned an access challenge. This corroborates a compact muted label and check but is not an equivalent open Share state or a reliable native-scale pixel baseline. The animation linked from the same article shows follower-mode map chrome at 854 × 480, not a sharper idle global Search. A compiled 1604 × 821 Gaia shell with the three production fonts was compared to the composite as a scale diagnostic: assuming its approximately 18px bar corresponds to the local 32px bar, the local bar was Lanczos-scaled to 902 × 18, and the 28 × 12 Share label rectangles at reference `(190,12)` and local `(778,2)` differed by 62/336 pixels (18.4524%) at threshold 0.1. Assuming 17px or 19px bar height instead gives 16.3690% or 21.4286%. The source scale and state remain unproven, and this is not a before/after styling result. No runtime change was justified. The previous registered G-Cloud 15 Gaia Share crop remains 18.08%, unmatched.

### Mounted detail verification

The mounted detail suite was split into ten independent cases while retaining all 23 original assertion sites, real app code, all three corpus font weights and each interaction wait. Each case gets its own browser context and preferences; build, server and Chromium are shared. The first split run passed eight cases but Gaia Search timed out and its browser closure cascaded to Chat. The final run, using document-commit navigation and the existing visible Search readiness, passed **10 tests and 60 assertions**, including both Search fields. A later repeat passed nine cases and 59 assertions but Gaia Search timed out waiting for its visible form at 30 seconds; Chat passed. A filtered Gaia retry reached the visible form but timed out at 60 seconds before its assertion, followed by a browser-context cleanup error. The Search cases then used a same-document transition from Graph and wait for the exact Gaia or Chat bar; all original viewport, font and field assertions remain. Filtered Gaia passed, and the complete suite passed again with **10 tests and 60 assertions**. The earlier timeouts remain recorded below. This is local verification, not a new product pixel score.

### Search glyph and bottom-edge trials

A new geometry-only magnifier trial kept the 14px box, color and field dimensions while replacing the Blueprint path with an ellipse and shorter, steeper handle. In an isolated, independently registered 15 × 15 glyph crop it improved both atlas images from 45 to 38 differing pixels, but the two source glyph rasters are identical. A paired compiled Chat capture confirmed the same isolated change, while the fixed Account-registered whole Search crop worsened from 388/2,140 (18.1308%) to 393/2,140 (18.3645%). The full bar moved from 12.6905% to 12.7009%. The isolated result does not justify a shared icon change that worsens the complete pictured field, so it was not retained.

A separate 1px inset bottom highlight, tested with the same Chat fixture and `#505157`, worsened the registered bottom strip from 2/175 (1.1429%) to 37/175 (21.1429%) and whole Search from 18.1308% to 22.8037%. It was rejected as well. Both native images show a two-row lower-edge highlight, but JPEG and resampling remain confounding factors. Two attempts to obtain the equivalent compiled Gaia bar timed out on the saturated host; these Chat diagnostics are not claimed as Gaia results. The first capture fixture also omitted UTF-8 response charset and failed to parse the compiled JavaScript; the successful paired Chat run corrected it. No runtime changes were made.

### Recent activity indicator in forced colors

Chromium flattened the Recent activity unseen dot's background to the bar color in both forced-color palettes, making the indicator invisible. `ea7384b39` paints the existing dot with system `Highlight` only in forced colors, retaining the normal blue and size. A production-class fixture compares the button with and without the dot: before the change the forced-color images differed by zero pixels; after, the dot is visible in both light and dark palettes and remains visible in normal color. The new test and the adjacent menu detail test passed together (2 tests, 13 assertions). A subsequent expanded test also checks idle, hover and keyboard focus in normal colors and both forced-color palettes (1 test, 9 assertions). Splitting the three palettes into independent tests retained all nine assertions and passed with the adjacent menu suite (4 tests, 19 assertions). An initial fixture used the wrong button class and placed the dot outside the captured button; the corrected fixture was re-run red before and green after. A later mounted-detail rerun did not start within its outer 240-second limit under host load; another reached 58 assertions before its 60-second test timeout, and the latest standalone run reached 50 assertions before timing out. A later six-file combined run passed 14 tests but the expanded dot test hit its 60-second timeout after reaching its first assertion; another two-file run timed out after seven of its nine assertions. The later palette-isolated suite passed all checks; a further run with the fixed-crop comparator passed 14 tests and 109 assertions. None of these incomplete runs is reported as fully passing. Biome reported existing warnings elsewhere in `gotham.css`, with no lint errors. An authenticated server on port 8945 using an isolated database also rendered the real Graph shell: toggling the dot class changed 16 pixels in each forced-color palette. The server and database were removed afterward. No public same-state forced-color image exists, so product before/after remains N/A.

## Round 27 detail pass

Sources reused: the public G-Cloud 15 service definition (SHA-256 `829765f9c7fd1bff1b4cac3e1aa89bfe93090e12b2fc7e2ff5dfe95c908f8557`, image objects 107 Chat p16 and 110 Gaia p17, both 1203 × 616 closed bars), the Maven demonstration at 00:15 and the earlier G-Cloud 14 stills. Renewed public image and web searches for a Gotham launcher, Quick actions and Recent activity again returned only unrelated launchers, so every open-state surface keeps N/A before and after. The existing Q5 reference was downloaded again at 1080p for the edge trials below. No footage, frame or screenshot is committed.

### Fresh registered closed-bar measurement

The production server on port 8945 (own database, Gotham product, signed in) was captured at 1604 × 821 with the three Source Sans Pro weights loaded. The 1604 × 32 bar was Lanczos-scaled to 1203 × 24 and compared with the native streams through `scripts/apps/shell-detail-diff.ts`, pixelmatch threshold 0.1, default antialias exclusion. No runtime paint changed for these rows, so before and after are identical.

| Crop | Pixels | Percent |
| --- | ---: | ---: |
| Chat full bar | 3,493/28,872 | 12.0982% |
| Gaia full bar | 7,009/28,872 | 24.2761% |
| Chat Search with Account registration (107 × 20) | 234/2,140 | 10.9346% |
| Gaia Search with Account registration (91 × 20) | 266/1,820 | 14.6154% |
| Chat Search top edge | 0/140 | 0.0000% |
| Gaia Search top edge | 0/140 | 0.0000% |
| Chat Search bottom edge | 0/175 | 0.0000% |
| Gaia Search bottom edge | 6/175 | 3.4286% |
| Chat Search right edge | 2/102 | 1.9608% |
| Gaia Search right edge | 6/102 | 5.8824% |

The like-for-like Gaia lower and right edges stay above 2%. A per-pixel read of those crops shows the reference's right edge is a 3 to 4 px wide soft stroke of `#3d4043` to `#4a4d51` gradient, while the local edge is a 1 px stroke that Lanczos spreads over two columns, and the reference bottom shows a two-row highlight (`#404047`, `#3a3a3f`) against the local `#36393d`/`#171a1e`. A browser-only sweep of the right border from `#3d4043` through `#55585b` left the whole field at 266, the bottom at 6 and the right edge at 6 pixels for every value, so changing the border colour alone did not resolve the mismatch. The images do not establish how much comes from CSS versus resampling or compression.

A second trial brightened the exterior lower shadow to `#404047`. In the atlas, whole/bottom/right Search counts improved from 266/6/6 to 183/0/3. But against the native [Q5 frame at 00:15](https://www.youtube.com/watch?v=Q5uVckUvGcQ&t=15s), the same production Gaia Home proxy at 1920 × 1080 worsened from 770/3,080 (25.00%) to 848/3,080 (27.53%) over the field and from 504/2,400 to 506/2,400 over the common footprint. Adding a 1px inset right stroke instead gave 263/6/3 in the atlas but 785/3,080 and 519/2,400 at native scale. Neither trial was retained. The Q5 Home-proxy launcher scored 205/1,888 and its caret 27/450 in this production replay; these are not the earlier editor-shell measurements.

### Fixes from the audit

Both are component-level text bounding defects in popovers that have no public open-state frame, found by an independent read-only audit and reproduced in Chromium before the change.

| Surface | Defect | Fix | Evidence |
| --- | --- | --- | --- |
| Share principal rows | After the viewport shrinks, a long name is ellipsized without a native title (Blueprint measures overflow only when its text changes), so the full name cannot be read | `htmlTitle` on each grant row, `5bc361e8e3` | mounted regression failed on the missing title, passes 1 test, 3 assertions |
| Account popover | A long display name and username (each with 80 repeated letters) put the menu's right edge at x1683 in a 320 px viewport | `.gx-account-menu` capped at the viewport width, name ellipsis, secondary label capped at 42% with ellipsis, titles on both, `b671ad6210` | mounted regression failed at x1683 > 320, passes 1 test, 5 assertions |

Public before and after are N/A for both: no public frame shows the Share or Account popover open. The text bounds follow the same convention as the Recent, Open dialog and Share rows. Final seven-file detail run through the limiter: 37 tests, 254 assertions. Biome 2.3.6 reports no errors, with the existing CSS warnings only.

### Surface disposition

Following operator post #80162, surfaces with no public frame (launcher open list, Quick actions, Recent, Share, generic menus, file dialogs, search states, notification popover, Account, tooltips, disabled-app screen, Foundry handoff) are closed evidence-limited against the Blueprint conventions of their neighbours. Surfaces with a public frame (Chat and Gaia closed bars, launcher closed trigger, Search field, File and Share labels) were cropped to like-for-like regions as tabulated above and in earlier sections. Those crops that stay above 2% (Gaia Search lower and right edges, whole fields, labels) are recorded as unmatched, not closed.

### Gaia Search glyph-to-text gap (round 27)

Registering the Q5 00:15 field-left crop showed the local `Search` text starting about 9 px to the right of the reference text while the magnifier and field edges already agreed. Only the Gaia flex gap between the glyph and the input group was varied in a compiled production-font fixture, with every other style unchanged (threshold 0.1, default antialias exclusion). Native 1920 × 1080 whole field, common footprint and same-y text crop, and the 1604 → 1203 scaled G-Cloud15 xref 110 Account-registered field:

| Gap | Q5 whole /3,080 | Q5 common /2,400 | Q5 text `(1790,5)` /1,000 | Q5 text `(1781,5)` /1,000 | G-Cloud15 field /1,820 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8px (previous) | 770 | 504 | 214 | 282 | 266 |
| 0px (retained) | 691 | 425 | 260 | 203 | 266 |
| 2px | 758 | 492 | 246 | 270 | 274 |
| 4px | 745 | 479 | 268 | 257 | 266 |
| 6px | 745 | 479 | 264 | 257 | 274 |
| 10px | 763 | 497 | 264 | 275 | 274 |

The whole field and common footprint improve from 25.00% to 22.44% and from 21.00% to 17.71% at gap 0, the field-relative text rectangle `(1781,5)` (offset from the field's left edge by the same 25 px as reference `(1799,5)` from x1774) improves from 282/1,000 (28.20%) to 203/1,000 (20.30%), and the G-Cloud field is unchanged at 266/1,820. The older `gaiaVideoSameYText` preset keeps its fixed `(1790,5)` local origin, which aligned to the 8 px gap's text start, so moving the text left by 8 px shifts it out of that fixed window (214 to 260); the preset was not altered to preserve historical reproducibility. All fields and text crops remain above 2%. Gaia now declares `gap: 0` on its Search field only; Chat and the other apps keep their 8 px gap. `gotham-shell-search.test.ts` fails on the old gap and the Gaia Home mounted check asserts it, with the search, composition and mounted detail files passing 19 tests and 150 assertions.

The authenticated server was subsequently recaptured on port 8945 at 1920 × 1080 with the same native Q5 frame. A temporary 8px gap override reproduced whole/common/field-relative text **770/504/282**; the shipped 0px gap reproduced **691/425/203**. The new fixed `gaiaVideoFieldText` preset in `scripts/apps/shell-detail-diff.ts` records the field-relative rectangle, preserving the old `gaiaVideoSameYText` preset unchanged. The 691 differing whole pixels partition into 279 interior, 129 perimeter, 159 lower rows, 19 gap and 105 Account. Comparator regressions pass 15 tests and 121 assertions. This is a Gaia Home proxy, not a new editor replay; it still includes Account and differs in app state from the source. The assigned port, database and reference scratch directory were removed.

The same gap sweep on Chat against G-Cloud15 xref 107, using the existing `chatSearchAccount` rectangle, gave 228, 245, 229, 245, 234 and 245 differing pixels out of 2,140 for 0, 2, 4, 6, 8 and 10 px. The reference does not show a legible `Search` placeholder comparable to the local one. A change based on six fewer pixels would not isolate actual text spacing; Chat retains 8 px and the field remains 10.9346% before and after. In the compact 240 × 160 fixture, the open launcher, Quick actions, empty Recent and Account menus stayed within the viewport. The populated public-link Share fixture at 240 × 550 also kept the URL, copy button and expiry controls in bounds (1 test, 9 assertions). These local checks do not substitute for public open states.

## Round 28 detail pass

### Public source recheck

- Re-downloaded and hash-verified the public G-Cloud 15 service definition (`829765f9c7fd1bff1b4cac3e1aa89bfe93090e12b2fc7e2ff5dfe95c908f8557`) and extracted native JPEG objects 107 (Chat p16, 1203 × 616) and 110 (Gaia p17, 1203 × 616). Inspected 2× full-bar and 4× left/right crops directly. Both remain closed bars with the same control inventory recorded in round 27.
- Re-checked `/docs/gotham/` (308 redirect to `/docs/gotham`, serving the Security overview) and inspected native Gaia documentation screenshots on `create-ontology-objects-from-gaia/` (`edit-object.png` 3066 × 1732, `promote-annotation.png` 3940 × 1744, `gaia-map-drawn-object-view.png` 2214 × 1702). Each begins inside the Gaia app body below the shared shell bar and does not depict the shared bar or open shell popovers.
- Renewed public web, image and `uvx yt-dlp` queries for Gotham web-shell launcher, Quick actions, Recent activity, Share, Account, app menus and file dialogs returned only already-reviewed Titanium desktop frames, standalone Launchpad tiles or unrelated launchers. Every open-state and transient shell surface remains `N/A` before and after.

### Account menu avatar slot fix

- Defect: in `AccountMenu` (`web/gotham/main.tsx`), the profile row renders a `20 × 20` `PersonAvatar` inside Blueprint's `.bp6-menu-item-icon`, which `.gx-shell-menu.bp6-menu .bp6-menu-item-icon` constrained to `16 × 18`. The avatar overflowed its slot by 2 px left/right and 1 px top/bottom, cutting the icon-to-name gap from 8 px to 6 px.
- Fix (`c516f57004`): scoped `html.bp6-dark body.bp6-dark .gx-account-menu.bp6-menu .bp6-menu-item-icon:has(.gx-avatar)` in `web/gotham/gotham.css` to `width: 20px; height: 20px;`. Non-avatar rows in the same menu keep `16 × 18` slots and `14 × 14` SVG icons; resting bar paint is unchanged.
- Verification: `server/test/gotham-shell-menu-detail.test.ts` failed before the CSS edit (`contained: false, gap: 6, slotSize: "16pxx18px"`) and passed after (**2 pass, 0 fail, 11 assertions**) through `slot.sh`. Biome 2.3.6 reports 0 errors on both touched files (0 warnings on the test file; only pre-existing unrelated CSS specificity warnings elsewhere in `gotham.css`). Pairwise `git merge-tree` checks against `r28/ref-gotham-shell-look-frame`, `r28/ref-gotham-shell-look-states` and `r28/ref-gotham-shell-flows` all exit cleanly with zero conflicts.
- Product comparison: `N/A` before and after (no public open Account menu frame exists).

### Deferred component-detail findings and verification limits

- Deferred to keep zero overlap with sibling r28 branches touching `web/gotham/files.tsx` and `web/gotham/main.tsx`:
  - `.gx-file-crumb-menu .bp6-menu` (FolderPicker collapsed breadcrumbs popover) initially used default Blueprint menu metrics. The follow-up below resolves that local consistency gap without changing `files.tsx`.
  - `OpenDialog` (`web/gotham/files.tsx`) initially truncated deep Compass paths at 42% width without a native `title` attribute, and `OpenDialog` / `FolderPicker` rows plus non-editable `FileBar` titles lacked explicit `htmlTitle`/`title` attributes. The follow-up below resolves those three in `web/gotham/files.tsx`; `PublicBar` in `web/gotham/main.tsx` remains deferred to keep zero overlap with `ref-gotham-shell-flows`.
- Verification runs via `slot.sh` after `c516f57004`:
  - `server/test/gotham-shell-menu-detail.test.ts`: **2 pass, 0 fail, 11 assertions** (red before -> green after).
  - `server/test/gotham-shell-diff.test.ts`: **15 pass, 0 fail, 121 assertions**.
  - `server/test/gotham-shell-bar-detail.test.ts` + `server/test/gotham-shell-file-row.test.ts`: **2 pass, 0 fail, 5 assertions**.
  - `server/test/gotham-shell-search.test.ts`: **1 pass, 0 fail, 24 assertions** (an earlier five-file combined batch hit transient `TargetClosedError` on `gotham-shell-search.test.ts` and timed out at 910s under host load 239–306 with `clickhouse-server` >3000% CPU; the isolated reruns above all passed cleanly, totaling **20 pass, 0 fail, 161 assertions** across the five focused detail/comparator suites).
  - Full-shell `gotham-shell-mounted-detail.test.ts` (16-app bundle) and live-server replay were not re-run under host contention; resting bar paint is untouched by the `.gx-account-menu` rule.
### FolderPicker breadcrumb overflow detail follow-up

The collapsed ancestry menu is part of the same FolderPicker as the compact folder rows, but missed the scoped shell-menu rules. A static Chromium fixture using Blueprint's actual portal class structure reproduced `14px` type, `30px` rows, `16px` icons and `4px` radii, compared with `13px`, `26px`, `14px` and `2px` on the adjacent folder rows. The menu also used Blueprint's raised `#2f343c` instead of the shell-menu `#252a31` surface. The fixture failed on seven measured properties before the correction.

`web/gotham/gotham.css` now includes `.gx-file-crumb-menu .bp6-menu` in the existing shell-menu detail selector groups (`14709b7787`). No picker lifecycle, viewport bounds or menu data changed. The full menu-detail file passes **3 tests / 12 assertions** through the limiter, including unrelated app-menu isolation and Account icon containment. Biome reports no errors, with shared CSS specificity warnings. This is evidence-limited Blueprint consistency: no reviewed public frame shows collapsed FolderPicker ancestry, so product pixels are **N/A → N/A**, not a 1:1 match.

### FileBar, OpenDialog and FolderPicker title disclosure follow-up

In `web/gotham/files.tsx`, non-editable `FileBar` titles (`max-width: 280px`), `OpenDialog` file names and 42%-capped Compass folder paths, and `FolderPicker` folder rows had no explicit `title` / `htmlTitle` attributes, leaving ellipsized names and paths unreadable on hover. `8991ebe179` adds `title={title}` to the static `FileBar` title span, `htmlTitle={r.name}` and `labelElement={<span title={folderPath}>{folderPath}</span>}` to `OpenDialog` rows, and `htmlTitle={c.name}` to `FolderPicker` rows — strictly disjoint from `ref-gotham-shell-look-states` lines in `web/gotham/files.tsx`.

`server/test/gotham-shell-file-titles.test.ts` builds `web/gotham/files.tsx` directly with `Bun.build` and mounts the real `FileBar`, `OpenDialog` and `FolderPicker` in Chromium at `390 × 600`. It failed before (`Received: null` on static title) and passed after (**1 pass, 0 fail, 5 assertions**) through `slot.sh`. Biome 2.3.6 reports 0 errors and 0 warnings on both files. No public frame shows these open dialogs or static title tooltips, so product comparison remains **N/A → N/A**.

### PublicBar artifact title typography follow-up

In `web/gotham/gotham.css`, `html.bp6-dark body.bp6-dark .gx-bar-public h1.gx-artifact-title` set `font: inherit; color: inherit;` after `.gx-artifact-title`, overriding the shell's `600` weight and `#f6f7f9` (`var(--gx-text)`) title typography with `.gx-bar-artifact`'s `400` weight and muted `#abb3bf` (`var(--gx-text-muted)`). `1fb164309f` replaces those two lines with `font-size: inherit; line-height: inherit;` so only browser `<h1>` user-agent sizing and margin are reset while preserving the shared artifact title emphasis. `server/test/gotham-shell-bar-detail.test.ts` failed before (`publicTitleWeight: "400"`, `publicTitleColor: "rgb(171, 179, 191)"`) and passed after alongside `server/test/gotham-shell-recent-dot-detail.test.ts` (**4 pass, 0 fail, 10 assertions** through `slot.sh`, after sharing a single Chromium browser across the three palette cases in `gotham-shell-recent-dot-detail.test.ts`). Biome 2.3.6 reports 0 errors and 0 warnings on both test files. Public comparison for `PublicBar` remains **N/A → N/A** (no public shared-link bar frame).

Combined focused verification across all seven detail and comparator files via `slot.sh`: **25 pass, 0 fail, 176 assertions** (`gotham-shell-menu-detail` 3/12, `gotham-shell-file-titles` 1/5, `gotham-shell-bar-detail` 1/1, `gotham-shell-recent-dot-detail` 3/9, `gotham-shell-file-row` 1/4, `gotham-shell-search` 1/24, `gotham-shell-diff` 15/121).

### Lossless G-Cloud 14 Explorer `File` label diagnostic

Extracted the lossless `FlateDecode` RGB stream `84 0 obj` (`1161 × 653`) from the public G-Cloud 14 service definition. Its `File` menu label sits in the separate second menu row (`y39..58`, below the `y13..38` upper strip measured by the frame owner), with `F` spanning `y46..51` (6 px cap height, peak `rgb(202, 202, 203)` on `#121418`). Comparing the isolated `(31, 42, 20, 14)` crop against production `source-sans-pro` in Chromium (pixelmatch threshold 0.1, integer translation sweep): `9.75px` (`13px × 0.75`) `400 #f6f7f9` scores **69/280 (24.64%)**, `9.75px 400 #d3d8de` **67/280 (23.93%)**, `9px 400 #f6f7f9` **68/280 (24.29%)**, `9.75px 600 #f6f7f9` **75/280 (26.79%)**, and unscaled `13px 400` **83/280 (29.64%)**. This independently confirms that regular `400` weight outperforms `600` on lossless source data and that the ~20–25% lettering residual is cross-platform/downscaled rasterization rather than JPEG noise alone. No CSS change was made; the scratch PDF and crops were deleted.

- Directly pictured resting-bar residuals from round 27 remain above 2% (Q5 Gaia Search field-relative text 20.30%, whole field 22.44%, common footprint 17.71%; G-Cloud 15 Gaia Search 14.6154%, bottom edge 3.4286%, right edge 5.8824%, Chat Search 10.9346%; Gaia File label 21.43%, Share label 18.08%; closed Gaia launcher 6.0911%, mark 15.4150%, caret 1.5556%), so strict 1:1 visual parity is not certified.
