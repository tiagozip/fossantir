# Gotham Inbox component detail

## Public references

- [UK G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), Inbox section, figure "Viewing an alert for an object watch feed in Inbox" (embedded JPEG, 1163 × 615). This is a public still rather than video footage. It shows the sidebar feed search, preset message views, collapsible feed groups with pill counts, message rows with an unread dot, square source badge, subject and date, and an object-watch detail view.
- [Send notifications using automation](https://www.youtube.com/watch?v=Hxm63kWBubQ), 01:35 to 02:35 and 04:40 to 05:21. Shows pltcorp Foundry Automate notification effect configuration and the Foundry platform notifications bell popover and page. It documents the Foundry notification surface rather than Gotham Inbox.
- [Automate tutorial: no-code AIP Logic alerts](https://www.youtube.com/watch?v=nrIBTVh3sqc), 10:55 to 11:20, and [Automate tutorial: build an AIP Logic alert](https://www.youtube.com/watch?v=fbsnYaGXAco), 17:20 to 17:45. Both show Foundry Automate alert delivery and notification previews, not Gotham Inbox.
- [Gotham for defense decision making](https://www.youtube.com/watch?v=rxKghrZU5w8), sampled across 00:00 to 05:20. No Gotham Inbox pane appears in the public demo footage.
- Public [Gotham Inbox producer API](https://www.palantir.com/docs/gotham/api/v1/inbox-resources/messages/inbox-send-messages/), checked again in round 21. Defines message body rendering formats but includes no Inbox screenshot or component measurements.
- Public pltcorp Foundry documentation for [notification settings](https://www.palantir.com/docs/foundry/automate/notification-settings/), [notification effects](https://www.palantir.com/docs/foundry/automate/effect-notification/), [Action notifications](https://www.palantir.com/docs/foundry/action-types/notifications/) and [platform announcements](https://www.palantir.com/docs/foundry/platform-announcements/overview/).

## Surface inventory

The G-Cloud 14 selected object-watch still is the native reference for the default three-pane screen and the measurements below. A second public image, described under Geofence alert below, shows a different selected alert on a laptop display. Neither image shows an open menu. Percentages below refer to the object-watch still unless stated otherwise.

| Surface | Public visual reference | Pixel comparison recorded | Status |
| --- | --- | --- | --- |
| Inbox three-pane frame and separators | G-Cloud 14 still | Frame report, plus whole-crop rows below | Covered by frame agent |
| Feed search header and settings button | G-Cloud 14 still | Search-header row below | Partial comparison, above 2% |
| Preset views, feed-group headers, feed rows and count pills | G-Cloud 14 still | Sidebar row below | Partial comparison, above 2% |
| Message-list header and list-actions button | G-Cloud 14 still | Header and toolbar rows below | Partial comparison, above 2% |
| Filter/group toolbar | G-Cloud 14 still | Toolbar rows below | Partial comparison, above 2% |
| Selected message row, unread dot, source badge, title and date | G-Cloud 14 still | Message-list row below | Partial comparison, above 2% |
| Selected-alert action toolbar | G-Cloud 14 still | Action-bar row below | Partial comparison, above 2% |
| Selected-alert detail body | G-Cloud 14 still | Detail body rows below | Compared; source metadata aligned, immutable object-watch renderer now merged |
| No-selection detail state | No public Inbox image | Not applicable | Implemented locally; cannot claim visual match |
| Empty, loading, initial-error and stale-refresh states | No public Inbox image | Not applicable | State agent owns; cannot claim visual match |
| Hover, keyboard focus, unread/read, active feed and active message | Reference still proves active feed/message and unread only | Active feed/message are included in sidebar/list crops; others not applicable | State agent owns alternates |
| Open settings popover | No public Inbox image | N/A before and after | No supported pixel target |
| Open list-actions menu | No public Inbox image | N/A before and after | No supported pixel target |
| Open filter popover, focused filter input, and unread-only toggle | No public Inbox image | N/A before and after | No supported pixel target |
| Message context menu | No public Inbox image | N/A before and after | Flow agent owns |
| Feed context menu | No public Inbox image | N/A before and after | Flow agent owns |
| Detail action tooltips and disabled or pressed controls | No public Inbox image | N/A before and after | State agent owns |
| Grouped list and collapsed feed groups | No public Inbox image | N/A before and after | No same-state reference |
| Requests, High priority topics, Shared with me, Starred and Archived views | No public image with these views open | N/A before and after | No same-view reference |
| Filtered feed search, filtered message list and no matching results | No public Inbox image | N/A before and after | No same-state reference |
| Object-watch card, tab strip and selected History | G-Cloud 14 still | Watch-card and History diagnostics below | Portrait and event inventory differ; no strict match |
| History date headings and Filter input | G-Cloud 14 still | Heading ink-height and registered field trials below | Numeric dates, compact headings and field width corrected; isolated full field remains above 2% |
| Geofence alert map and Items table | Secure Collaboration laptop image | No registered pixel pair | Stored crossing renders one item; pictured map and multi-item payload are not implemented |
| Shared top bar and shell menus | Outside the reference crop | N/A before and after | Shell team owns |
| New feed-channel dialog | Implemented by flow agent; no public open-dialog image | N/A before and after | No comparable visual target |

## Pixel comparison

Rendered the local `/workspace/inboxApp` shell and bundle in Playwright Chromium with intercepted synthetic Gotham API responses, without signing in. Used a 1163 × 647 viewport at device scale factor 1, leaving 32 px for the shared top bar, and applied the companion frame geometry patch (`21c8526f`) locally to both captures for alignment. Compared the 1163 × 615 `.gx-ib` screenshot against the G-Cloud 14 reference crop side by side, overlaid and with `pixelmatch` (`threshold: 0.1`).

| Region (within 1163 × 615 Inbox crop) | Before | After |
| --- | ---: | ---: |
| Entire Inbox | 7.97% | 7.36% |
| Sidebar search header (`0,0` to `190,38`) | 22.16% | 18.75% |
| Sidebar views and feed groups (`0,38` to `190,298`) | 13.53% | 10.68% |
| Message list rows (`191,68` to `502,208`) | 15.23% | 8.76% |

### Toolbar follow-up

Re-captured with the same reference crop and frame patch, comparing the toolbar change against its own baseline. The fixture still used a Workbench message, so the primary action label is longer than the reference. No button labels or actions were changed.

| Region (within 1163 × 615 Inbox crop) | Before | After |
| --- | ---: | ---: |
| Entire Inbox | 7.44% | 7.24% |
| Selected-message action bar (`503,0` to `1163,37`) | 16.84% | 11.43% |
| Filter and grouping toolbar (`191,38` to `502,67`) | 11.92% | 10.63% |
| Feed and list headers (`0,0` to `503,37`) | 10.56% | 10.44% |

Scoped the controls to 24 px button heights, 2 px corners, 14 px icons and 12 px labels. Secondary detail actions use muted icon color. The newer [G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) describes Inbox on page 16 but does not picture it, so it cannot validate newer component styling.

### Selected-alert detail body

Used the same selected Workbench fixture and frame patch for a final comparison with the G-Cloud 14 selected object-watch detail. The local payload necessarily differs: the reference expands linked object changes while the fixture has a Workbench assignment message.

| Region (within 1163 × 615 Inbox crop) | Before | After |
| --- | ---: | ---: |
| Detail body (`503,38` to `1163,615`) | 8.33% | 8.24% |
| Detail heading and metadata (`503,38` to `1163,178`) | 5.08% | 4.50% |
| Entire Inbox | 7.24% | 7.19% |

Reduced the title size from 18 px to 16 px, put the short date on the same baseline at the right, and added the 16 px source badge next to the sender. The remaining body mismatch is the local message content versus the reference's linked-item tabs, watched-object summary and property/media change rows.

### Feed-search header follow-up

Reopened the native 1163 × 615 Inbox image and isolated the 190 × 38 px sidebar header. With the frame agent's eight-pixel header inset used equally in both captures, a targeted input/icon pass reduced the crop's pixelmatch mismatch (`threshold: 0.1`) from 16.26% to 13.60%. The frame agent's own inset improvement is recorded separately in their report. The input is now 26 px high on `#1d2027`, 12 px Source Sans Pro, with a 14 px muted search icon and 2 px corner radius; the settings glyph uses muted rather than white color. These are measured partial improvements, not a <2% match. The remaining difference includes JPEG antialiasing, header border colors and control spacing still being audited by the frame agent.

### Filter toolbar follow-up

Compared the native 310 × 30 px filter/group toolbar crop at `(191,38)`, keeping the frame agent's geometry constant. The reference shows compact filter and group icons with short labels. Narrowing the toolbar buttons' internal horizontal padding and icon gap and using 12 px icons reduced mismatch from 12.96% to 11.63% at threshold 0.1. The filter popover still opens and the regression checks its search field. This remains above the strict 2% threshold; the screenshot does not establish any open-popover styling.

### Message-row typography audit

Reopened the native message rows and compared a 312 × 140 px crop beginning at `(191,68)` with the same local two-message fixture, keeping frame alignment fixed. Current 13 px sender/subject text measured 8.93% mismatch. A trial reducing sender/subject text to 11 px measured 8.59%, but was rejected: the reference has a different number of messages, different title lengths and a photo badge rather than our source icon. The reduction primarily removes glyph pixels, rather than establishing the correct typography. No production change was made, so the accepted before/after for this audit is **8.93% → 8.93%**, not below 2%. The trial image and diff were inspected before rejection.

### Selected action controls follow-up

Using the 660 × 38 px detail-bar crop, the same Workbench fixture and identical pane geometry, the accepted change reduces the toolbar diff from **11.10% to 9.70%**. Icon actions alone (`x=503` to `633`) improve from 8.44% to 8.28%; the right action region improves from 42.26% to 38.05%. The reference's action is labeled for a different app, so the right-region score includes different text and button width and cannot establish exact parity. Buttons now use 22 px height, 4 px corners and 12 px icons; the Star action remains functional in the Chromium regression. This is still above the strict 2% target.

### Active preset-view text audit

The G-Cloud 14 still shows "All messages" in the active 190 × 28 px sidebar row. The existing 13 px regular text at 10 px left inset gives a 9.76% row mismatch when the active fill is registered. A controlled 11 px text at 8 px inset trial gives 7.93%. The native lettering appears slightly smaller than our current glyphs, but this crop includes JPEG text antialiasing and reference text weight uncertainty. The trial was not committed because the 11 px size worsens readability and the reduction mostly removes glyph pixels rather than matching their shapes; accepted before/after remains **9.76% → 9.76%**. The state agent owns the active band fill and uses its own selected-state crop.

### Preset category inset follow-up

A same-literal "Requests" comparison isolated the 190 × 28 px category row below All messages. Reducing its left inset from 24 px to 20 px while preserving the 13 px text improves mismatch from **8.44% to 8.06%**. The inset also stays fixed on hover. This evidence-backed change is committed and Chromium-tested, but remains above 2% because of native JPEG/text rasterization differences.

### Feed group and count-pill registration sweep

Re-captured the 190 × 28 px "Object feeds" group row at the native sidebar position with the reference's own label substituted into the local row, while keeping the accepted frame geometry. The production 13 px semibold group label, five-pixel icon gap and 16 px count pill measure **10.15%** mismatch. A 12 px regular label with two-pixel gap and one-pixel inset adjustment lowers the score to 9.23%, but was rejected: the smaller/lighter label visibly removes foreground strokes while the native JPEG's compressed lettering does not reliably establish either weight, and it would reduce the existing hierarchy between group headings and feeds. Count-pill width and color trials measured 10.17% to 10.53% and did not improve on production. Accepted before/after remains **10.15% → 10.15%**; no speculative CSS shipped.

### Feed unread-count audit

A controlled same-literal feed row aligned the local source name and unread count with the native "Ahmed Nazir" row. The accepted row differs by 14.64%, while the isolated right-count crop differs by 5.68%. Reducing the 12 px feed-count glyph to 11 px or 10 px did not change either pixelmatch score. Adding two pixels of right inset changes the whole row to 14.53% and the count crop to 5.19%, but the tiny improvement does not establish padding because the remaining native row content and antialiasing differ. The inset trial was rejected; accepted before/after remains **14.64% → 14.64%** for the row and **5.68% → 5.68%** for its count crop.

### Search-header registration sweep

A second native 190 × 38 px header capture used the current placeholder contrast and the frame agent's 8/6/8 inset for both candidates. A 144-variant sweep varied search-icon size and offset, placeholder size and input left padding. The current 12 px label and 14 px icon measure **13.63%** differing pixels; the numerical best, an 11 px label and 12 px icon, measures 13.09%. The native image is JPEG-compressed and the visibly smaller glyphs reduce the number of compared foreground pixels, so the numerical best was rejected rather than sacrificing readability for a lower score. Accepted before/after is **13.63% → 13.63%**. The separate frame-agent capture of the combined styling and crop reads 13.54%; neither meets 2%.

### Real object-watch alert component audit

The renderer agent's `34f5686e4` implements immutable watched-object snapshots and History/Linked objects tabs over the subscription data, and `a0165700d` adds a test-only paired screenshot hook. Used the real airport modification fixture from that renderer's test: the same event and page state were captured before and after injecting CSS, then the shell's 32 px top bar was cropped. The independent 660 × 577 body crop begins at `(503,38)`; the 660 × 470 interior crop begins at `(503,145)`. Pixelmatch threshold is 0.1 against the native G-Cloud 14 still.

| Candidate | Detail body | Watch interior | Full Inbox |
| --- | ---: | ---: | ---: |
| Renderer baseline | 9.00% | 9.85% | 7.58% |
| Broad watch component styling trial | 9.78% | 10.80% | 8.00% |
| Narrow compact metadata/table trial | 9.28% | 10.20% | 7.73% |
| Accepted result (both trials rejected) | 9.00% | 9.85% | 7.58% |

Both injected trials worsened the direct comparison and were discarded; no speculative watch CSS was committed. The native reference shows a linked-object card and change summary, whereas the real renderer's fixture has an airport object and a three-column property diff. The full real-event regression passed 3 tests and 53 assertions for the narrow trial; an earlier broad-trial run captured both images and reached its assertions but timed out during database cleanup. These figures do not establish 1:1 parity and remain above 2%.

## Gaps found

- **Fixed: Blueprint button wrapper broke flex layout inside sidebar rows and message items.** Wrapping sidebar views, collapsible group headers, feed rows and message list buttons in Blueprint `<Button>` inserted `<span class="bp6-button-text">` between the flex container and its children. Group chevrons and feed icons stacked above labels, unread dots collapsed to zero width, and pill counts lost right alignment. Styled `:is(.gx-ib-view, .gx-ib-group-head, .gx-ib-feed, .gx-ib-open) > .bp6-button-text` as a flex row inheriting alignment and gap.
- **Fixed: sidebar search input height, background and icon alignment.** Reduced `.gx-ib-feedsearch .bp6-input` from 28 px on `#1f232b` to 26 px on `#20232a` with `min-width: 0` and centered the search icon (`margin-top: 5px`).
- **Fixed: sidebar row height and unread pill badge sizing.** Reduced `.gx-ib-view`, `.gx-ib-group-head` and `.gx-ib-feed` rows from 33 px / 31 px to 28 px (`margin-top: 2px` on group headers) and tightened `.gx-ib-count` pills from 18 px (`border-radius: 9px`, `padding: 0 6px`) to 16 px (`border-radius: 8px`, `padding: 0 5px`).
- **Fixed: message list row density, unread dot offset and date line height.** Tightened `.gx-ib-open` padding to `8px 12px 8px 8px` (`min-height: 64px`), `.gx-ib-dot` offset to `margin-top: 23px`, `.gx-ib-text` gap to 2 px (`line-height: 16px`), `.gx-ib-icon` to `flex: none`, and `.gx-ib-date` to `line-height: 12px`. Tightened `.gx-ib-body` padding to 12 px and heading bottom margin to 4 px.
- **Partially fixed: object-watch alert detail card.** The G-Cloud 14 figure shows an object-watch feed alert with linked-object tabs and a structured change summary. Subscription/event commits `5e998329e` and `e9975425a` and renderer `34f5686e4` implement immutable watched-object snapshots, property changes, history and current links. The real airport-event capture remains above 2% because the public figure has different object, property and media content. Evidence-backed CSS probes worsened the score and were rejected.

### Detail pane overflow

The public still shows short values, so it cannot establish how Gotham handles long identifiers. A local Chromium regression with a 900 × 480 viewport reproduced the detail body expanding to 3092 px of scrollable content in a 420 px pane. Titles, metadata values and message text now wrap within the pane without truncating the original text. The regression verifies that the body has no horizontal overflow. The existing reference scores above are unchanged by this audit; no new pixel comparison was made for the synthetic long text.

### Source label containment

The short source names in the public still do not establish long-label behavior. A separate mounted regression reproduced the message-list scroll width reaching 2564 px in a 259 px list when the source name contains a long unbroken identifier. The source line now clips with a painted ellipsis while preserving its full text in `title` and selected-row color inheritance. The first flex-only clipping pass hid the anonymous text without reliably painting ellipsis; a nested source-name span corrected this, and a regression asserts its `scrollWidth`, `clientWidth`, `textOverflow` and full title. Four scoped Chromium tests (41 assertions) pass. This is a local robustness fix; it does not change the documented short-name reference scores or count as visual matching.

### Additional source and regression audit

Renewed exact-phrase public searches for Gotham Inbox object-watch feeds, high-priority topics and geofence/object-watch alerts returned the same G-Cloud 14 definition or unrelated mail products, not another Inbox screen. A read-only second audit flagged long feed titles squeezing List actions; the frame agent's existing header truncation and fixed popover-target regression already addresses that, so no duplicate edit was made. The only remaining direct visual target is still the static object-watch alert figure.

## Round 21 merged-renderer audit

Re-downloaded the public G-Cloud 14 PDF and extracted image 88 at its native 1163 × 615 resolution. Re-read the public Foundry notification settings page; it still describes automation delivery settings, not Gotham Inbox component styling. No additional video was downloaded. The existing four-source video audit and missing-state inventory remain applicable.

The renderer is now on the working branch. Its metadata inherited the outer message's 40 px label column, splitting "Object type" and "Primary key" across lines. Property cells had no containment rules. A new mounted Chromium regression reproduced **3980 px** of scrollable content inside a **450 px** detail body for long immutable before/after values. Scoped `.gx-ib-watch-object dl` to an intrinsic label track and `.gx-ib-watch-changes` to full-width fixed table layout with anywhere wrapping. Property text is preserved, both Properties and History stay within the pane, and the metadata label and value do not overlap. No tab-state, frame or interaction rules changed.

Captured the real PostgreSQL airport-event fixture in Chromium at 1163 × 647 before and after this correction. Removed the 32 px shell and inspected side-by-side, overlay and pixelmatch images at threshold 0.1:

| Surface | Before | After |
| --- | ---: | ---: |
| Full selected-watch Inbox | 7.33% | 7.36% |
| Selected-alert body, 503,38 660 × 577 | 8.78% | 8.85% |
| Watch interior, 503,145 660 × 470 | 9.66% | 9.74% |
| Long-value Properties and History | N/A | N/A |

Verification: the owned detail suite passes **6 tests and 51 assertions** through the slot limiter. The new containment test failed before the CSS fix and passes after. Biome reports no errors and three existing descending-specificity warnings outside the new rules. Both real-event screenshot runs reached all **53 assertions**, then exceeded the renderer test's 120-second limit during cleanup; they are not reported as green tests. An initial detail rerun also exceeded its first-test timeout while database migrations were still applying; the final isolated rerun is green.

The small native-crop regression is recorded rather than hidden. This change fixes containment and metadata readability, not footage parity. The source shows link/media history for a person; our fixture has airport property changes. It cannot validate a three-column property table's exact styling or long-value behavior. The earlier broad typography trials remain rejected. Every previously unreferenced menu, dialog, popover and state remains N/A, not matched.

### Independent public-source recheck

A read-only follow-up confirmed the [official G-Cloud 14 PDF](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf) is byte-identical to the archive copy; xref 88's JPEG SHA-256 remains `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. G-Cloud 15 page 16's image is captioned Chat, not Inbox. The two public G-Cloud 13 definitions ([316446721604546](https://archive.org/download/palantir-papers/316446721604546-service-definition-document-2022-05-18-0026.pdf), [849663461724356](https://archive.org/download/palantir-papers/849663461724356-service-definition-document-2022-05-18-0034.pdf)) are identical and their Inbox prose on pages 43, 45, 86 and 93 contains only a logo image. The public [Workshop Inbox example](https://www.palantir.com/docs/resources/foundry/workshop/example-inbox.png) depicts a separate Flight Alerts application, not Gotham Inbox. Public gallery candidates showed legacy Graph or person detail. These checks found no additional same-state screenshot; this is not a claim that no other public capture exists. No additional videos were downloaded.

### Selected-alert metadata registration follow-up

Re-extracted image 88 and enlarged only the selected-alert metadata crop for inspection. Added optional paired screenshot hooks to the existing detail test so temporary CSS can be tested against exactly the same selected Workbench message without changing production rules. At native coordinates `(503,38)` with a `660 × 140` crop, the current metadata mismatch is **4.473%**. A trial reducing the outer metadata top margin from 24 to 20 px, row gap from 12 to 10 px and date font from 12 to 11 px worsens it to **5.185%**. The sender crop worsens **3.670% → 4.218%**; the title strip changes **6.989% → 6.970%**; full Inbox worsens **7.121% → 7.187%**. Viewed both metadata captures and the diff before rejecting the trial.

No production typography or spacing change was retained. Accepted before/after remains **4.473% → 4.473%** for metadata and **7.121% → 7.121%** for this Workbench fixture. These numbers are not interchangeable with the airport-event fixture above. The title and source strings, date and linked-object content still differ from the public figure, so shrinking text for a lower title-only score does not establish parity. The optional screenshot hook passes with the full detail suite: 6 tests and 54 assertions.

### Linked-object value containment

The follow-up mounted check switched the same alert from Properties to History to Linked objects. An unbroken 360-character linked-object title and relationship heading overflowed the selected detail body. Scoped anywhere wrapping to `.gx-ib-watch-links`; the full title and destination URL remain intact. The extended regression fails before the rule and passes afterward: **6 tests, 54 assertions** through the limiter. Biome reports no errors and the same three existing specificity warnings. No loaded/error/tab-state or frame behavior changed.

A final combined regression run with the existing frame suite passes **14 tests and 119 assertions**, including narrow and short viewports, independently scrolling panes and reachable actions. A separate merged-base run with the existing state and flow suites passes **26 tests and 148 assertions**. These validate that the component changes do not regress frame, state or flow behavior; they are not pixel parity, and the sibling branches remain authoritative for their newer tests.

The public still has History selected, not Linked objects, and contains no comparable long value. Before/after pixelmatch for this surface is **N/A → N/A**. The selected Properties screenshot scores above are unchanged because this rule only affects the linked-object panel.

### Watch summary title containment

A second long-title check found that the detail heading wrapped correctly but the watch object's native `summary` repeated the same title without wrapping. A 100-character unbroken title made the 450 px body scroll to **1012 px**. Applied the existing anywhere wrapping rule to `.gx-ib-watch-object > summary` and retained the full title. The watch regression now uses that input across Properties, History and Linked objects. The short title in the source still does not establish long-title presentation; before/after pixelmatch is **N/A → N/A**, not a visual match.

### Watch change whitespace fidelity

The viewport polish audit found that snapshot strings with meaningful whitespace were detected as changed but rendered identically: `North Port` to `North  Port` collapsed both cells to one space. Scoped `white-space: pre-wrap` to the change table's `del` and `ins`, preserving repeated spaces and line breaks while the existing fixed layout still wraps long values. The mounted regression fails before (`normal`) and passes afterward with **6 tests and 59 assertions**. A narrow-viewport rerun at 320 × 480 also passes 6 tests and 59 assertions with the watch summary, table, History and Linked objects contained inside the stacked detail pane. The public still has no comparable whitespace-only property change or narrow view, so both pixel rows are **N/A → N/A** and this is component fidelity, not visual matching.

## Evidence-limited closure

Following the operator disposition for states without public footage, every row above marked "No public Inbox image" is closed as evidence-limited, not matched. Renewed queries and the independent source audit found no second Inbox image, so these surfaces follow the Blueprint conventions of the referenced Inbox surfaces next to them: compact 24 px header and toolbar controls, 12 px labels, Blueprint menus and dialogs, wrapped long values, and the verified selected-row, unread and active-feed fills. Covered surfaces: settings, list-actions, filter and message/feed context menus; the New channel dialog; tooltips and disabled or pressed controls; grouped, collapsed, filtered, starred and archived views; loading, empty, error and stale states; Linked objects; long-title, long-value and narrow layouts.

Their before and after pixelmatch values are N/A. The only measured surfaces are the ones in the G-Cloud 14 still, and all of them stay above 2% because the still has a person photo, different message text and different object-history content. No 1:1 claim is made.

## Round 22 revalidation

Re-read all four Inbox aspect notes, the current merged renderer and CSS, the G-Cloud 14 p. 9 surface inventory, and the public producer-message contract. A renewed exact-name video search for `pltcorp Gotham Inbox object watch demo` returned no identifiable Inbox footage. No second public same-state image or sharper component reference was found, so the G-Cloud 14 still remains the only defensible visual target.

The mounted production bundle still passes the component-detail regression at the reference viewport and its narrow watch variant: **6 tests, 59 assertions**. It verifies the measured 26 px feed search, 28 px sidebar rows, 16 px count pill and source badge, 64 px message rows, 16 px detail heading, 22 px detail actions, 12 px action icons, fixed-layout property table, preserved change whitespace, and containment of long metadata, history and linked-object values. The integrated detail and frame run passes **25 tests, 181 assertions**, including every locally implemented menu, popover, dialog, tooltip, empty, error, grouped and responsive frame state. Biome is clean on the audited Inbox files.

No reference-driven typography, icon, colour or spacing change was retained in this round. The current production values already incorporate every prior evidence-backed improvement; the remaining measured differences are coupled to unlike person imagery, strings and object-history content. Shrinking glyphs or changing spacing merely to reduce those pixels would repeat the rejected trials above and would not establish the real component values. Measured referenced surfaces therefore keep their previous before/after percentages, all above 2%; unpictured menus, dialogs, popovers and alternate states remain N/A under the evidence-limited disposition. This is not a 1:1 claim.

A fresh paired capture after integration reproduces the native whole-Inbox score at **7.1404%** (51,071 of 715,245 pixels), with feed header **13.6427%**, sidebar **11.4413%**, message rows **9.5788%**, selected metadata **4.5000%**, detail body **8.2356%** and detail toolbar **9.7528%**. The whole-window score reproduces the sibling frame revalidation to two decimal places. The containment cases below have no comparable public crop. They remain above 2% and are not a parity claim.

A mounted independent review did find three containment defects outside the pictured state. At the exact 680 px desktop breakpoint, the three watch tabs needed 254 px inside a 206 px strip and expanded the 230 px detail body to 266 px. A grouped 154-character feed name expanded the 311 px message list to 1389 px, and a 150-character unmatched query expanded it to 1018 px through the empty-state description. The watch tabs now wrap within the detail pane; grouped headings and empty descriptions wrap unbroken text. The new tests failed before these rules and the detail suite passes **8 tests, 65 assertions** afterward. The source contains none of these narrow or long-value states, so their pixel comparisons are **N/A → N/A** and the fixes are robustness, not visual parity.

### Message context menu label containment

Long feed names in “Show only” and “Mark as read” could size the message context menu past the right edge at the 1163 px reference viewport. The message menu now caps its width at 320 px or the available viewport width, whichever is smaller, and wraps its labels without dropping text. The mounted regression fails without the new CSS and passes with it; the detail suite passes **9 tests, 67 assertions**. The public still has no open menu, so the visual comparison is **N/A → N/A**. At 320 px the menu itself is width-bounded but Blueprint can still position it past the cursor-side viewport edge. The feed channel submenu has a separate width and placement issue with long channel names. These narrow overlay placement gaps are not fixed by this change. The frame owner subsequently fixed both in `8dc5c9df5` using bottom-start root placement, cross-axis submenu shifting and a scoped channel-menu width rule. Their frame and comparator suite passes 28 tests and 142 assertions; the public-state comparison remains N/A.

## Round 23 component revalidation

Renewed public video searches for Inbox demo, AIPCon, developer deskside and product walkthrough returned no identifiable new Gotham Inbox capture. Re-extracted the official G-Cloud 14 page 9 image at 1163 × 615; its JPEG SHA-256 matches the earlier audit. The open states in the surface inventory remain evidence-limited rather than visually matched.

Captured the current production bundle with the existing intercepted Workbench fixture in Chromium at 1163 × 647 and compared the cropped Inbox against xref 88 using pixelmatch threshold 0.1. Inspected the reference, local image and diff. No CSS was changed, so before and after are identical:

| Surface | Before | After |
| --- | ---: | ---: |
| Entire Inbox | 7.1404% | 7.1404% |
| Feed search header | 13.6427% | 13.6427% |
| Sidebar views and feeds | 11.4413% | 11.4413% |
| Message rows | 9.5788% | 9.5788% |
| Selected action bar | 9.7528% | 9.7528% |
| Selected metadata | 4.5000% | 4.5000% |
| Selected body | 8.2356% | 8.2356% |

The reference is an object-watch alert with different names, image and content; the local fixture is a Workbench assignment. These figures reproduce the previous fixture and do not prove parity. Different fixture captures by the frame owner are not directly interchangeable. Menus, dialogs and alternate states have no corresponding public image, so their before and after values remain N/A. The component suite passed **9 tests and 67 assertions** through the limiter. A local server on port 8933 redirected to first-admin creation; no account was created or credentials used. The screenshot test instead mounts the production bundle with intercepted local responses.

### Truncated feed label

A long unbroken feed name is deliberately ellipsized in the sidebar, but unlike the message source label it had no hover title exposing the complete value. Added the full feed name as its native title without changing its displayed width or label. The mounted Chromium regression first failed because the title was absent; afterward it confirms the ellipsis, full hover title and feed selection. The complete detail suite passes **10 tests and 71 assertions**. The public still shows short feed names only, so this local usability fix has no same-state reference: pixelmatch **N/A → N/A**, not a visual parity claim.

A custom channel heading has the same truncation issue for its 60-character maximum name. Its heading now also exposes the complete text as a native title while retaining the collapse control. A preference-backed fixture reproduces the absent title before the fix; the detail suite passes **11 tests and 75 assertions** afterward. Long channel titles have no public same-state image, so pixelmatch is **N/A → N/A**.

### Narrow action label

An independent mounted probe at 200 × 480 found that the selected alert's Open action wrapped onto two lines inside its fixed 22 px button, painting outside the hit target. The primary action now allows its text to shrink and ellipsize on one line while retaining the complete accessible name. A regression failed before with 27 px scroll height inside a 22 px button and passes afterward; the combined detail and frame suites pass **34 tests and 212 assertions**, and the strengthened focused check passes **1 test and 6 assertions**. The public reference does not show a narrow layout, so this containment fix is **N/A → N/A**, not a visual match. A fresh native-size Workbench capture after the feed, channel and containment fixes remains **7.1404% → 7.1404%** for the full reference crop. The clipped action now also exposes its complete label as a hover title, with a focused regression that failed before and passes afterward. The full detail suite passes **12 tests and 82 assertions**; the title adds no idle-state painted content.

An independent public-source audit found Europa at 00:45 to 01:00 shows Chat rather than Inbox and found no identifiable Inbox frame in the Defense demo; two additional G-Cloud 13 definitions returned HTTP 403 and remain unverified. No additional direct same-state reference was found.

### Truncated message subject

Long subjects in message rows also ellipsize. They now expose their full value as a hover title, like the source name and feed. A mounted long-title regression failed on the missing title before the change; the full detail suite passes **12 tests and 85 assertions** afterward. The public still has no same long subject, so this is **N/A → N/A** for pixelmatch and does not establish styling parity.

### Truncated list heading

Selecting a long feed also ellipsizes its name in the list heading. The heading now exposes the full name as a hover title while keeping the list-actions button available. The mounted feed regression failed without the title and passes after; the full detail suite passes **12 tests and 87 assertions**. The public still has no comparable long-feed heading, so its pixel comparison is **N/A → N/A**.

### Object-watch value markers

The change table previously rendered a literal value of `(empty)` exactly like an empty snapshot, and a literal em dash exactly like a missing property. Real changes could therefore look unchanged. Empty and missing cells now wrap their existing compact markers in muted italics and expose `Empty value` or `Missing value` on hover; literal strings remain normal text. The isolated Chromium renderer regression fails before and passes **1 test with 13 assertions** afterward. The database-free test was first run through the limiter from a temporary directory so the project-wide PostgreSQL preload did not run while shared PostgreSQL was at its connection limit. After PostgreSQL recovered, the same test passed from the project root as well. The public still has different property values, so this marker state is **N/A → N/A** for pixelmatch.

### Filters inset

The reference and local fixture both show `Filters (0)`. At native size the bright funnel pixels (`red > 100`) span x208–217 in the reference and x202–211 locally, both at y48–57. Increasing only the toolbar's left inset from 8 to 14 px aligns the funnel without moving either pane or the right-hand grouping control. Paired Chromium captures at pixelmatch threshold 0.1:

| Region (x, y, width, height) | Before | After |
| --- | ---: | ---: |
| Filters (191, 38, 96, 30) | 14.3750% | 11.6319% |
| Toolbar (191, 38, 311, 30) | 8.5209% | 7.6742% |
| Full Inbox | 7.1404% | 7.1293% |

The mounted toolbar regression measures the icon against the toolbar origin and failed before the change. The combined detail and frame suites passed 34 tests and 221 assertions afterward. The enlarged source also shows **Group by**, not **No groups**, on the right. The flows owner is handling that separate control; its changes are not included in these scores. There is no open grouping menu in this still.

### Detail action spacing

The three reference triage action glyphs are centered at x522, x549 and x576, a 27 px pitch. The local centers were x519.5, x543.5 and x567.5, a 24 px pitch. Increasing the detail bar's gap from 2 to 5 px and its left inset from 6 to 8 px aligns that content-independent geometry. The left 150 × 38 px action crop improves from **7.2281% to 6.1930%**, and the whole Inbox from **7.1293% to 7.1211%** at threshold 0.1. The mounted regression asserts both 27 px steps; combined detail and frame verification passes **34 tests and 223 assertions**. No action semantics or labels changed.

### Grouping trigger registration

The source's Group by glyph spans x422–433 and its label x440–486. The flows owner added the source-confirmed menu trigger but initially included a separate caret not present in the raw still. That owner removed the caret; this detail pass increases the toolbar right inset from 6 to 12 px. Against the composed Group by baseline, the 110 × 30 px grouping crop at `(392,38)` improves **15.2121% → 13.8182%**, the toolbar **8.9711% → 8.4780%**, and the full Inbox **7.1462% → 7.1315%**. These figures include the separate accepted action-spacing change and are not interchangeable with the earlier direct-toggle fixture. Detail, frame and watch-marker suites pass **35 tests and 237 assertions**. The open grouping menu remains N/A because the still shows it closed.

### Narrow Filters popover

At 200 × 480, the 240 px Filters panel extended to x240 and clipped its controls. Capping the panel width to the viewport minus 16 px preserves the existing 240 px width at normal sizes. The mounted regression fails on the original bounds and passes with the entire panel inside the viewport and its input usable. The combined detail, frame and watch-marker suites pass **36 tests and 241 assertions**. No public image shows this popover open, so the visual comparison remains **N/A → N/A**.

### Metadata label trial

Compared the same literal From and Feed labels in a 41 × 55 px crop at `(511,92)` against the native still. A 12 px trial instead of the inherited 13 px changes that crop **14.1463% → 11.3969%**, metadata **4.5000% → 4.4329%**, and full Inbox **7.1328% → 7.1241%**. An independent visual review found the smaller From label narrower than the reference, while the Feed label's existing lower edge already aligned; the lighter pixel count therefore does not establish a better typeface match. The trial was rejected. Accepted before and after remain **14.1463% → 14.1463%** for the label crop and **4.5000% → 4.5000%** for metadata. No production font change was made.

### Same-literal message-row diagnostic

A temporary Chromium fixture supplied a single object-watch alert using the visible sender, subject and date from xref 88, without copying the photo or changing production rendering. At threshold 0.1, the first 312 × 70 px row crop at `(191,68)` differs by **11.3278%**; the two-row crop differs by **9.0636%**. The second local row is absent, so the two-row number is not a matched-state result. The first-row residual still includes the source photo badge, differences in the alert content and text rasterization. No product or retained fixture change was made; the controlled first-row comparison remains **11.3278% → 11.3278%**.

### Matched-literal message type

Replayed the selected watch row with the visible reference sender, subject and date rather than the unrelated Workbench title. Reducing only the sender and subject from 13 to 12 px changes the selected 312 × 70 px row crop **11.3278% → 10.7921%**, the 250 × 70 px text crop **10.7371% → 10.1086%**, and the full fixture **9.0052% → 8.9888%** at threshold 0.1. Independent visual review found the smaller glyph height and line width closer to the source, not merely less foreground ink; the JPEG nevertheless cannot determine the original CSS size exactly. This supersedes the earlier rejected 11 px trial, which used unlike message text. Mounted detail, frame and state suites pass **67 tests and 325 assertions**. The source photo differs and the fixture contains only one of the two pictured messages, so this remains a partial, above-2% comparison.

A further same-literal row trial reduced line-height from 16 to 15 px and gap from 2 to 1 px. The selected row worsened **10.7921% → 11.0806%** and the text crop worsened **10.1086% → 10.3829%**. The trial was rejected; accepted before and after remain **10.7921% → 10.7921%** and **10.1086% → 10.1086%** respectively. No production spacing changed.

## Round 24 message content inset

Re-extracted the public G-Cloud 14 figure on printed page 9 (xref 88, 1163 × 615). Renewed searches for Inbox object-watch walkthroughs, notification feeds, AIPCon and DevCon/developer deskside yielded unrelated videos; there was no new Inbox video to download. The public Foundry [template notification screenshot](https://www.palantir.com/docs/resources/foundry/automate/template-notifications-example.png) shows a template preview, not the Gotham Inbox.

In both visible message rows the left edge of the source badge, subject and date is about five pixels farther right in the public still than in our Workbench fixture. The unread marker is already positioned separately, so the adjustment adds five pixels to the message text column's inline start without shifting the marker. No pane widths, row heights, text, fonts or state colors changed.

Compared paired `.gx-ib` captures from the same Chromium page at 1163 × 647, device scale factor 1, with and without the inset, using the mounted detail test's CSS hook and pixelmatch threshold 0.1. The localhost server on port 8933 ran against the private audit database; the authenticated route required sign-in, so captures used the production bundle with intercepted local fixture responses instead.

To reproduce these registrations, convert PDF object 88 to a PNG without scaling. Run the mounted case `shows a compact source badge` in `server/test/gotham-inbox-detail.test.ts` through the test limiter. On the current branch, set `INBOX_DETAIL_SCREENSHOT` to the after PNG path. Set `INBOX_DETAIL_CSS` to a temporary CSS file containing `html.bp6-dark body.bp6-dark .gx-ib-text { margin-inline-start: 0; }` and `INBOX_DETAIL_STYLED_SCREENSHOT` to the before PNG path. This captures the same `.gx-ib` element twice without changing the fixture or reverting the stylesheet in the worktree. With `pixelmatch` and `pngjs` installed, run `bun scripts/gotham/inbox-detail-diff.ts <reference.png> <candidate.png>` separately for each capture. The command reports the five crops below to four decimal places and rejects resized images.

| Crop (x, y, width, height) | Before | After |
| --- | ---: | ---: |
| Source badge and sender band (207, 75, 143, 18) | 29.0987% | 23.3489% |
| Subject and date band (207, 95, 143, 29) | 23.7280% | 23.2457% |
| Selected row (191, 68, 312, 64) | 10.2063% | 9.3700% |
| Message rows (191, 68, 312, 140) | 9.3407% | 8.7592% |
| Full Inbox (0, 0, 1163, 615) | 7.1170% | 7.0815% |

A fresh Chromium replay using the procedure above reproduced the mismatch counts in all five crops exactly. The focused capture case passed 1 test and 4 assertions. This verifies the comparison, not visual parity.

A follow-up tried the [G-Cloud 13 Gotham service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-13/documents/92736/799621786204439-service-definition-document-2022-05-18-0025.pdf), which returned HTTP 403. The two archived G-Cloud 13 Software and Support OCR copies (`316446721604546` and `849663461724356`) refer to generic analyst and caseworker inboxes rather than the Gotham Inbox screen. An exact-caption search returned the existing G-Cloud 14 figure. None of these checks supplied a comparable open-state image.

The fixture still uses different senders, subjects, dates, badge artwork and detail data. These are partial geometric improvements, not parity; the unread and selected components remain above 2% in the pictured state, and unpictured menus, dialogs and alternate states remain N/A. The mounted regression checks that the sender's layout gap from the marker increased from 8 px to 13 px, independently of the marker's selected-state transform. That updated regression passes **1 test and 19 assertions** after a temporary test-only preload added `--enable-features=NetworkServiceInProcess` to Chromium launch arguments. Earlier default-launch attempts timed out during shared-host saturation. A subsequent run of the full detail file passed **13 tests and 98 assertions** with ordinary Chromium launch through the limiter; no browser configuration changed.

For the next direct comparison, use two object-watch messages with the visible labels and dates and a selected watch detail with the same tab and property-table inventory. The earlier same-literal first-row trial controls text but not the second row or imagery. The native badge occupies roughly 16 × 16 px, the size of the existing `.gx-ib-icon`; the still shows a photo, not the local application glyph. Keep those artwork differences separate from alignment when interpreting the diff; replacing the local source badge with a screenshot crop would not test the production component. The final badge-and-sender crop has 601 differing pixels out of 2,574. Even if all 256 pixels inside the nominal 16 × 16 badge box were counted as mismatches and removed, 345 differences (13.40% of the original crop) would remain. This is a bound on excluding that box, not a fresh pixelmatch run; the photo alone cannot explain the band score. A full comparison of the linked-object body also needs equivalent records and historical links or media, which the current fixture does not supply. The [public OCR transcript](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253_djvu.txt) corroborates the “Added 7 links” and “Added 38 media items” history entries. It does not reliably transcribe both message rows or supply the underlying historical events; those aggregate labels are not enough to build an equivalent fixture.

### Two-row watch diagnostic

A temporary mounted fixture supplied two object-watch messages with the legible sender, subject and date from the still, with the first selected and the second unread. It kept the local badge glyphs and synthetic property snapshots; the second row reused the legible first-row text rather than treating the incomplete OCR as authoritative. This controls the first row's text and the two-row state, not the complete alert content.

With the same fixture and native registration, toggling the accepted 5 px inset changes the badge/sender band **28.9044% → 25.3691%**, subject/date band **23.9691% → 23.7280%**, selected row **10.2464% → 9.8157%**, message rows **9.5925% → 9.1346%**, and full Inbox **7.3852% → 7.3572%**. The mounted capture passed 1 test and 4 assertions. The inset also improves this watch fixture, but neither fixture establishes parity. No additional runtime change was made.

### Message date trial

A paired Chromium capture tested a 10 px message date instead of the current 11 px, keeping all other rules unchanged. Rows improved numerically from 8.7592% to 8.6310%, and the selected subject/date band from 23.2457% to 23.0769%. The smaller date ends one pixel above the native baseline (local bright ink y114–120 versus native y115–121), while its horizontal ink still extends to x264 rather than the native x260. Its lower pixel count does not establish a better glyph match, and it would make an already small label less readable. The trial was rejected; accepted before/after remain 8.7592% → 8.7592% for rows. The focused capture passed 1 test and 4 assertions; no production CSS changed.

An isolated Chromium probe kept the selected date at 11 px, used the shipped Source Sans Pro font and compared a fixed 65 × 16 px crop at `(213,110)`. Tracking of 0, −0.25, −0.5 and −0.75 px yielded 229, 233, 170 and 217 mismatched pixels out of 1,040. The −0.5 px candidate improved that isolated crop from **22.0192% to 16.3462%** without shrinking the text. Initial mounted confirmation attempts timed out. A subsequent lightweight fixture mounted the actual Inbox React component with Blueprint, Gotham CSS, and the shipped font, without loading the workspace shell. On the same page, applying −0.5 px tracking moved the rightmost date ink from x265 to the reference's x260 in both rows. The selected date crop `(213,110,65,16)` improved **22.0192% → 17.6923%** (229 → 184 pixels); the unread crop `(213,175,65,16)` improved **26.6346% → 22.2115%** (277 → 231 pixels). The selected subject/date band improved **23.2457% → 22.1606%**, the two-row crop **10.3755% → 10.1671%**, and the full crop **7.2294% → 7.2167%**. These scores use a different harness from the workspace captures above. Font size, line height and state colors are unchanged. The workspace regression failed on normal tracking before the fix and passed afterward (1 test, 20 assertions). The retained change improves alignment but does not meet 2%.

## Round 25 component revalidation

Re-extracted the G-Cloud 14 page 9 figure at its native 1163 × 615 dimensions; the JPEG SHA-256 is still `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. The frame owner captured the existing compact-source-badge production fixture at 1163 × 647 with Chromium and a temporary `NetworkServiceInProcess` launch flag. The same local fixture and threshold 0.1 were used throughout. No component styling changed in this pass.

| Region | Before | After |
| --- | ---: | ---: |
| Badge and sender | 23.3489% | 23.3489% |
| Subject and date | 22.1606% | 22.1606% |
| Selected row | 9.1446% | 9.1446% |
| Two message rows | 8.5508% | 8.5508% |
| Full Inbox | 7.0688% | 7.0688% |

These are current-fixture measurements, not proof of parity: the source uses different alert content and a photo badge. The detail comparator's synthetic tests passed two tests and three assertions. An independent paired capture timed out on Chromium navigation at host load around 457; a subsequent slot-limited retry exceeded its 600-second outer budget. The frame owner's capture passed its focused test. No new screenshot supports open menus, dialogs, empty states or other alternate states, so their comparisons remain N/A → N/A. Video searches could not run because `yt-dlp` was absent; a public web search returned the known producer API, G-Cloud definition and unrelated Workshop example, not a new direct screenshot. The producer API page was reachable and still documents the distinct message formats below. A later exact-caption web search returned the same G-Cloud 14 definition; Global Inbox/object-feeds searches returned the producer API and unrelated examples, not a second consumer frame.

The combined detail, forced-color and comparator run passed 15 cases and 111 assertions, but its final compact-toolbar case timed out at 60 seconds. That unchanged case then passed separately with 15 assertions. This is not a green combined run.

### List actions glyph

An independent reread of the native figure isolated the closed List actions ellipsis at approximately x479–490, y16–18. A paired mounted Chromium capture at 1163 × 647 shifted only its SVG three pixels right and one pixel up, leaving the 24 px button and header geometry unchanged. At threshold 0.1 the fixed 26 × 20 crop at `(470,10)` improves **14.4231% → 8.2692%** (75 → 43 pixels); the 312 × 38 list header improves **4.9595% → 4.6896%**, and the full Inbox **7.0688% → 7.0643%**. The glyph remains above 2%, and the public image does not reveal the original SVG size. The mounted toolbar regression failed before the change and passes afterward (one test, 17 assertions). The frame owner confirmed the glyph-only change does not alter their registered header geometry.

### Settings glyph

The same native still places the settings cog ink at x165–177, y11–23; the local glyph spans x163–176, y12–25. Shifting only the SVG one pixel right and two pixels up preserves the header height, search layout and button hit target. In paired mounted captures, pixelmatch threshold 0.1 changes the fixed 34 × 26 crop at `(154,6)` **14.0271% → 8.4842%** (124 → 75 pixels), the 190 × 38 sidebar header **13.6427% → 12.9640%**, and full Inbox **7.0643% → 7.0574%**. The toolbar regression failed before and passes after (one test, 19 assertions). The icon shape and screenshot's JPEG edges still differ, so this is not a sub-2% match. Frame and states owners confirmed no overlapping edits.

### Archive glyph

The native Archive glyph has painted bounds x516–528, y11–23; the local Blueprint glyph is x516–527, y13–24 and has a different filled shape. Moving its SVG up two pixels leaves the button, action spacing and other icons unchanged. Paired mounted captures at threshold 0.1 change the 22 × 23 crop at `(511,7)` **27.0751% → 21.9368%** (137 → 111 pixels), the 660 × 38 action bar **9.5175% → 9.4139%**, and full Inbox **7.0574% → 7.0538%**. The mounted toolbar regression failed before and passes afterward (one test, 20 assertions). The shape remains different and all three crops remain above 2%.

### Star glyph

The native unstarred outline occupies x544–554, y12–22, while the local outline is x543–554, y14–24 with heavier contours. Shifting the Star SVG up two pixels changes the fixed 22 × 23 crop at `(538,7)` **16.2055% → 12.0553%**, the action bar **9.4139% → 9.3301%**, and full Inbox **7.0538% → 7.0509%**. The toolbar test failed before and passes afterward (one test, 21 assertions). The unpictured starred-state glyph is unchanged; the native and Blueprint outlines differ and the crop remains above 2%.

### Third toolbar glyph

The third native glyph paints at x570–582, y12–22; the local Mark as unread envelope occupies x570–581, y14–23. The still does not establish the native control's action or exact artwork. Shifting only the local SVG up two pixels changes the 22 × 23 crop at `(565,7)` **26.4822% → 23.3202%**, the action bar **9.3301% → 9.2663%**, and full Inbox **7.0509% → 7.0486%**. The regression failed before and passes afterward (one test, 22 assertions). Glyph shape still differs, and the crop remains above 2%.

### Preset category typography

The same unselected literals in the native still are narrower than the local 13 px text. High priority topics paints x20–106 in the reference versus x21–122 locally; Shared with me paints x20–90 versus x21–102. The width gap persists across multiple ink thresholds. Reducing only non-top preset views to 11 px improves the fixed High priority crop `(18,97,129,23)` **20.0539% → 15.5039%**, Shared crop `(18,125,129,23)` **14.6613% → 12.8750%**, all three category rows **9.0464% → 7.5108%**, and the full fixture **7.0486% → 7.0021%**. The regular All messages view, row heights and insets are unchanged. The compact-row regression failed before and passes afterward (one test, 21 assertions). JPEG glyph differences remain and none of these crops meets 2%.

### Filters label registration

In the same-literal native still, `Filters (0)` paints at x225–265, y49–58; locally it painted at x232–276, y48–58. Shifting only the button label left seven pixels and down one pixel preserves the funnel, 30 px toolbar and trigger hit area. Paired Chromium captures at threshold 0.1 change the fixed 68 × 21 label crop at `(222,43)` **22.8291% → 19.9580%**, the filter region **10.3395% → 9.0741%**, the complete 312 × 30 toolbar **8.4509% → 8.0128%**, and full Inbox **7.0021% → 6.9963%**. The mounted regression failed before and passes afterward (one test, 24 assertions), verifies the shifted label does not overlap the funnel, and opens the filter popover. The remaining text width and glyph differences still exceed 2%.

### Message list heading

The middle-pane `All messages` heading is the same literal in both captures. Its native ink spans x207–272, y12–24 versus local x206–284, y13–26. Reducing only the heading text from 15 to 13 px changes its 100 × 25 crop at `(198,7)` **20.5200% → 15.2000%**, the complete 312 × 38 list header **4.6896% → 3.5678%**, and full Inbox **6.9963% → 6.9777%**. Header height, padding, ellipsis and List actions stay unchanged. The mounted toolbar regression failed before and passes after (one test, 26 assertions). The heading and header still exceed 2%.

### Selected alert heading

Using a mounted object-watch fixture with the same visible heading as the still and History selected, native ink ends at x666 while the original 16 px local text reaches x692. A 14 px trial without line-height preservation improved the title crop but worsened the body. Keeping the original 20.5625 px line height prevents single-line reflow: the title crop `(512,48,228,25)` changes **23.7018% → 19.9123%**, the detail body **9.0744% → 9.0182%**, and full Inbox **7.3278% → 7.2979%**. This is a different object-watch fixture from the Workbench comparisons above. The title's measured single-line height and the History panel position stay unchanged; long titles continue to wrap. Mounted heading regression failed before and passes after (one test, five assertions); the long-title containment case separately passes one test and 13 assertions. The public heading and body remain above 2%.

### Watch tab typography

With History selected in both images, the same inactive `Properties` label paints 47 × 10 px in the native still versus 63 × 13 px at the local 14 px default. At 12 px it paints 49 × 10 px. A normalized, unscaled 72 × 20 binary glyph mask at red > 100 changes **17.9167% → 7.1528%** mismatch. At higher thresholds 11 px scored better, but the source JPEG does not establish an exact CSS size; 12 px retains more readable text. The different object card and tab inventory make the absolute strip positions incomparable.

The paired same-page 12 px injection measured the full body **9.0182% → 8.9859%** and Inbox **7.2979% → 7.2807%**, but Blueprint did not reposition its underline during the injected CSS change. Those two figures are diagnostics, not post-mount scores. The actual pre-mount 12 px change passes a mounted History indicator position and width check along with long-value containment (one test, 17 assertions); the 680 px reachable-tab regression failed before and passes after (one test, three assertions). The label mask remains above 2% and the native tab strip is not fully matched.

### Group chevron registration trial

An independent source review initially compared expanded chevrons at the same absolute y-coordinate, but those belonged to different feed groups, so its vertical offset was withdrawn. Several native chevrons span approximately x6–13 while local chevrons span x9–16. A horizontal-only `translateX(-3px)` trial on the same mounted fixture changes the 20 × 200 left strip at `(0,150)` **6.1750% → 6.2250%** and the enclosing 190 × 200 group area **14.2816% → 14.2868%**. Different group inventories still prevent a same-row comparison. The trial was rejected; no CSS changed, and accepted before/after are **6.1750% → 6.1750%** and **14.2816% → 14.2816%** respectively. The capture case passed one test and four assertions. These crops remain above 2%.

### Unread marker in forced colors

Chromium forced colors replaced the unread marker's blue background with the same `Canvas` color as the surrounding surface, making it invisible. The marker now uses the system `CanvasText` color only in forced-colors mode; its dimensions and normal-mode styling stay unchanged. An isolated Chromium regression failed before the fix and passed afterward, comparing the marker with the actual system canvas color as well as the read marker. A follow-up checks both light and dark forced-color palettes (one test, nine assertions). The source does not show forced colors, so this is a local accessibility fix, not a reference match: N/A → N/A. Pinned Biome reports one pre-existing unrelated specificity warning in `inbox.css`.

### Unread count pills in forced colors

Chromium removed the unread count pill's background boundary in forced colors. An inset 1 px `CanvasText` outline now keeps the pill distinct without changing its size or normal-mode paint. The focused regression failed on the missing outline before the patch and passed afterward in light and dark forced colors (1 test, 12 assertions). Neither public image shows this mode, so visual comparison is **N/A → N/A**.

### Stored watch History filter

The native History view shows a `Filter...` input and day-grouped entries. The local History now filters the recipient's actual stored alerts by title, transition, date, changed property and before/after value, and groups matching alerts by local day. Its count still reflects all stored alerts for the object, including archived ones. This is not a complete object audit: link and media association changes lack durable provenance, and current links cannot establish historical addition counts. No synthetic entries or inert tabs were added.

On a same-literal one-event fixture with History selected, the native detail-body crop changes **9.0182% → 9.3564%**, watch interior **10.0197% → 10.4349%**, and full Inbox **7.2979% → 7.4780%**. The reference has different object card geometry, tabs, photo and history records, so the added filter and grouping do not register at the reference's location. These are honest above-2% diagnostics, not a visual match. The mounted filter/group regression failed before and passes after (one test, 10 assertions); neighbouring watch tests pass three tests/34 assertions and the server-backed archive/link/deletion suite passes three tests/54 assertions. Biome reports an existing retry-effect dependency diagnostic in the unchanged Links code; removing it would break retry.

### History day labels

The first visible History group in the native still uses a slash-separated numeric date. OCR varies between `10/15/2022` and `10/18/2022` depending on the enlargement; the format is legible, but the day digits are not reliable. The group headings now use the user's numeric local date. Filtering accepts the date exactly as shown as well as the previous long date and time. The mounted History regression passed 13 assertions, including filtering three alerts down to the two sharing the displayed date. Correction to the initial History-icon reading: the crop `(512,262,140,38)` clipped the upper half of the search icon, making its remaining tail resemble a funnel. Re-examining the complete native ink at x517–529, y257–269 shows a magnifying glass; `search` is restored. The dark History input interior spans approximately x512–741 on scanline y253 of the native still, about 230 px rather than the entire detail pane. The field now caps at 230 px while shrinking with smaller panes. The mounted wide test failed at 1280 px before the cap and passed afterward at 230 px; the 200 px viewport containment and glyph/filtering checks passed in the same run (1 test, 15 assertions). The numeric date convention is supported independently of the partly legible day digits. The fixture's records and layout differ, so these corrections do not establish a registered History pixel score.

### History day heading typography

The first date label has eight rows of visible ink in the native image (green channel >110, y301–308). In a mounted History fixture the local `h3` date `3/1/2026` had 12 rows at the same threshold; at 12 px it has nine. Only the font size of day headings was changed. Their semantics and localized text are unchanged. The fixture uses a different date and backdrop, so this is an ink-height comparison, not a registered pixelmatch score. The mounted regression passed 16 assertions covering the font size, day labels, filtering and input width.

### History filter fill trial

The native field interior at `(575,256,145,15)` is `#1f2229`. A temporary mounted History fixture registered the input at `(511,251)` to compare Blueprint's default translucent fill with that opaque color. At pixelmatch threshold 0.1 the flat interior scored **0.0000% → 0.0000%**, and the full field crop `(511,251,230,24)` scored **7.8080% → 6.4855%** (431 → 358 pixels). The isolated fixture's default interior painted `#101317`, not the default composited over the production Inbox detail background, so the apparent gain is not a production improvement. No fill override was retained. The mounted diagnostic passed one test with 15 assertions. A second trial explicitly placed `#252a31` behind the registered InputGroup, reproducing the production detail background: the default interior became `#1e2329`, essentially the native fill. The field then measured **6.4130% → 6.4312%** (354 → 355 pixels) with the opaque override; the flat interior remained **0.0000% → 0.0000%**. Rejected the override on the corrected background too. The second mounted diagnostic passed one test with 15 assertions.

### Thumbnail integration check

The separately implemented object-watch thumbnail (`7efb82fd6`) is integrated upstream. In a detached composition with the current detail changes, all 13 Inbox detail cases and both thumbnail backend cases passed. The thumbnail browser case initially could not resolve the inherited Playwright module path; setting `PLAYWRIGHT_MODULE=playwright` for its isolated rerun passed all 17 assertions, including the 16 px image and the fallback icon for an alert without media. No source image was copied into the fixture. This verifies that real readable media can occupy the badge slot, not that the public photo, alert history or tab inventory match. No new reference pixel score is claimed for this composition.

## Round 26: All messages sidebar label

Re-extracted the native [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf) page 9, object 88. This is a still, so there is no timestamp. The JPEG hash matches round 25. No additional video was downloaded. The live local workspace on port 8933 returned its login page; the captures below use the Chromium production-bundle fixture without signing in.

At the same viewport and device scale as round 25, the top preset's bright label pixels (green channel >120) occupied x10–77, y46–58 locally versus x8–65, y48–57 in the reference. A 12 px font at an 8 px left inset matches the vertical bounds and left edge without reducing to the previously rejected 11 px size. The updated glyphs still extend to x73. The row height, count pill and hit target did not move. Pixelmatch threshold 0.1, registered to the unscaled 1163 × 615 Inbox:

| Region (x, y, width, height) | Before | After |
| --- | ---: | ---: |
| Label (4, 40, 112, 24) | 13.2813% | 11.2351% |
| Top preset (0, 38, 190, 28) | 10.2820% | 9.2481% |
| Entire fixture | 6.9632% | 6.9555% |

The same-page trial and the separately mounted production change both removed 55 differing pixels from the label crop. The compact-row regression and fresh capture passed together (2 tests, 27 assertions). The local Workbench rows and detail body differ from the pictured watch alert; these figures do not establish whole-screen parity. Open menus and dialogs still lack a direct source. The Foundry notification settings image shows delivery preferences, not an Inbox preset or a shared read flag; it is not a second reference for this label.

### Group by glyph

In the same G-Cloud 14 still, the Group by glyph has four equal horizontal strokes at x422–433, around y48, 51, 54 and 57. The local `group-objects` glyph enclosed two squares. Blueprint's 12 px `list` glyph supplies four strokes; positioning its SVG 3 px farther right aligns their left edge without moving the label, changing the button bounds or adding a caret.

At pixelmatch threshold 0.1 on the same native raster used by the frame audit, the glyph crop `(415,43,23,20)` improves **34.3478% → 8.0435%** (158 → 37 pixels), Group by `(392,38,110,30)` **13.7879% → 10.1212%**, and the full list toolbar **7.9915% → 6.6987%**. Changing only the icon without adjusting its position gave **19.3478%** in the glyph crop. The final production capture matches the same-page placement trial. Its full-Inbox difference is **6.9225%**. Isolating the glyph by restoring the original 23 × 20 crop in that capture gives **6.9394%** before; this excludes the separately changed sidebar preset. These full-image numbers use the frame owner's native PNG decode, not the decoder used for the preceding label comparison.

Both mounted production tests pass (34 assertions), including the painted slot's x position, size and gap from the label. Renewed object-watch and Group by screenshot searches found a service-definition mirror, not a second consumer image. The Group by menu is closed in the source, so its open-state visual comparison remains N/A.

### Sender and feed labels

The `From:` and `Feed:` labels provide a same-text comparison independent of sender, feed and date values. Reduced only the direct metadata terms to 12 px. This does not style terms inside the watched-object card. At pixelmatch threshold 0.1, the `From:` crop `(510,88,44,34)` improves **11.3636% → 8.4893%** and `Feed:` `(510,120,44,32)` **10.6534% → 9.3040%**. At green >115 the top of the local `Feed:` ink now agrees with the reference at y133 instead of y130, although its width and weight still differ. The entire metadata crop `(503,38,660,140)` changes **4.3874% → 4.3203%** and full Inbox **6.9387% → 6.9301%**. This isolates typography rather than repeating the earlier rejected grid-margin and row-gap changes. The mounted production capture is byte-identical to the same-page style trial; the regression passed one test with six assertions.

A follow-up same-page capture tested 11 px for only these two terms against the accepted 12 px. `From:` worsened **8.4893% → 9.4920%**, `Feed:` **9.3040% → 9.4460%**, and the whole fixture **6.9301% → 6.9324%**. The mounted capture passed one test with six assertions. Retained 12 px; no production change.

### Selected alert timestamp disclosure

The native date strip is too compressed to establish its exact format. The compact date stays unchanged; the selected alert now exposes its stored ISO timestamp on a `<time>` element and its localized date and time on hover. The focused Chromium regression passed one test with eight assertions. With the updated markup, the compact-badge fixture still measures **6.9301%** across the full Inbox. The public still has no hover disclosure, so that state is **N/A → N/A**.

### Geofence alert on the Secure Collaboration laptop

The [Secure Collaboration capabilities page](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/) embeds a second public [Inbox image](https://images.ctfassets.net/xrfr7uokpv1b/1ap4flzqSrE6DXdoSyCb7W/3ea79f091a03a0f0a14c8c8b82bdca48/inbox-lap-large.png), a 1745 × 1081 PNG (`4478cc4e73809ee7aee990ef4a6221836269ac72df1ba3c4fcba57679663a549`). It is a still with no timestamp. This updates the earlier source inventory: the object-watch still is not the only direct public image of Inbox.

The laptop shows a selected geofence alert. Below the sender and feed are a short message, a wide map, then a compact `Items` table with an `Event` column. It is not the History pane shown in the object-watch reference. The three-pane layout, blue row selection and compact unread indicators are visible, but the display is photographed in perspective and partly covered by a pointer. Straightening the display makes the table heading legible; it does not recover source pixels, original CSS sizes or the historical event data. There is no open Group by, filter, menu or dialog in this image.

Previously, `web/gotham/inbox.tsx` sent geofence events with an object straight to `InboxWatch`. It now adds a compact `Items` table above the existing property and history detail for an actual stored enter or exit event. The table reports one row using the selected crossing's object title and transition; it does not invent additional items. The enter, exit and object-watch containment cases pass in Chromium (3 tests, 21 assertions). At 680 × 480 the crossing cases also pass with a 360-character unbroken item title: the full value remains in the cell, the event stays in its column and the detail body has no horizontal overflow (2 tests, 8 assertions). The inline map and multi-item body remain missing: the stored crossing has object snapshots but not the pictured map snapshot or multi-item payload. Geofence body pixelmatch: **N/A → N/A** because there is no registered capture of the same alert. The new table uses local Inbox typography and spacing, not pixel sizes inferred from the skewed rendering.

### Object card preview

In G-Cloud 14 page 9, a portrait appears beside the watched object's properties as well as in the sender badge. The object card now shows the alert's existing, permission-checked thumbnail in a 52 × 64 px slot. An object without a thumbnail gets no empty slot; an image that becomes unavailable is removed. The message badge stays 16 × 16 px. The endpoint still serves a 32 px square, so this does not recover a full-resolution portrait. The server-backed thumbnail suite passed 3 tests with 46 assertions, including the card image URL and bounds, missing-media behavior and recipient isolation. A subsequent paired Chromium capture used the stored airport alert from the thumbnail regression. Set `INBOX_PREVIEW_CAPTURE_DIR` to an existing scratch directory and run the `inbox rows render` case to capture the same selected alert with and without the preview. At threshold 0.1 the fixed card-area crop `(511,172,430,192)` differed by **14.2708% without → 17.7398% with**, the detail body by **10.7030% → 11.5233%**, and the whole Inbox by **12.9974% → 13.4341%**. The fixture displays a solid-color test image, an airport identifier and Properties rather than the reference portrait and History. These are diagnostic differences, not evidence of closer pixel matching. The paired capture passed one test with 19 assertions. At the 680 × 480 desktop breakpoint, the extended server-backed regression checks that the preview stays inside its card and neither Properties nor History introduces horizontal overflow in the detail pane (one test, 23 assertions). No CSS change was needed. There is no public same-size capture, so compact preview pixelmatch remains N/A.

### Reproducing the round 26 component crops

`scripts/gotham/inbox-detail-diff.ts` now includes the top preset label, Group by glyph, From label, Feed label, watch-card area and detail-body crops reported above. The watch-card area covers `(511,172,430,192)` and the detail body `(503,38,660,577)`; both are fixed source coordinates, not bounds derived from the candidate. Synthetic boundary probes count two mismatches inside the card and seven in the overlapping body; pixels just past the card's right and bottom edges count only in the body. It still requires complete, unscaled 1163 × 615 RGBA images and uses pixelmatch threshold 0.1. Generate the candidate through the `INBOX_DETAIL_SCREENSHOT` hook on the compact-source-badge mounted test, then run `bun scripts/gotham/inbox-detail-diff.ts <reference.png> <candidate.png>`. Use the same JPEG decoder for both the before and after reference conversion: the frame-owner PNG and the ffmpeg conversion have slightly different edge pixels, as noted above. The expanded synthetic comparator passes two tests with three assertions, including bottom/right exclusion and overlapping metadata crops. Do not compare a 1163 × 647 full workspace screenshot directly; the hook captures only `.gx-ib`.

## Round 27: merged component revalidation

Re-fetched the government G-Cloud 14 PDF and extracted page 9 object 88 with PyMuPDF. Its unscaled JPEG is still 1163 × 615, SHA-256 `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. The Secure Collaboration laptop PNG also retains its recorded hash. Reopened the source, candidate, side-by-side, half-opacity overlay and pixelmatch difference. No new source-backed component adjustment was supported. The remaining differences include unlike source badges, sender/date strings, feed inventory and the missing pictured object History content. No CSS or JSX changed in this pass.

Fresh mounted production capture uses the existing compact-source-badge hook, Chromium at 1163 × 647, device scale 1, loaded fonts and the 1163 × 615 `.gx-ib` crop. The following registered comparisons use PyMuPDF's PNG decode and pixelmatch threshold 0.1. Before and after are identical because runtime is unchanged; these are not improvement claims relative to the different decoder/checkout used in round 26.

| Component crop | Before | After |
| --- | ---: | ---: |
| Badge and sender | 23.6208% | 23.6208% |
| Subject and date | 22.2088% | 22.2088% |
| Selected row | 9.1997% | 9.1997% |
| Message rows | 8.5600% | 8.5600% |
| All messages preset label | 11.0491% | 11.0491% |
| Group by glyph | 8.0435% | 8.0435% |
| From label | 8.4893% | 8.4893% |
| Feed label | 9.3040% | 9.3040% |
| Watch-card coordinates, occupied by unlike Workbench content | 9.7650% | 9.7650% |
| Detail body | 8.1700% | 8.1700% |
| Entire Inbox | 6.9137% (49,450 / 715,245) | 6.9137% |
| Geofence perspective view and every unpictured state in the surface inventory | N/A | N/A |

Started the real server on port 8933 against the isolated `fossantir_r27_ref_gotham_inbox_look_detail` database, authenticated only to localhost and created an assigned Workbench card through HTTP. Chromium selected that persisted alert and captured its detail, and an API read confirmed the saved title. The temporary live regression passed **1 test / 4 assertions**. Its single-row fixture differs from the mounted two-row fixture: full Inbox **6.8554%**, message rows **8.3196%**, selected row **9.1997%**, detail body **8.1700%**. This is a separate unchanged baseline, not a before/after improvement pair or the source's object-watch data.

Scoped verification through `slot.sh bun test --timeout 60000`: complete `gotham-inbox-detail.test.ts` **15 tests / 130 assertions**; History filter, forced-colors detail and comparator together **4 tests / 31 assertions**; independent capture **1 test / 8 assertions**. Every case completed below 60 seconds. The temporary live probe and all downloaded/captured media were removed, the owned server stopped by port and the private database dropped.

Renewed Inbox/object-watch demo and developer-deskside notification video searches yielded no additional identifiable Inbox consumer screen; no video was downloaded. Three further exact-label web searches (Inbox History Filter, Inbox Object watch, and the Gotham documentation scope) returned search-provider errors, so they establish no negative finding about public availability. The public producer API still documents `UNFORMATTED`, `PREFORMATTED` and `MARKDOWN`, without supplying a comparable consumer screenshot. Foundry notification styling and state remain separate and unchanged. Strict 1:1 is **not certified**: the pictured full crops remain above 2%, the source object/photo/history cannot be replayed from available evidence, the geofence map has no registered historical payload, and no public open-menu/dialog/focus/tooltip reference was found. Those are concrete evidence limits, not completed matches.

### Registered History field follow-up

Added the previously measured native History field `(511,251,230,24)` as `history-filter` in `scripts/gotham/inbox-detail-diff.ts`. This is a fixed source rectangle, not a candidate-derived bounding box. The synthetic probe checks the top-left and bottom-right pixels are included and all four immediately adjacent outside edges are excluded, while the larger detail-body crop still counts them. Comparator verification passes **3 tests / 5 assertions** through the limiter; pinned Biome checks both touched TypeScript files without changes. No rendering changed and no fresh same-state History capture is claimed: the corrected-background field-fill trial remains **6.4130% → 6.4312%**, rejected, with the original fill retained. This crop is only meaningful for a candidate with History actually mounted at the registered position, not the Workbench fixture used for the round-27 whole-frame baseline.

### Responsive watch-tab underline

An independent read-only audit found a local component defect unrelated to the missing source data: select Linked objects at 1163 × 647, then resize the same mounted Inbox to 680 × 647 without selecting a different tab. The tab wraps to the next row, but Blueprint caches the underline's previous offset. The production workspace regression reproduced **142 px** horizontal misalignment; the independent harness also observed the underline 34 px above the wrapped tab. The active tab and content remained Linked objects, so the underline pointed at the wrong control.

`InboxWatch` now observes its tab list and tab dimensions with `ResizeObserver`, refreshing the component when their layout changes so Blueprint recomputes its existing selection indicator. Cleanup disconnects the observer. It retains the actual Blueprint indicator, its 2 px paint, normal and forced-colors styling, all tab handlers and keyboard focus. The regression checks initial wide layout, wrapped narrow layout and return to wide without reselecting, asserting underline position/width/bottom edge, actual wrapping, selected state and retained focus. A follow-up records requests across that entire sequence and confirms exactly one link-definition fetch and one linked-object fetch, with no refetch caused by layout updates (**1 test / 19 assertions**; first limiter wait expired without a result, completed rerun passed). It failed before and passes after. The existing History indicator test now waits for real animation completion before measuring rather than sampling mid-transition; the first combined run exposed that timing assumption (**2 pass / 1 fail**) and the final complete detail run passes **16 tests / 148 assertions**. History/filter, watch placeholder and watch keyboard/retry neighbours pass **3 tests / 53 assertions** together. Pinned Biome leaves only the pre-existing Links `retry` hook diagnostic; the new observer hook introduces none.

The real-server thumbnail suite also passes **3 tests / 50 assertions**, including the watch preview and compact Properties/History containment. Pairwise merge checks against frame, states and flows are clean. A detached composition with the states owner's missing-object link correction passes the reflow regression and existing-object empty-links case together (**2 tests / 25 assertions**); the detached tree was removed without changing either branch.

Neither public image shows a resize sequence or the wrapped layout, so this correction is local component robustness with pixelmatch **N/A → N/A**, not a new source-parity claim. The default Workbench capture does not mount `InboxWatch`, so its registered round-27 baseline is unaffected. Public History remains above the documented residuals and is not certified 1:1.

A further fixed-viewport regression changes tab text size from 12 px to 16 px and back, checking indicator x/width, selection and focus without resizing the tab list. The existing observer passes **1 test / 8 assertions**. Removing only the per-tab observations in a temporary ablation makes it fail with **24 px** horizontal error, confirming that observing the list alone is insufficient. Production code was restored unchanged. This models text-metric reflow; it is not a delayed font-network test or a public visual comparison. Pinned Biome passes the test file.

### Reduced-motion watch selection

The underline still used Blueprint's 200 ms transform transition with `prefers-reduced-motion: reduce`. A mounted regression failed at `0.2s` versus expected `0s`. An Inbox-watch-only reduced-motion rule now removes that transition, retaining the normal 200 ms behavior when the preference is off. The normal/reduced/restored preference check and both adjacent underline geometry cases pass together (**3 tests / 38 assertions**). Pinned Biome reports only the pre-existing `.gx-ib-muted` specificity warning. The first verification command expired waiting for a test slot and produced no test result; the completed rerun is the result above.

An independent read-only review of the reflow observer found no runtime regression: it disconnects, observes dimensions unaffected by the absolutely positioned indicator and does not change fetch dependencies. Following its test feedback, geometry checks wait only for the indicator's animations rather than unrelated document animations. The states owner also verified a detached four-owner composition before the reduced-motion rule (**3 tests / 38 assertions**, submenu, empty-links and watch tests). Neither source shows a motion-preference or resize sequence, so preference-state pixelmatch remains **N/A → N/A** and no further product parity is asserted.

### Final combined detail verification

After the reflow, metric-change and reduced-motion work, the complete detail file, History filter, watch-value detail, forced-colors detail and native comparator pass together through the limiter: **24 tests / 206 assertions**, 89.39 seconds total, every case below 60 seconds. No runtime or public pixel-score change was made by this verification. The pictured source residuals and N/A inventory above remain the acceptance limits.

## Round 28: detail toolbar icon alignment

Re-extracted G-Cloud 14 page 9, object 88, at its native 1163 × 615. The embedded JPEG still hashes to `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. The Secure Collaboration laptop image is unchanged and shows a different alert at an angle, so it remains unsuitable for component registration. The renewed exact-label web search did not identify another consumer screenshot; the image query failed and bounded demo/object-watch, AIPCon/DevCon and developer-deskside searches produced no usable results during the searches. No new video was downloaded. The public Foundry template screenshot shows a notification preview and is not a Gotham Inbox reference. The public Gotham producer documentation confirms the body formats below but does not picture any rendered message.

The prior native alignment pass moved the Archive, Star and Mark as unread icons up 2 px. The CSS keyed off the resting labels, so toggling Star to Unstar or opening an archived message moved the replacement SVG down 2 px within the same button. The same offset now applies to Move to inbox and Unstar. Button bounds, the primary action, other icons and handlers are unchanged. A scoped Chromium regression using the production stylesheet and representative Blueprint button markup failed at **5 px** before and passed at **3 px** after. That case and the comparator passed together (**4 tests / 21 assertions**) through `slot.sh`. A separate Chromium probe mounted the actual Inbox component, clicked Star and opened the archived alert, and measured **3 px** for all five triage variants. Neither public still shows these toggled actions, so their product pixelmatch is **N/A → N/A**.

The full-workspace hook (`shows a compact source badge`, `d8e82eca...`, `16.16 s` / `79.73 s` via `slot.sh`, 1 test / 8 assertions) also produced paired before/after captures with and without restoring `grid-template-columns: 40px minmax(0, 1fr)` via `INBOX_DETAIL_CSS` (`0 / 715,245` delta, byte-identical). Comparing that full-workspace capture against FFmpeg's unscaled decode of native object 88 (`3b6884d2...`, threshold 0.1) reproduces the registered round-26 baseline exactly:

| Registered component crop (full-workspace bundle) | Before | After |
| --- | ---: | ---: |
| Badge and sender | 23.3489% | 23.3489% |
| Subject and date | 22.1606% | 22.1606% |
| Selected row | 9.1446% | 9.1446% |
| Message rows | 8.5508% | 8.5508% |
| All messages preset label | 11.2351% | 11.2351% |
| Group by glyph | 8.2609% | 8.2609% |
| From label | 8.4893% | 8.4893% |
| Feed label | 9.3040% | 9.3040% |
| Watch-card coordinates occupied by unrelated content | 9.7880% | 9.7880% |
| Detail body | 8.1921% | 8.1921% |
| Entire Inbox | 6.9301% (49,567 / 715,245) | 6.9301% (49,567 / 715,245) |

The earlier standalone `<Inbox />` probe differed slightly on `message-rows` (`9.9748%`) and `full-inbox` (`7.0170%`, 50,189 / 715,245) because it omitted the workspace shell. The History field is not mounted in this Workbench fixture, so no History field score is reported.

The isolated live server on port 8933 returned a login redirect. No credentials were used; the standalone probe intercepted its fixture responses. The full workspace capture and toolbar regression timed out under host contention, and the forced-colors rerun also timed out. The successful scoped run does not replace those tests. Biome reported only the existing `.gx-ib-muted` specificity warning in changed files. The frame owner's chrome-only metric excludes glyphs and control interiors and does not certify this aspect. A same-data object-watch capture with the source photo and history, an unskewed geofence capture with its map and item data, and references for open states are still needed for strict parity.

### Detail metadata label column

The flows branch's external-producer renderer (`7da43e438f`) adds a `Markings:` row inside `.gx-ib-body > dl`. Because `.gx-ib-body dl` hardcoded `grid-template-columns: 40px minmax(0, 1fr)`, the 12 px Source Sans Pro `Markings:` label measured **50 px** wide and overflowed across the 8 px gap into its value column. Changing the first track to `minmax(40px, max-content)` keeps `From:` and `Feed:` at **40 px** with the same 8 px gap (no change to the default Workbench or object-watch layout) while letting longer terms fit without overlapping their values and keeping narrow 200 px detail bodies free of horizontal overflow (`add65eafa4`). A bundled-font Chromium regression (`server/test/gotham-inbox-detail-meta.test.ts`) failed before (`Expected: <= 40, Received: 50`, 2 assertions) and passed after alongside the triage-icon and comparator suites (**5 tests / 26 assertions**, 159.85 s through `slot.sh`). Biome reported 0 errors on the new test and only the pre-existing `.gx-ib-muted` warning on `inbox.css`. Pairwise `git merge-tree` against `r28/ref-gotham-inbox-look-frame`, `r28/ref-gotham-inbox-look-states` and `r28/ref-gotham-inbox-flows` passed with 0 conflicts. Neither public still shows a `Markings:` row, so product pixelmatch for this row is **N/A → N/A**.

### Watch property-change table headers

`.gx-ib-watch-changes` had no `text-align` rule on `th`, so Chromium's user-agent stylesheet centered the `Property`, `Before` and `After` column headers and every row's property name over left-aligned `<del>` and `<ins>` value cells, unlike the adjacent `.gx-ib-crossing` table. Adding `text-align: start` on `.gx-ib-watch-changes th` (`d3dddcb0b0`) aligns both column and row headers with their value cells without changing table sizing, whitespace preservation or default resting paint. The bundled-font Chromium regression (`server/test/gotham-inbox-detail-meta.test.ts`) failed before (`Received: ["center", "center", "center", "center"]`, 1 pass / 1 fail / 6 assertions) and passed after alongside the triage-icon and comparator suites (**6 tests / 29 assertions**, 157.12 s through `slot.sh`). Biome reported 0 errors on the test and only the pre-existing `.gx-ib-muted` warning on `inbox.css`. Pairwise `git merge-tree` against `r28/ref-gotham-inbox-look-frame`, `r28/ref-gotham-inbox-look-states` and `r28/ref-gotham-inbox-flows` passed with 0 conflicts. The G-Cloud 14 still shows the History tab rather than this three-column Properties diff table, so product pixelmatch is **N/A → N/A**.

### Composed external-producer and forced-colors verification

Composed `HEAD` with `r28/ref-gotham-inbox-flows` (`7da43e438f` external producer messages and `Markings:` metadata row) in a temporary archive via `git merge-tree --write-tree` with zero conflicts. Running `gotham-inbox-detail-meta.test.ts`, `gotham-inbox-triage-icons.test.ts`, `gotham-inbox-history-filter.test.ts` and `scripts/gotham/inbox-detail-diff.test.ts` together through `slot.sh` passed **7 tests / 45 assertions** in 16.54 s; the temporary archive was removed afterward. In separate root-preload runs through `slot.sh`, `server/test/gotham-inbox-forced-detail.test.ts` passed (`72.87 s`) and `server/test/gotham-inbox-detail.test.ts` (`shows a compact source badge and aligned date in selected message details`) passed **1 test / 8 assertions** (`16.16 s`, full workspace bundle); paired captures with and without restoring `grid-template-columns: 40px minmax(0, 1fr)` via `INBOX_DETAIL_CSS` produced byte-identical PNGs (`d8e82eca...`, `0 / 715,245` across all 12 registered crops), confirming zero resting-state pixel delta. Multi-case runs of `gotham-inbox-detail.test.ts` continued hitting host-contention timeouts and are not claimed green. Pairwise `git merge-tree --write-tree` checks against the final `r28/ref-gotham-inbox-look-frame`, `r28/ref-gotham-inbox-look-states` and `r28/ref-gotham-inbox-flows` heads all succeeded with zero conflicts.

## Foundry notifications relationship

Gotham Inbox (`/workspace/inboxApp`, `web/gotham/inbox.tsx`) aggregates Gotham Chat mentions and direct messages, assigned Workbench cards, shared Gotham artifacts, and immutable subscription alerts, persisting per-user `read`, `starred` and `archived` flags in `/gotham/api/v1/notifications`. pltcorp Foundry Notifications (`/workspace/notifications`, backed by `server/services/notifications.ts` and `/graphql-gateway/api/bulk`) serves the unmodified Foundry client shell and bell popover for Automate effects, Data Health checks, Approvals, Builds and resource shares. The local implementations do not share a feed or read state. The public material does not establish a bridge between them, so no cross-product backend or styling changes were made.

The public Gotham producer API provides an explicit, separate rendering contract for externally pushed messages: `UNFORMATTED` renders a simple string without added formatting, `PREFORMATTED` maintains whitespace and uses a monospace font, and `MARKDOWN` applies Markdown rendering. The caller must belong to the external Inbox producer group. These rules belong to a future producer-message renderer; existing subscription property snapshots are not producer message bodies, so changing their font or interpreting their text as Markdown would be unsupported. The API page supplies no screenshot of any of these body variants, leaving their exact sizes, spacing, colours and open states N/A before and after.
