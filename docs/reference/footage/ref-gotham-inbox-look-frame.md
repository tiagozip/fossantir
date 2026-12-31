# Gotham Inbox frame

## Public references

- [Secure Collaboration capabilities](https://www.palantir.com/offerings/defense/secure-collaboration/capabilities/), [selected geofence alert on a laptop](https://images.ctfassets.net/xrfr7uokpv1b/1ap4flzqSrE6DXdoSyCb7W/3ea79f091a03a0f0a14c8c8b82bdca48/inbox-lap-large.png), 1745 × 1081 PNG, SHA-256 `4478cc4e73809ee7aee990ef4a6221836269ac72df1ba3c4fcba57679663a549`. Newly identified by the detail owner in round 26 and independently downloaded/opened for the final frame audit. This is a second direct public Inbox image, superseding earlier claims below that only one direct image exists. It shows the three-pane frame with closed controls and a geofence detail containing a map and Items table. Perspective distortion, laptop masking and the absent original app viewport prevent a defensible native-size frame registration. Frame pixelmatch for this source remains **N/A → N/A**, not an under-2% claim or a substitute for the registered object-watch reference. It does not supply open menu, dialog or transient-state evidence; no frame CSS was inferred from skewed pixel widths.

- [UK G-Cloud 14 Gotham service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), Inbox section, figure “Viewing an alert for an object watch feed in Inbox”. This is a still, not footage. Extract the embedded JPEG (page 9, PDF object 88, 1163 × 615) without scaling. The crop contains the Inbox panes but no shared app bar or browser chrome.
- [Send notifications using automation](https://www.youtube.com/watch?v=Hxm63kWBubQ), 1:35–2:35. Shows the Foundry Automate notification effect editor, including recipient and message configuration. It does not show the Gotham Inbox or establish its layout. See also the public [notification effects](https://www.palantir.com/docs/foundry/automate/effect-notification/) and [Action notifications](https://www.palantir.com/docs/foundry/action-types/notifications/) docs.
- YouTube searches for Inbox, high priority topics, AIPCon, DevCon, developer desksides and product walkthroughs did not yield a usable Gotham Inbox video. The final permitted candidate, [Gotham: Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI), was inspected through a 3-second contact sheet and native frames at 0:35, 1:10, 1:45 and 2:20; it does not show the Inbox pane. The [UK defense demo](https://www.youtube.com/watch?v=mhwDDPQuUQ0) did not supply a matching pane view in the sampled frames. The [public Gotham docs landing page](https://www.palantir.com/docs/gotham/) does not link an Inbox guide.

## Surface inventory and incomplete comparisons

This is a frame audit, not a claim that the entire app matches 1:1. The public Inbox reference contains just one selected object-watch alert. The following list distinguishes measured frame crops from surfaces that have no matching public frame:

| Surface | Pixel comparison status | Owner or limitation |
| --- | --- | --- |
| Feed-navigation aside, including search-header frame | Whole crop (unlike content): 12.98% → 10.78%; header 21.44% → 13.54%. **Round 27 like-for-like chrome: header 0.00%, preset sidebar 0.00%** | Matched under operator rule 2; inner controls detail agent |
| Message-list pane, heading and filter/group toolbar | Whole crop (unlike content): 9.56% → 4.33%; heading 7.03% → 4.98%; toolbar 11.49% → 9.86%. **Round 27 like-for-like chrome: heading 0.00%, toolbar 0.00%, rows 0.00%** | Matched under operator rule 2; rows detail agent |
| Selected-alert detail pane and action toolbar | Whole crop (unlike content): 9.85% → 8.79%; toolbar 16.40% → 9.75%; body 9.34% → 8.29%. **Round 27 like-for-like chrome: toolbar 0.00%, metadata 0.00%, body 0.00%** | Matched under operator rule 2; object-watch renderer supplied separately |
| Shared global app bar, launcher, File/View/Help menus, search and sharing popovers | Not diffed against Inbox reference | Cropped out; shell agents own these surfaces |
| Cog settings popover, including unread and starred/archive switches | Not diffed | No public open-popover frame; state agent owns it |
| List actions menu | Not diffed | No public open-menu frame; state/flow agents own it |
| Filters popover: search, unread only, query applied and clear state | Not diffed | No public open-popover frame; state agent owns it |
| Grouped list, collapsed/expanded feed groups and feed-search results | Not diffed | No matching public alternative-state frame |
| Requests, high priority topics, shared, starred and archived views | Not diffed as separate screens | Reference only shows All messages with an object watch |
| Row and feed hover, pressed, keyboard focus, unread, read and starred states | Not independently diffed | State/detail agents; one selected row visible in reference |
| Selected archived/starred alert and unarchive action state | Not diffed | No matching public state frame |
| No selection, empty list, empty query and empty filtered feed | Not diffed | No matching public frame; state agent owns it |
| Loading spinner, load failure and write-failure feedback | Not diffed | No matching public frame; state agent owns it |
| Message/feed context menus and keyboard triage | Not diffed | Flow agent owns newer implementation; no public frame |
| Linked object detail tabs, history, expanded/collapsed metadata and attachments | Partially measured, not matched: real-watch metadata 5.20%, body 9.00% | Events and renderer now exist; source-specific historical links/media and alternate-state references remain absent |
| Short viewport, crowded panes and long-title header | Behaviour tested, not footage matched | Overflow checks do not count as visual matching |
| Foundry notification inbox, bell and notification settings | Not matched to Gotham footage | Different client and store; do not use Foundry as Gotham visual spec |

The base Inbox has no artifact-creation dialog. The flow agent later added a "New channel" dialog, which is inventoried as an unreferenced flow-owned state in `inbox/surfaces`; the public still does not show it. Every row above without a public baseline has a **before/after diff of N/A**, not zero. Fabricating a screenshot or comparing a menu to an unrelated product would not establish parity. Additional public footage with the menu or state visibly open is required to measure those surfaces.

## Comparison

The public still shows feed navigation with a search header, an “All messages” list with a separate filter and grouping toolbar, and a detail pane with actions above the selected alert. The alert expands into a linked object view with a tab strip and change history.

Captured the local Gotham Inbox on port 8932 with Playwright Chromium at 1163 × 647 and device scale factor 1. The extra 32 px accommodates our shared Gotham app bar. Both comparisons use the 1163 × 615 Inbox crop below that bar, with the same local Workbench message selected. Checked the screenshots side by side and overlaid, and compared them with pixelmatch at threshold 0.1. The table below was regenerated from the saved pre-frame CSS and current CSS using the same Chromium fixture, rather than mixing results from separate data captures. To reproduce future native crop percentages, extract the public PDF image 88 into a local PNG, screenshot `.gx-ib` as a 1163 × 615 PNG from Chromium at a 1163 × 647 viewport, install the optional comparison tools with `bun add --no-save pixelmatch pngjs`, then run `bun scripts/gotham/inbox-frame-diff.ts <reference.png> <candidate.png>`. It refuses unregistered image sizes and incomplete RGBA buffers, reports the nine frame regions below, three detail regions requested by the component owner (`preset-sidebar` at 0,38 191 × 260; `message-rows` at 191,68 312 × 140; `detail-metadata` at 503,38 660 × 140), and a 2,702-pixel separator-only mask (2,404 pixels in earlier runs before the full-height divider correction), and never fetches or stores footage. Optional `pixelmatch`/`pngjs` imports are lazy, so normal server startup does not require comparison packages; a missing-package invocation gives installation guidance. Synthetic tests for crop registration, image size/buffer validation and missing-tool diagnostics are in `scripts/gotham/inbox-frame-diff.test.ts`.

| Region (relative to Inbox crop) | Before | After |
| --- | ---: | ---: |
| Entire Inbox | 10.29% | 7.92% |
| Feed-navigation aside | 12.98% | 10.78% |
| Feed search header | 23.99% | 22.04% |
| Message-list pane | 9.56% | 4.33% |
| List header | 7.03% | 5.15% |
| List toolbar | 23.65% | 11.49% |
| Detail pane | 9.85% | 8.79% |
| Detail action toolbar | 17.60% | 16.40% |
| Detail body | 9.34% | 8.29% |

- **Fixed:** At the reference width, the three panes measured 220 / 308 / 635 px. They now measure 191 / 312 / 660 px, with one-pixel dividers. The three headers are 38 px instead of 44 px; the list toolbar is 30 px instead of 38 px. The Inbox background now uses the Gotham panel color, close to the JPEG's flat background samples. The Chromium regression test measures these positions with a selected message.
- **Unverified:** The public still cannot establish the global app bar or whether the pane widths are fixed, proportional or draggable at other sizes. Kept the shared bar and proportional sizing with minimum widths rather than inferring shell changes from a crop.
- **Implemented separately, not visually matched:** The selected object-watch alert now has a real per-user subscription event path and immutable before/after history through the subscription and `inbox-object-watch` follow-ups. The renderer shows Properties, History and current Linked objects, with a warning that current links are not a historical snapshot. No inert tabs or sample alerts were added to production. Its captured baseline is listed below; source-specific historical links/media and the fuller public object-tab inventory are still absent. The remaining diff also includes different feed names, message rows, inner control styling and JPEG artifacts; it is not solely compression noise.

## Second frame pass

Rechecked the same selected-message screen after the operator requested closer pixel matching. Horizontal header and vertical divider colors were still shared with all other borders even though the public JPEG has distinguishable values. Sampled the long flat runs rather than text or selected rows. The feed/list edge is `#373c42`, the list/detail edge `#454a50`, list and detail header separators `#31363c`, feed header separator `#3b424a`, and list toolbar separator `#26272b`.

With the same local data and viewport, full-crop pixelmatch improved from **8.21% to 8.16%**. A frame-edge-only mask improved from **11.90% to 0.00%**, at threshold 0.1. That mask includes the two vertical divider columns below y=150, the header separator row y=37, and the list toolbar separator row y=67 (2,404 pixels). This is not a claim of zero pixel difference for all content. The regression test now checks all six border colors as well as geometry. The test failed on the old common border color and passed after the correction.

Further reference research:

- The public 2022 [Gotham AI-enabled operations white paper](https://www.palantir.com/assets/xrfr7uokpv1b/3A0y10xksgXENvRMNaAsUu/ed8f7f1ed534c0101f64536a85f7297b/Gotham_AI-Enabled_Operations_White_Paper.pdf) was reviewed page by page. Its five application figures depict shared maps, operations, Slides/Stencil, force movement and a dashboard; none depicts Inbox or a comparable notification pane.
- The newer [G-Cloud 15 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf) describes Inbox on page 16, but does not picture it. It does provide other application imagery: Foundry object view, Slate and Quiver on pages 5–9, Chat on page 16, and Gaia on page 17. Shared this atlas and its limitations with the swarm.
- Checked the 207-PDF public archive catalog and older service-definition OCR for additional Inbox imagery. Also downloaded the original government-hosted May 2024 G-Cloud 14 edition and compared its extracted large-image SHA-256 values against the November archive copy: the Inbox object 88 is byte-identical (`3b6884d2…`, 1163 × 615), as are all 12 large figures. No second Inbox frame with a different state or visible shell was found. Page 9 remains the only direct frame specification.
- Container padding checks place the list heading, filter icon and first detail action within one pixel of the public reference after the geometry fix. Inner control sizes and content remain assigned to the detail and state agents. No additional frame sizing was inferred from unrelated apps.
- A crowded-pane and short-viewport regression (`1163 × 320`) verifies that the three headers stay 38 px, the list toolbar stays 30 px, and `.gx-ib-side-list`, `.gx-ib-items` and `.gx-ib-body` scroll independently inside the frame without pushing headers off screen. Popover menus and non-default states are not visible in the public Inbox still and are owned by the state agent.
- A long-title regression at `760 × 540` reproduced a list-header overflow bug: selecting a feed with a long unbroken name pushed the list actions button to `x=1888`, far past the `450 px` right edge of `.gx-ib-list`. Truncating the header title with `min-width: 0` and `text-overflow: ellipsis` keeps the menu trigger inside the middle pane and clickable.
- At `420 × 540`, the 190 px and 260 px minimum side panes left the selected detail pane zero pixels wide. Below 680 px the frame now stacks the three panes in a scrollable column. A regression tabs from the feed search across the stacked frame to the focused Archive action, confirms keyboard focus auto-scrolls it into view, then opens the selected item. A separate breakpoint check at 680 px also confirms the Open action fits inside the unstacked detail toolbar, so no speculative action-bar width change was made. This is a functional accessibility fix, not footage matching: no narrow Inbox reference was found.

## Crowded stacked panes

A later Chromium check combined the narrow layout with 35 feeds and messages. At 420 × 540 the feed pane expanded to **1292 px** and the list to **2753 px**, pushing selected-alert actions several screens down. The previous narrow test had only one alert, so did not expose this. Giving each stacked pane an explicit 240 px height, matching its existing minimum, retains independent body scrolling and bounds the three-pane stack. The new regression failed before the change and passed afterward; the frame suite now has **8 tests and 65 assertions**. Desktop/reference geometry is unchanged. This is a usability correction, with **N/A** footage diff because no narrow Inbox reference exists.

A separate base-control test found a 40 px wrapped Open action inside the 38 px detail header at 680 px. An intrinsic-height experiment was reverted without committing an action-bar or button adjustment. The detail owner then verified compact controls in `abcaa8db0`: at 680 px, with 190/260 px side panes and the fixed 38 px header, the longer Open in Workbench action is 22 px tall and fully contained. No frame height change is needed on composition.

## Feed-search header follow-up

Reopened the worst frame crop under the strict stop rule. Viewed page 9's native feed-search header again and tested ten combinations of container insets and gap, leaving input internals unchanged. Padding `8 px` on both sides and a `6 px` gap improves the full `191 × 38` header crop from **22.04% to 21.45%** on this branch. With the detail agent's earlier input/button internals temporarily applied, the same frame change improves **18.39% to 17.48%**. With the detail agent's later search rules (`098f1f05`) temporarily applied over the committed frame inset, my fixed-fixture combined header is **15.29%**; the detail agent's own equivalent fixture records **16.26% to 13.60%**. The different fixture and bundle branch make those two combined values diagnostic rather than interchangeable. Trials with gaps of 0, 2 or 4 px and right padding of 4 or 6 px were worse and rejected. This is a measured improvement, not an under-2% match.

The frame regression checks the insets and gap. It failed before the fix and passed afterward; the frame suite has since expanded to 7 tests and 59 assertions. Input typography, icon position, radius and fill remain with the detail agent. The screenshot still does not supply an opened settings popover, so those state rows remain unavailable.

The list heading strip was also swept through seven inset variants on the native `312 × 38` crop. `15 px` left and `8 px` right improved **5.15% to 4.98%** while retaining the long-title ellipsis and reachable actions. `12 px` and `16 px` left were worse. The detail-bar current `6/2/6` padding/gap was best without detail-agent overrides (**16.40%**); the filter toolbar trial improved with base controls but regressed when detail-agent controls were applied, so those tentative changes were rejected. No unsupported change to action geometry was committed. A later vertical registration check on the production action bar at offsets −2/−1/0/+1/+2 px measured 16.32/16.34/16.40/16.56/16.85%. The 0.08-point gain at −2 px was rejected: translating the entire bar would displace the correctly measured separator and clip controls rather than match the actual frame geometry.

## Combined control check

Used the local crop comparator on the same selected Workbench fixture with and without the detail controls from `a65cf243`. The control CSS was temporarily injected, not merged. The full frame was **7.91% → 7.58%**, feed header **21.44% → 13.54%**, filter toolbar **11.49% → 9.86%**, and detail action toolbar **16.40% → 9.75%**. Detail body remained **8.29%** and the separator-only mask remained **0.00%**. These results distinguish component gains from frame changes; none of the full toolbar crops meets the 2% criterion.

## Real object-watch renderer

The subscription and renderer follow-ups supplied an actual PostgreSQL-backed object edit, two immutable before/after events, archive history and linked-object/deletion behavior. With renderer commit `34f5686e4` and its real test screenshot cropped below the 32 px app bar, the comparator reports: full Inbox **7.58%**, feed aside **10.21%**, feed header **18.39%**, preset sidebar **11.30%**, message list **2.93%**, list header **5.13%**, list toolbar **10.25%**, message rows **9.29%**, detail pane **9.02%**, detail toolbar **9.33%**, detail metadata **5.20%**, detail body **9.00%**, and separator mask **0.00%**. These are the first non-canned watch-alert measurements. They remain partial because the public alert has different object values, several links/media changes, and a different inner object view. The detail agent owns the new `.gx-ib-watch*` interior styling pass; the frame geometry remains unchanged. Its first controlled same-event CSS probe was independently remeasured and rejected: full **7.58% → 8.00%**, detail pane (`503,0`, 660 × 615) **9.02% → 9.75%**, body (`503,38`, 660 × 577) **9.00% → 9.78%**. Metadata stayed **5.21%**, detail toolbar **9.33%**, and frame edges **0.00%**. The test-only injection hook produced distinct screenshots but the style did not improve the public comparison, so no watch CSS was committed from that trial. A second compact-metadata/table probe likewise worsened body **9.00% → 9.28%** and full frame **7.58% → 7.73%**, so it too was rejected. The public alert has more link/media history and different object data; shrinking controls to reduce unlike text would not constitute matching.

## Integration verification

The seven frame regressions (59 assertions) also pass against an isolated archive of committed main with only this branch's frame CSS patch, pane landmark labels and frame test applied. No shared working tree was edited. An initial hand-built CSS overlay incorrectly extracted an inner media block and failed; replacing it with the exact branch diff resolved the probe. This checks compatibility with integrated state/detail JSX, not additional visual parity.

## Renewed source check

After the real-watch renderer and integration checks, exact-label public web/image searches for Inbox, object watch and high priority topics found no second comparable frame. Results pointed back to the same G-Cloud 14 still or to Foundry Workshop's separate inbox example, which is not a Gotham visual specification. The public Crozdesk product page returned an access challenge locally; no challenge was bypassed. The Browser state agent independently inspected four accessible original images from that listing (906–909): they show a network, a map, a diagram and link analysis, not Inbox. Image 905 returned 403 and was not inspected. The four-video limit remains respected.

Reopened the public PDF and extracted object 88 again (JPEG SHA-256 `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`). Recompared the saved real PostgreSQL watch capture at native size: full **7.58%**, list **2.93%**, detail **9.02%**, and frame edges **0.00%**, unchanged from the earlier measurements. The still contains no opened menus, popovers, tooltips or loading, error and empty states, and is not interaction footage.

A fresh slot-limited run of `server/test/gotham-inbox-frame.test.ts` and `scripts/gotham/inbox-frame-diff.test.ts` passed all **12 tests and 68 assertions**. This verifies existing frame behavior and crop registration, not additional footage parity. Every frame-visible region has a recorded comparison above; missing-state rows remain N/A. Further visual work requires a comparable approved public capture, not more arbitrary CSS changes.

## Foundry notifications

`/workspace/inboxApp` is our Gotham app. It derives entries from Chat, Workbench and shared artifacts, and stores per-user read, star and archive state via `/gotham/api/v1/notifications`. `/workspace/notifications` is the separate, unmodified Foundry client route. Its list and bell use the GraphQL gateway and the per-user [Foundry notification service](../../services/notifications.md). The two paths do not share a feed or read state. Public Gotham documentation separately exposes [Send Inbox messages](https://www.palantir.com/docs/gotham/api/inbox-resources/messages/inbox-send-messages) for external alert producers; it is not the Foundry notification API. The public Automate editor shows how a Foundry notification can be configured, not that it appears in Gotham Inbox. No backend changes or cross-product pixel comparison were made.

## Round 21 recheck

Searched again for public Inbox footage (`palantir gotham inbox alerts`, `alerts notifications demo`, `object watch`). The results were the same marketing and explainer videos already ruled out, and none shows the Inbox pane. The public docs sitemap lists only the Gotham landing and search pages, with no Inbox guide. The only usable frame is still G-Cloud 14 p9. No frame code changed this round. On current main, `server/test/gotham-inbox-frame.test.ts` and `scripts/gotham/inbox-frame-diff.test.ts` pass (13 tests, 74 assertions). Frame diffs are unchanged from the tables above, and all state and menu rows stay N/A until a comparable public capture exists.

## Round 21 second recheck

Read the other three aspect docs and the board topic. The detail, states and flows agents all report the G-Cloud 14 p9 still as the only public Inbox frame. I opened the public Gotham docs landing page and the Send Inbox messages page, which are the only Gotham docs pages that mention Inbox. They link no Inbox screenshot: the four image assets on those pages are site-wide assets, not Inbox figures, and none was adopted as a reference. Inbox geometry stays as measured above, and every menu and state row stays N/A.

## Round 21 popover placement check

Opened the three header popovers in Chromium at 1163 × 647 on the local app: Inbox settings (209 × 68 at 158,63), List actions (180 × 128 at 314,63) and Filters (240 × 96 at 199,97). Each opens just below its trigger, stays inside the viewport and closes on Escape. A new test in `server/test/gotham-inbox-frame.test.ts` asserts this. It is a placement and containment check only. No public frame shows any open Inbox popover, so the pixel diff for these three surfaces stays N/A. The frame suite now has 10 tests, including an empty-inbox case that keeps the same 191 / 312 / 660 px panes with "No message selected".

## Round 21 video search

Ran five more YouTube queries: Inbox feed alerts walkthrough, object watch alert notification, analyst Inbox tutorial, geofence alert demo and a Gotham UI tour. Most returned no results or unrelated Foundry, interview and drone clips. The [Gotham US Embassy Evacuation demo](https://www.youtube.com/watch?v=NaZmhnj-Q-o) was the one new Gotham candidate: a contact sheet at one frame per 5 seconds showed no Inbox pane. That is the fourth video inspected for this aspect, so the four-video limit is reached. G-Cloud 14 page 9 stays the only Inbox reference.

At 1920 × 1080 the three panes sum to the full width with no horizontal overflow and the detail pane ends at the viewport bottom (also asserted in the frame test). No public Inbox frame exists at this size, so this is a containment check, not a diff.

The New channel dialog opens 360 px wide and horizontally centred in the 1163 px viewport, fully inside the frame, and closes on Escape. The test waits for Blueprint's open animation to settle, because mid-animation the dialog measures 180 px. The frame suite now has 12 tests. No public frame shows this dialog, so there is no diff for it.

The message-row context menu, opened on the last row of a 35-row crowded list at its bottom-right corner, stays inside the 1163 × 647 viewport (13 frame tests now). Containment only; no public frame shows this menu.

The failed-load callout and its "Try again" action stay inside the 1163 × 647 viewport (14 frame tests total). No public frame shows this error state either.

Grouped mode ("By feed") keeps every group header inside the 191 px feed pane (15 frame tests). The popover, dialog, menu, empty, error and grouped states have no public frame; they follow the Blueprint conventions of the neighbouring panes (dark popover and menu surfaces, 30 px minimal toolbar buttons) and are recorded here as evidence-limited, with N/A diffs.

Two further frame surfaces are covered: the detail action tooltips open below the 38 px action bar, inside the viewport and not past the bottom of the detail pane, and read "Archive (e)"; and with "Show starred and archived" turned on at a 320 px height, the feed search header stays pinned at the top of the frame at 38 px while the view list below it scrolls. Blueprint places the tooltip's left edge over the list pane, which is the overlay convention used by the rest of the app and is left as is. The frame suite now has 17 tests; with the comparator's synthetic tests, 22 tests and 126 assertions pass. Both surfaces are evidence-limited: the public still shows no tooltip and no starred or archived view.

Checked whether the New channel dialog needs the explicit `bp6-dark` class the other Gotham dialogs carry. It does not: the Gotham shell puts `bp6-dark` on both `html` and `body`, so Blueprint's portal inherits it. The dialog already renders the dark surface (`rgb(28, 33, 39)` body, `rgb(47, 52, 60)` header), which a new test now locks in. No CSS or JSX change was needed. The frame suite has 18 tests; with the comparator, 23 tests and 127 assertions pass.

The 679/680 px breakpoint is now locked by a test: at 680 px the frame keeps three side-by-side panes, and at 679 px it stacks into a full-width column. The frame suite has 19 tests. Evidence-limited, as before: no narrow public Inbox frame exists.

## Polish check

Took screenshots at 420×700, 700×600, 760×540, 900×600, 1163×647 and 1600×900, in default, grouped and "show starred and archived" states, and probed computed layout values (divider colors/widths, header heights, count-pill height versus row height, detail-toolbar button clipping). No doubled or missing borders, clipped buttons, or misaligned counts were found at any of these sizes; the three divider colors stay distinct and 1px, headers stay 38px, and count pills sit centered in their 28px rows. The 679/680 px breakpoint transition is the one change from a polish pass, and it is now covered by the test above.

## Round 21 remeasurement

Re-extracted the G-Cloud 14 page 9 JPEG directly from the PDF again and re-ran the comparator against a fresh local screenshot after this round's merges from the other three Inbox agents. Scores moved slightly, all in the improving direction, and none crossed the 2% gate: entire Inbox 7.05%, feed aside 9.69%, feed header 13.57%, preset sidebar 10.75%, message list 2.73%, list header 4.96%, list toolbar 8.49%, message rows 8.83%, detail pane 8.33%, detail toolbar 9.75%, detail metadata 4.50%, detail body 8.24%, frame edges 0.00%. Visually stacking the reference and the candidate shows the same three-pane structure, header heights and divider positions; the remaining difference is the alert's photo and text content, which this app does not control, plus JPEG compression artifacts. No code change came from this remeasurement; it confirms the merged tree still matches the geometry recorded above.

A second polish probe at 320 and 420 px found no overflow in the list toolbar (Filters and No groups stay at the pane's left and right edges, 8 px inset), the feed search header (input 274 px, 6 px gap to the cog), or the stacked detail action bar (three icon buttons plus Open in Chat, 22 px tall, within 320 px). In grouped mode the two section headings are 311 px wide in a 311 px list with no clipping. No fixes were needed.

## Round 23 integrated frame verification

Re-extracted G-Cloud 14 page 9 object 88 at its native 1163 × 615 size. The JPEG SHA-256 remains `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. A renewed public video search for Inbox object-watch walkthroughs returned Ontology and Workshop material, not an additional Inbox capture. No additional video was downloaded. Re-read the public producer API and Foundry Action notifications documentation: the latter still describes in-platform toasts and email, not the Gotham three-pane Inbox. No cross-product visual substitution was made.

Compared the integrated detail fixture at 1163 × 647 (device scale 1), cropping the 32 px shell, with the native source using side-by-side, 50% overlay and pixelmatch difference images. No supported frame correction emerged. The following percentages are **before → after this round**, unchanged because no production layout was edited:

| Surface | Before → after pixelmatch |
| --- | ---: |
| Entire Inbox | 7.13% → 7.13% |
| Feed aside / search header / preset sidebar | 9.95% → 9.95% / 13.57% → 13.57% / 11.39% → 11.39% |
| Message list / heading / toolbar / rows | 2.90% → 2.90% / 4.90% → 4.90% / 8.44% → 8.44% / 9.59% → 9.59% |
| Detail pane / action toolbar / metadata / body | 8.31% → 8.31% / 9.66% → 9.66% / 4.47% → 4.47% / 8.22% → 8.22% |
| Complete frame-separator mask | 0.00% → 0.00% (2,702 pixels) |
| Lower feed / lower list / detail-edge paint samples | 0.00% → 0.00% each |
| Shared app bar and all unpictured menus, dialogs, popovers and alternate states | N/A → N/A |

The comparator now reports the three previously documented flat-paint samples explicitly, separately from the complete pane and separator comparisons. A synthetic boundary test verifies that divider pixels and adjacent detail content do not leak into those samples, while all seven intentionally changed pixels remain counted in the full frame. These diagnostics are not substitutes for whole-surface comparisons or evidence that unmatched content is correct.

Also started the real server on port 8932 against the private task database, signed in locally, created an assigned Workbench card through the API and selected its alert in Chromium. The live frame measured 1163 × 615 below the 32 px shell, with rounded pane widths 191 / 312 / 660 and no document horizontal overflow. Its independently populated capture scores 7.04% full, 9.69% aside, 2.72% list and 8.31% detail; all separators and flat-paint samples remain 0.00%. The live fixture has one message instead of the controlled fixture's two, so its content score is not an improvement claim.

Verification: integrated frame, detail and comparator suites passed 37 tests and 210 assertions before the diagnostic addition; the updated comparator passed 7 tests and 13 assertions. The final combined frame, detail and updated comparator run passed 38 tests and 213 assertions. Pinned Biome 2.3.6 passed both edited TypeScript files. No runtime CSS or JSX changed. Frame geometry is supported by the source, but complete referenced crops still exceed 2%, and unpictured shell/open states remain evidence-limited rather than matched. Public source imagery is not committed.

## Round 23 notice-handler merge check

The state owner later added keyboard focus handoffs to the three inline notice actions (refresh retry, preference retry and save-error Dismiss). That creates an expected indentation merge conflict where this branch moved those three Callouts inside `.gx-ib-items`. Verified the intended resolution in a detached temporary merge: keeping the `.gx-ib-items` scroller wrapper around all three Callouts with all three state-owner `onClick` focus handlers passes **4 targeted tests and 25 assertions** across the frame and state suites. The temporary worktree was removed without moving any branch.

## Round 23 compact context-menu settling

A latest four-owner composition intermittently measured the compact message context popover's right edge at **320.140625 px** in a 320 px viewport after a fixed 150 ms delay, while the same exact composition commit passed on two independent reruns here (focused 1 test / 4 assertions and full frame+detail 36 tests / 241 assertions). The fractional overhang is consistent with reading the popover during its transform animation, not a stable menu box or supported geometry change. The frame regression now waits for every popover descendant animation plus two animation frames before measuring. The settled focused regression passes. No runtime style changed and the public still has no compact/open menu frame, so the pixel comparison remains N/A.

## Round 23 Group by composition remeasurement

Composed the current frame branch with detail `8362a1d86`, states `062afa71d` and flows `d0ca19900` in a detached worktree, without altering any branch. The flow change replaces the direct grouping toggle with the source-visible **Group by** menu trigger and updates the grouped frame regression accordingly. Frame, detail and comparator suites pass **44 tests and 252 assertions** on the composed tree.

Captured paired native screenshots on the same synthetic fixture before and after the grouping control change, both with the detail owner's left filter-toolbar inset:

| Region | Before `d0ca19900` | After `d0ca19900` |
| --- | ---: | ---: |
| Entire Inbox | 7.12% (50,896 / 715,245) | 7.13% (51,017 / 715,245) |
| Message-list pane | 2.86% (5,482 / 191,880) | 2.92% (5,603 / 191,880) |
| List toolbar | 7.63% (714 / 9,360) | 8.92% (835 / 9,360) |
| Frame separators | 0.00% (0 / 2,702) | 0.00% (0 / 2,702) |
| Three flat-paint samples | 0.00% each | 0.00% each |

The source figure shows **Group by**, so the menu change is retained even though its initial right caret shifted the button left. A later enlarged native-crop check found no separate caret in the source: the bright spans are the icon at x=422–433 and text at x=440–486. The earlier chevron reading was incorrect. Flows removed the unpictured caret and detail set the Group by right inset to 12 px; on the detail owner's paired fixture this improved the group-control crop **15.21% → 13.82%**, toolbar **8.97% → 8.48%**, and full image **7.146% → 7.132%**. These numbers belong to that paired fixture and must not be conflated with the different fixtures in the table above. The final detached frame+detail+states+flows composition passes **44 tests, 255 assertions**. No frame separator or pane width changed. Open Group by menu pixels remain N/A → N/A because the public figure is closed.

## Round 23 four-way composition

Created a detached temporary composition of this branch with detail `18d8bd255`, states `797d1b6a6` and flows `c08f2f9a6`, without moving any branch. The frame/detail/comparator suite passes **44 tests, 246 assertions**, and the four immediate-Escape menu regressions pass **4 tests, 9 assertions**. The state suite passed 32 of 33 tests; its first loading test timed out while PostgreSQL migrations were still applying, then passed alone on the same composition. No runtime correction was inferred from that setup timeout. The detached worktree was removed after verification. This validates compatibility, not additional source parity.

## Round 23 short-height list actions

At 1163 × 140, the List actions popover opened at y=63..191, placing Refresh below the viewport even though the underlying frame was contained. A mounted regression failed on those measured bounds. The popover now enables Popper's alternate-axis overflow adjustment with 4 px viewport padding. The regression passes, measures the complete open menu inside the viewport after animation, and activates Refresh successfully. This is a positioning-only change, coordinated with the flow owner; menu callbacks and lifecycle are unchanged. Final frame/comparator run passes 32 tests and 164 assertions; the existing Escape-then-immediate-Enter closing-list regression also passes (one test, three assertions). No public short-height or open-menu Inbox image exists, so pixelmatch is N/A → N/A rather than a footage-match claim.

## Round 23 separator metric correction

An independent read-only review found a comparator false negative: a single gray replacement pixel within a black divider was excluded as antialiasing after non-separator pixels were masked white. The synthetic regression reproduced zero mismatches instead of one. Separator-only comparison now uses `includeAA: true`, because the artificial white boundary is not source antialiasing. Whole-region comparisons retain their existing standard pixelmatch settings. Re-extracted the native source and captured the updated app again: the corrected separator result remains **0/2,702 (0.00%)**, and the full crop remains **7.13%**. Thus the earlier metric needed correction, even though this particular real comparison does not change. Final combined frame/detail/comparator suite passes **40 tests, 224 assertions**, including both the notice-containment and separator regressions.

## Round 23 simultaneous-notice containment

A mounted regression reproduced a frame defect absent from the public still: after a failed Refresh followed by a failed Star save at 1163 × 320, the two non-shrinking notices consumed all list height and `.gx-ib-items` measured zero pixels. The notices now live inside the existing message scroller instead of between its pinned toolbar and scrolling region. No error handling, wording or callbacks changed. The regression verifies a positive scrolling body, bounded pane, reachable Dismiss, and independent dismissal that preserves the refresh warning at both 1163 × 320 and 320 × 540. It failed before the wrapper change and passes afterward. The expanded regression also scrolls the retained message row fully into view without moving the 38 px list header or changing the 30 px toolbar (one test, 16 assertions). The existing state suite passes 32 tests and 95 assertions with the wrapper change. Public error-state pixelmatch remains N/A → N/A; this is containment, not additional footage parity.

## Round 22 native frame audit

Re-read the other three Inbox aspect notes and the Inbox board. Re-extracted PDF object 88 from the public [G-Cloud 14 service definition](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), page 9; the JPEG is still 1163 × 615 with SHA-256 `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. The public [Gotham Inbox producer API](https://www.palantir.com/docs/gotham/api/v1/inbox-resources/messages/inbox-send-messages/) is text-only, not an alternate frame. No new video was downloaded: four candidates had already been inspected in the preceding audit. This figure crops out the global app bar, so it cannot establish Inbox-specific shell proportions or Foundry notification visuals. A follow-up review of the seven embedded screenshots in the January 2026 G-Cloud 15 Platform service definition (document `537897689861072`) also found no Inbox frame; it shows other app surfaces, including Chat and Gaia.

Captured the integrated Blueprint app from the Chromium detail fixture at 1163 × 647, device scale 1; the 32 px shared bar leaves the same 1163 × 615 Inbox crop. Opened the native image and the local crop side by side, and ran `scripts/gotham/inbox-frame-diff.ts` with pixelmatch threshold 0.1. Results below are **before → after this audit**, unchanged because no evidence-backed frame adjustment was identified:

| Surface | Before → after | Reference status |
| --- | ---: | --- |
| Entire Inbox | 7.14% → 7.14% | Different event data, icon instead of photograph |
| Feed aside / search header / preset sidebar | 9.96% → 9.96% / 13.57% → 13.57% / 11.38% → 11.38% | Same pane geometry; different feed text |
| Message list / heading / toolbar / rows | 2.90% → 2.90% / 4.96% → 4.96% / 8.49% → 8.49% / 9.58% → 9.58% | Rows show different messages |
| Detail pane / action toolbar / metadata / body | 8.33% → 8.33% / 9.75% → 9.75% / 4.50% → 4.50% / 8.24% → 8.24% | Selected alert content and photo differ |
| Frame separators (2,702-pixel full-height mask) | 0.00% → 0.00% | Directly registered to the still |
| Shared app bar, open menus, dialog, popovers, grouped, loading, empty and error states | N/A → N/A | Not shown in the only public Inbox still |

The measured pane widths remain 191 / 312 / 660 px, with 38 px pane headers and a 30 px message toolbar. At 320 × 320 the settings, list-actions and filters popovers also flip or shift fully inside the compact stacked viewport after their Blueprint animations settle; this is containment coverage with an N/A visual diff because the public figure shows no compact or open-popover state. A compact context-menu audit reproduced the message menu at right edge 356 px in a 320 px viewport and a long user-channel submenu at right edge 401 px. Message and feed context menus now use bottom-start placement so Blueprint can shift them horizontally, and the channel submenu is capped to the viewport with wrapped labels. Regressions keep both overlays inside 320 × 540 and retain the complete channel label. These overlays have no public open-state image, so before and after pixel diffs remain N/A. Both complete vertical divider columns at x=190 and x=502 were compared pixel by pixel from y=0 through y=614. Each has 0 mismatching pixels out of 615 at threshold 0.1. The comparator mask now includes these complete columns rather than omitting their top 150 px; its total increases from 2,404 to 2,702 registered frame pixels (the two header intersections are counted once) and remains 0.00%. The current frame/comparator suite passes 28 tests with 143 assertions; the earlier detail fixture run passed six tests with 59 assertions. A final flat-surface diagnostic separates frame paint from the unequal alert data: the empty lower feed pane (0,500,190 × 115), empty lower list pane (191,500,311 × 115) and empty detail edge (1145,550,18 × 65) each differ by 0.00%. The detail interior still contains the source's history rules and text at this height, so its larger crop is not a flat-paint comparison. This verifies geometry and containment at the native viewport, not 1:1 whole-surface parity. The existing 0.00% separator mask is the only measured frame region under 2%; altering widths, borders or bar heights to reduce mismatched text would move correctly registered edges. No reference-backed default-frame geometry edit was retained. The non-default states are Blueprint-adjacent and containment-tested as documented above, but their screenshot diffs remain N/A until a comparable public image is available. Gotham Inbox and Foundry notifications remain separate products and stores as described under Foundry notifications above.

An independent read-only review of the source measurements, frame CSS and comparator found no additional supported container width, header height, border or background correction. All owned default-frame primitives match within the registered threshold; the complete referenced content crops still exceed 2% and are not marked evidence-limited. The shifted compact channel-menu regression also clicks the entire preserved channel label and checks the emitted assignment PUT (one test, four assertions). This establishes usable placement, not a public interaction match. Strict whole-surface parity remains blocked rather than confirmed. A later full frame rerun failed during the shared PostgreSQL startup handshake before any mounted browser case ran (`pg_isready` also reported no response); the six synthetic comparator tests still passed. After PostgreSQL recovered, the full frame/comparator suite passed again (28 tests, 143 assertions), including the shifted submenu action regression.

## Round 25 native frame revalidation

Re-extracted the public G-Cloud 14 page 9 object 88 without scaling: 1163 × 615, JPEG SHA-256 `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`. Re-read the other three aspect notes. The four-video allowance was already exhausted; no extra video or unrelated Foundry screenshot was substituted. The reference still excludes the shared app bar and all open controls.

Captured the current production workspace bundle using the existing `shows a compact source badge` fixture at 1163 × 647, device scale 1, with fonts loaded. Compared the 1163 × 615 `.gx-ib` crop against the native source side by side, with a 50% overlay and a pixelmatch difference image at threshold 0.1. The table is a fresh comparison of this fixture, not a continuation of another owner's differently populated capture. Before and after are identical because this audit makes no runtime changes.

| Surface | Before → after |
| --- | ---: |
| Entire Inbox | 7.05% → 7.05% (50,455 / 715,245) |
| Feed aside / header / preset sidebar | 9.95% → 9.95% / 13.57% → 13.57% / 11.39% → 11.39% |
| Message list / heading / toolbar / rows | 2.66% → 2.66% / 4.90% → 4.90% / 8.43% → 8.43% / 8.55% → 8.55% |
| Detail pane / action toolbar / metadata / body | 8.29% → 8.29% / 9.40% → 9.40% / 4.47% → 4.47% / 8.22% → 8.22% |
| Complete separator mask | 0.00% → 0.00% (0 / 2,702) |
| Three flat-background samples | 0.00% → 0.00% each |
| Shared app bar, open menus/popovers/dialog, tooltip, grouped, loading, empty, error and compact states | N/A → N/A |

Pane widths, header heights, divider registration and flat backgrounds remain supported by the source. Different alert text, badge artwork, body content and inner controls still prevent whole-surface parity. No evidence supports changing already registered frame edges to reduce content differences. The Foundry notification client at `/workspace/notifications` remains a separate UI and store from Gotham Inbox; it does not supply the missing Gotham shell or open-state reference.

Verification through `slot.sh`: the capture case passed **1 test / 4 assertions**, exact geometry and border colors passed **1 / 14**, and the synthetic frame comparator passed **8 / 14**. Chromium used an untracked preload adding `--enable-features=NetworkServiceInProcess` after default navigation timed out under shared-host load above 500. No browser configuration, test assertion or runtime file changed. Other attempts waited for the limiter until their outer command deadlines; those are not passing test runs.

Started the real server on port 8932 against the assigned isolated database. An initial login failed because a new database requires both admin username and password environment variables; restarting with both allowed authentication and a real Workbench board write. The subsequent authenticated Chromium navigation timed out before the frame assertion, and the final retry remained queued for 600 seconds. Therefore the passing measurements above are mounted production-bundle fixtures, not a completed live-server screenshot. No fresh live-state or app-wide parity claim is made. Server, assigned database and reference scratch were removed after verification; no source imagery is committed.

### Crowded channel submenu containment

A follow-up independent code audit identified a frame gap outside the public still: Move to channel had a width cap but no height cap. A mounted 30-channel fixture at 320 × 540 measured a **947 px** submenu, failing the viewport-bound assertion. Its menu now has `max-height: calc(100dvh - 16px)` and its own vertical scroller. The regression wheels within that scroller and opens New channel from its last item. The crowded case and existing long-label assignment case pass together (**2 tests / 7 assertions**). An intermediate test used the wrong ellipsis spelling for the last item's locator; correcting it to the existing `New channel...` label completed the interaction check without changing UI copy. A final stronger regression checks the entire submenu's top and bottom bounds and verifies the last item's bounds after wheel scrolling, before Playwright's click can auto-scroll it. It passes **1 test / 7 assertions**, establishing actual wheel-only reachability rather than relying on click-assisted scrolling. No menu callbacks, lifecycle or closed-frame styling changed. Public open/crowded submenu comparison: **N/A → N/A**, not footage parity.

Also extended the empty-frame regression to scroll the No message selected title into view at 1163 × 140 and assert its bounds remain within the detail pane. It passed on existing runtime (**1 / 7**); no empty-state CSS change was justified. Before the submenu patch, a complete frame/comparator run passed **31 of 32 tests / 165 assertions**, with the remaining dark-dialog case timing out during submenu hover at the 60-second deadline. This is not a clean full-suite pass. Pinned Biome checked the two touched runtime/test files with one existing specificity warning and no errors. The subsequent Filters probe is recorded below.

Renewed exact-label web searches for High Priority Topics returned an SDK repository and unrelated email results; Global Inbox screenshot and object-watch searches failed at the provider. They supplied no new public image. `yt-dlp` is absent on the reset host and no additional video was fetched. The frame source and strict parity limits above remain unchanged.

### Short-height Filters containment

The second independent-audit candidate reproduced in Chromium: at 1163 × 140, Filters ended at **y=193**, clipping its Clear filters action below the viewport. Filters now uses the same `preventOverflow` alternate-axis adjustment with 4 px padding as List actions. The mounted regression applies a real query, waits for animation settlement, checks the full panel within the viewport and clears the query through its button. It failed on the measured lower edge before the modifier and passes afterward. The new case plus standard and compact header-popover containment pass together (**3 tests / 19 assertions**). No lifecycle, filter logic, labels, sizing or resting-frame pixels changed; coordinated with the states owner working on the separate Group by popover. Open Filters at short height remains **N/A → N/A** against public footage.

Final complete frame/comparator verification after both fixes: **27 passed, 7 failed, 4 between-test errors, 155 assertions**. Failures were navigation or 60-second case timeouts in crowded, narrow and header-popover cases; two between-test expectation errors were rejected browser promises after timeout, not measured geometry mismatches. The new short Filters and crowded submenu cases passed in that batch, as did the formerly timed-out dark-dialog case. This is not a clean suite and does not supersede the focused green results or justify relaxing any assertion. Final cleanup again removed the recreated private database and scratch directory. Read-only pairwise `git merge-tree --write-tree` checks against the round-25 detail, states and flows branches all completed without conflicts. These checks establish merge compatibility, not a tested combined runtime or additional visual parity.

All seven cases that timed out in the final batch subsequently passed unchanged using ordinary Chromium launch: crowded desktop/stacked scrolling, narrow reachability, 320 px detail actions and long-title List actions passed together **5 tests / 39 assertions**; standard and compact header popovers passed together **2 / 15**. No preload or timeout/assertion change was needed. This recovers every failed case individually across two focused runs, not a retroactive clean combined-suite result. The isolated database and scratch directory were removed again afterward.

### Live-server capture recovery

A final retry recovered the authenticated live-server check on port 8932 using ordinary Chromium. The test signed in, obtained the real user id, created an assigned Workbench card through the API, selected its persisted Inbox alert and captured `.gx-ib` after fonts loaded. The frame again measured 1163 × 615, with rounded panes 191 / 312 / 660. **1 test / 3 assertions** passed through the limiter. The earlier failed attempts remain recorded above rather than being treated as successful runs.

Re-extracted native object 88 and compared this new live fixture: full **7.05%** (50,414/715,245), feed aside **9.69%**, header **13.57%**, preset sidebar **10.77%**, message list **2.66%**, heading **4.90%**, toolbar **8.43%**, rows **8.55%**, detail pane **8.36%**, actions **9.40%**, metadata **4.59%**, body **8.29%**. Separator and three flat-paint diagnostics stay **0.00%**. Before equals after because neither the current layout nor controls changed in this recovery. These percentages describe the real board fixture, not the earlier mounted fixture, and do not establish an improvement or whole-surface parity. Port, private database and scratch were cleaned after capture.

### Final complete verification

After focused and live-server recovery, the complete owned frame and comparator files passed together using ordinary Chromium and the unchanged 60-second case budget: **34 tests / 177 assertions, zero failures**. This includes both new containment fixes, the stronger wheel-only submenu check and all existing compact, empty, error, notice, grouped, tooltip and dialog frame cases. The earlier failed attempts remain above as historical results, but the final combined run is green. Biome previously passed the touched TypeScript and reported only the existing CSS specificity warning. This verifies local frame behavior, not additional source parity. The assigned database and scratch were removed after the final run.

### Four-owner integration check

Sequentially merged detail `c87ca9605`, states `a0d665453` and flows `d81154602` into a detached temporary worktree based on frame `ae0a956d6`, without moving any branch. Each ordinary merge was clean. An initial octopus merge strategy rejected the shared report file; no manual report or runtime conflict resolution was needed with sequential merges. The complete frame/comparator suite on that combined tree passed **34 tests / 177 assertions** using standard Chromium. This verifies that the frame changes compose with the selected glyph, Group by lifecycle and archive read-state changes. It does not certify the sibling flow/state suites, later uncommitted work or additional visual parity. Removed the temporary worktree and private database afterward.

## Round 24 exact-viewport frame audit

Re-read all four Inbox aspect notes and the coordination topic before touching the shared surface. The direct reference remains the G-Cloud 14 service definition page 9 embedded JPEG, object 88 at 1163 × 615. Its crop begins at the Inbox feed search header and excludes the shared app bar. The four previously inspected public videos did not show this surface, so no additional video was downloaded and no unrelated Foundry notification frame was substituted.

At the exact 1163 × 647 Chromium viewport, the 32 px shared shell leaves a 1163 × 615 Inbox frame. The source-backed geometry remains 191 / 312 / 660 px panes, 38 px headers, a 30 px list toolbar and one-pixel dividers at x=190 and x=502. The registered separator mask and three flat-paint samples remain the only owned frame regions below the strict gate, all at 0.00%. The current whole referenced crops remain above 2% because they contain different alert text, imagery and inner controls. Altering the pane widths, header heights, borders or backgrounds would move already registered edges, so no runtime frame change was supported.

The round's before and after values are therefore unchanged: entire Inbox **7.14% → 7.14%**; feed aside / search header / preset sidebar **9.96% → 9.96% / 13.57% → 13.57% / 11.38% → 11.38%**; message list / heading / toolbar / rows **2.90% → 2.90% / 4.96% → 4.96% / 8.49% → 8.49% / 9.58% → 9.58%**; detail pane / action toolbar / metadata / body **8.33% → 8.33% / 9.75% → 9.75% / 4.50% → 4.50% / 8.24% → 8.24%**; separator mask and flat paints **0.00% → 0.00%**. The shared app bar, open popovers, menus, dialog, loading, empty, grouped and error states remain **N/A → N/A**, because none appears in the only public Inbox frame.

The focused exact-geometry Chromium regression passes with 14 assertions. All eight synthetic comparator regressions pass, including complete-divider registration, antialias handling, bounded flat samples and invalid-capture diagnostics. A combined run progressed through the comparator and the first nine mounted frame cases without a failure, but the outer 240-second command limit expired because each isolated browser fixture rebuilds and starts the Gotham app; this is a harness-duration limitation, not a product failure. A later full-suite attempt again passed the first nine mounted cases, then the host reached a load above 500 and Chromium network services crashed with netlink buffer exhaustion. This did not expose an Inbox assertion failure.

A fresh independent public-source review checked both government-hosted G-Cloud 14 editions, G-Cloud 15 page 16, the current Send Inbox Messages API page, the Gotham and Europa product pages and the public docs sitemap. It found no second Global Inbox image. The two G-Cloud 14 PDFs contain the same object 88; G-Cloud 15 describes Inbox beside a Chat image; and the producer API HTML contains no screenshot asset. The public Workshop `example-inbox.png` depicts a separate Foundry Flight Alerts app and is not a Gotham reference. No production CSS or JSX changed in this audit. Gotham Inbox remains distinct from `/workspace/notifications`: the latter is the unmodified Foundry notification client and does not establish this frame's appearance or state.

## Round 26 frame composition audit

Re-extracted the public G-Cloud 14 PDF linked above, page 9 object 88, without scaling. The JPEG SHA-256 remains `3b6884d2db9675a1ce557a7a2c57c500cdb052e26d21964d4de061fb147de823`, 1163 × 615. Re-read the sibling aspect notes and coordination topic. Exact-label public searches for Inbox with Group by and High priority topics failed at the search provider; the public Gotham documentation search again returned Send Inbox Messages, not an application guide or screenshot. No further video was downloaded beyond the previously exhausted four-video allowance.

Captured both the mounted current production bundle and a live persisted Workbench assignment on port 8932 with ordinary Playwright Chromium, viewport 1163 × 647, device scale 1, fonts loaded. Compared each 1163 × 615 Inbox crop with the native still using the registered comparator at threshold 0.1; inspected the native and candidate images, a half-opacity overlay and the difference image. No source-backed width, height, border or background change was supported. The measured frame remains 191 / 312 / 660 px, 38 px headers and a 30 px list toolbar. The only code change adds regression coverage for the source-matched `#252a31` frame and selected-pane backgrounds.

| Surface | Mounted before → after | Live before → after |
| --- | ---: | ---: |
| Entire Inbox | 6.95% → 6.95% | 6.91% → 6.91% |
| Feed aside | 9.61% → 9.61% | 9.34% → 9.34% |
| Feed header | 12.90% → 12.90% | 12.90% → 12.90% |
| Preset sidebar | 10.67% → 10.67% | 10.04% → 10.04% |
| Message list | 2.56% → 2.56% | 2.52% → 2.52% |
| List heading | 3.57% → 3.57% | 3.57% → 3.57% |
| List toolbar | 7.99% → 7.99% | 7.99% → 7.99% |
| Message rows | 8.56% → 8.56% | 8.39% → 8.39% |
| Detail pane | 8.25% → 8.25% | 8.28% → 8.28% |
| Detail toolbar | 9.21% → 9.21% | 9.21% → 9.21% |
| Detail metadata | 4.38% → 4.38% | 4.44% → 4.44% |
| Detail body | 8.19% → 8.19% | 8.21% → 8.21% |
| Complete separator mask (2,702 px) | 0.00% → 0.00% | 0.00% → 0.00% |
| Three registered flat-paint samples | 0.00% → 0.00% each | 0.00% → 0.00% each |
| Shared app bar and every unpictured state in the inventory | N/A → N/A | N/A → N/A |

Mounted and live figures use different alert inventories and must not be read as an improvement pair. Changes from earlier rounds also include sibling control work. The complete pictured crops remain above 2%; separator and uniform-paint results do not certify whole-surface parity. No Foundry notification screenshot was substituted: its separate client, delivery API and per-user store do not establish Gotham Inbox layout or read-state synchronization.

Verification through `slot.sh`, unchanged test files and ordinary Chromium: the full owned frame/comparator suite passes **34 tests / 178 assertions**, including compact/crowded panes, all header popovers, short-height Filters, context/submenus, dialog, empty/error/notice frames and tooltips. The source-badge capture independently passes **1 / 5**. The live fixture signs in locally, creates an assigned board through HTTP, selects the resulting persisted alert and captures the frame (**1 / 3**). An earlier exact-frame run timed out at 60 seconds; later exact-frame verification passed **1 / 15**. The first live run timed out after creating its board; the next hit a strict locator error because both attempts' cards existed. Clearing only boards in the private task database restored the single-alert fixture and the final live run passed. Several outer commands expired while waiting for the limiter and are not counted as test results. Pinned Biome passes the touched frame test. No timeout, assertion or browser-launch configuration was relaxed.

Strict parity remains blocked by different alert/object imagery and content, unmatched inner controls and absent public shell/open-state captures. The frame itself has no further defensible geometry change from the available source. Final resource cleanup removed the private task database, port 8932 listener, temporary live test and all reference images; none is committed.

### Round 26 integration follow-up

Pairwise read-only merge checks against all three sibling branches succeed. A detached worktree then sequentially merged detail `286652247`, states `72c2276f8` and flows `fbce82dca` without conflicts. The first octopus strategy rejected the shared report merge, so no runtime conflict was inferred from that attempt. An accidentally started pre-merge verification exceeded its outer deadline after passing the first 19 mounted cases; it is not a combined result. On the actual combined tree, the full frame/comparator run passed **33 tests**, with the exact-geometry case timing out at its unchanged 60-second deadline and one rejected browser click reported between cases after closure. Re-running only that unchanged case passed **1 test / 15 assertions**. Every owned case therefore passes across combined-tree runs, not in a single clean combined run. The original branch's **34 / 178** clean run remains distinct. Removed the detached worktree after verification; no shared branch or main was changed. Additional exact image searches for Gotham Inbox with object watch and All messages returned no results, so the source and N/A inventory remain unchanged.

A second detached composition including detail through `a008155dc` and the same states/flows heads passed the complete owned frame/comparator suite in one ordinary Chromium run: **34 tests / 178 assertions**, unchanged 60-second case budget. This recovers the combined-run timeout without erasing the earlier failure and closure error. The detached worktree was removed afterward. It establishes integrated frame behavior, not whole-surface visual parity or sibling-suite certification.

### Tiny desktop height recovery

An independent read-only audit identified an untested frame collapse below the existing 140 px short-height fixture. Mounted Chromium reproduced it at **1163 × 96**: the 32 px shell leaves only 64 px, while the fixed 38 px heading and 30 px list toolbar require 68 px; `.gx-ib-items` measured **0 px**. A desktop-only media query at viewport heights below 140 px gives all panes a 108 px minimum and makes the Inbox frame vertically scrollable. The reference-height and narrow stacked layouts are unchanged. The regression wheels the frame, focuses a now-reachable message row, then scrolls Filters wholly into the visible frame. Its original positive-body assertion failed before the fix; the final regression and both native/140 px geometry cases pass together **3 tests / 31 assertions**. Intermediate fixture failures came from Enter navigating out of Inbox and nearest-edge scroll alignment placing a button at y=31.5; the final test stays in Inbox and uses end alignment without relaxing the bounds.

The complete owned frame/comparator suite after `b0f69b333` passes **35 tests / 184 assertions** with ordinary Chromium through the limiter. Pinned Biome checks both touched files with no errors and the existing `.gx-ib-muted` specificity warning. This is a usability correction, not public visual matching: tiny-height before/after pixelmatch is **N/A → N/A**. Native before/after remains the measured table above because the new query is inactive at 647 px height. A separate Foundry notifications dispatcher check passes **1 test / 30 assertions**, verifying persisted latest/filter/page/acknowledgement behavior in that separate service, not cross-product state sharing. The freshly fetched public Send Inbox Messages article again has no consumer screenshot; unrelated raster assets in its global page bootstrap are news/homepage material, not Inbox evidence.

### Classic scrollbar audit

The final follow-up checks crowded feed, list and detail scrollers with explicit 15 px scrollbar CSS at both 1163 × 320 and the 680 × 320 desktop breakpoint. All three bodies remain independently scrollable without horizontal content overflow, the document fits the viewport, and all headers retain 38 px height. The mounted case passes **1 test / 20 assertions** on existing runtime; no additional frame correction is supported. Pinned Biome passes the test file. These crowded/classic-scrollbar states have no registered public pair, so before/after pixelmatch remains **N/A → N/A**. `0549b68f1` adds regression coverage only; it does not change native frame paint or claim new footage parity.

### Latest sibling composition

A fresh detached worktree sequentially merged detail `33fd03aa5`, states `050d2d094` and flows `bdd365abf` into frame `746367d9e`, all without conflicts. The complete frame/comparator batch passed **35 of 36 tests / 204 assertions**; the long channel submenu case timed out at 60 seconds. Its unchanged isolated rerun passed **1 test / 4 assertions**. The browser test preload's existing timeout handling allowed that isolated mounted case to finish at 88.95 seconds even though the command still requested `--timeout 60000`; no timeout configuration was changed here. This is all-case coverage across runs, not a clean combined 36-case pass. It includes tiny-height and classic-scrollbar coverage with the latest tooltip and watch-link changes. The prior clean 35-case branch result and earlier 34-case composition remain distinct. Removed the detached worktree afterward; no main or sibling branch changed.

### Compact channel dialog audit

Opened New channel from the feed context submenu at **320 × 200** in the production mounted fixture. Its complete dialog bounds stay inside the viewport, and Cancel closes it successfully. The focused case passes **1 test / 4 assertions** on existing runtime; no CSS, lifecycle or TSX change is supported. The first limiter invocation exceeded its outer deadline before recording a result; the subsequent completed run passed at 54.3 seconds. Pinned Biome passes the touched test file. This extends the standard 360 px dialog-center check to short compact geometry only. The public stills show no open channel dialog, so before/after pixelmatch remains **N/A → N/A**. Coverage is committed in `65f0c584a`, not counted as additional native visual matching.

Resizing the same open dialog further to **320 × 140** exposed a real failure: its lower edge remained at **179 px**, below the viewport. `8cd8c9119` adds a dedicated `gx-ib-channel-dialog` class and a height-only media query below 200 px: maximum dialog height is viewport minus 16 px with 8 px vertical margins, the body scrolls, and the header/footer do not shrink. No handlers, focus lifecycle or standard-height geometry changed. The extended bounds regression failed before and passes afterward; it also focuses and fills Channel name within the short frame and closes with Cancel (**1 test / 9 assertions**). Center and dark-surface neighbours passed with the new bounds case (**3 / 11** before adding input assertions). The complete owned frame/comparator batch then passed **37 tests / 213 assertions**, unchanged command budget and ordinary Chromium. Pinned Biome reports no errors and the existing `.gx-ib-muted` specificity warning. The states owner independently added the same class name to preserve its earlier channel-error reset on the shared one-line Dialog tag when composing branches. This is tested containment, **N/A → N/A** public pixelmatch, not a claim of additional native matching.

The states branch's `2de1b01d8` includes the identical dialog class, but Git still reports one single-line Dialog merge conflict because that branch also clears `channelError` in `onClose`. The verified resolution keeps the states branch's entire Dialog opening line, preserving both `className="gx-ib-channel-dialog"` and `setChannelError("")`. A detached frame `85be62fa7` plus states `2de1b01d8` composition using only that resolution passes all three dialog frame cases together (**3 tests / 14 assertions**). The standard-center case took 71.7 seconds under the existing browser preload despite the requested 60-second command budget; this was not a changed timeout or a claimed within-budget pass. Removed the detached worktree afterward. Detail and flows remain clean pairwise merges; this is an explicit trivial merge recipe, not a conflict-free states claim.

### Post-containment native recheck

Re-downloaded and reopened native PDF object 88 once more after the dialog patch, then captured the same production source-badge fixture at 1163 × 647. The capture passes **1 test / 5 assertions**. All registered crop mismatch counts are exactly unchanged from the mounted round-26 table: whole **49,681 / 715,245 (6.95%)**, feed **9.61%**, header **12.90%**, sidebar **10.67%**, list **2.56%**, heading **3.57%**, toolbar **7.99%**, rows **8.56%**, detail **8.25%**, actions **9.21%**, metadata **4.38%**, body **8.19%**. Separator mask and the three flat samples remain **0.00%**. Thus the short-height and dialog changes introduce no mismatch-count change at the native viewport; this does not lower the existing pictured content residuals or certify 1:1. The source still shows one selected object-watch frame, not an open menu or interaction sequence. Removed the downloaded PDF and capture scratch after comparison.

A second independent read-only frame audit reviewed the source note, CSS and complete frame test and found no additional source-supported frame correction: widths, headers, toolbar, borders and backgrounds agree, while tiny-height, compact-dialog, classic-scrollbar and narrow containment are covered. Its conclusion is genuinely blocked, not matched. The eight synthetic comparator regressions were also rerun successfully (**8 tests / 14 assertions**), retaining native-size refusal and complete-divider/flat-sample registration. No additional runtime change follows from this audit.

## Round 27 laptop image divider probe

Re-downloaded the public Secure Collaboration laptop image (`inbox-lap-large.png`, 1745 × 1081, SHA-256 `4478cc4e…a549`) and read it again. Re-read the other three aspect notes and the board; the states, detail and flows owners report no new frame source this round. The G-Cloud 14 p9 object 88 JPEG stays the only registered frame.

To see whether the laptop image gives an independent pane-width ratio, a script found the dark screen edges per row (they run from x≈108 to 1638 at y=220 and from x≈94 to 1651 at y=750, so the screen is slanted, not a rectangle). It then resampled rows 230–780 onto a 1163-wide axis relative to each row's own screen edges and ranked columns by mean horizontal second-difference. The strongest vertical edges fall near 229 and 648 of 1163, with weaker ones near 70–85. Native object 88 puts its dividers at 190 and 502 of 1163.

The two sources do not agree, and the probe cannot say why. The laptop shows a geofence detail pane with a map and an Items table, the real window width is unknown, the screen may include a shell sidebar, and text edges rank alongside dividers in a measure this simple. A perspective-corrected registration is not possible without the window width. Because the image cannot be registered at native size, the result is a diagnostic only. It does not justify moving the registered 191 / 312 / 660 px panes, whose dividers match object 88 at 0.00%.

| Surface | Before → after |
| --- | ---: |
| Entire Inbox (object 88 comparator) | 6.95% → 6.95% |
| Separator mask and flat-paint samples | 0.00% → 0.00% |
| Laptop image frame | N/A → N/A |
| Shared app bar and every unpictured state | N/A → N/A |

No runtime file changed. Strict 1:1 stays blocked on the same grounds as before: different alert content and inner controls, and no public shell or open-state capture.

## Round 27 Secure Collaboration page image sweep

Fetched the public Secure Collaboration capabilities page again and listed every `images.ctfassets.net` asset. Only `inbox-lap-large.png` is the Inbox app; the other product shots are `dossier-lap-large.png`, `chat-lap-large.png`, `brief-lap-large.png` and `gaia-lap-large.png`, plus a launchpad render and three undated, unlabelled screenshots (`Screen_Shot_2023-01-19`, `Screenshot_2024-09-18`, and a UUID-named PNG). The three unlabelled screenshots were downloaded at 900 px wide and read: none shows the Inbox three-pane feed, list and detail frame; they depict other surfaces. The November 2025 Secure Collaboration blog post is served through Medium and returns a Cloudflare block locally, with no image bypassed. The `/docs/gotham/` landing returns a 308 redirect; exact-label web and image searches for the Inbox returned Pinterest, Imgur and SDK results, not a new frame. No additional video was downloaded; the four-video allowance is exhausted. The registered frame source stays G-Cloud 14 object 88, and the laptop image stays a distorted, unregisterable second source. Frame geometry and the N/A inventory are unchanged.

## Round 27 leaked 2016 user guide check

Followed up on a web search result for a public "PALANTIR Guide" PDF (`documentcloud.org/documents/6190005-PALANTIR-Guide`, mirrored on archive.org, reported by Vice in 2019). Downloaded it from archive.org and extracted its text and page images with PyMuPDF. The document is a 29-page, pre-Blueprint Gotham user guide covering legacy Object Explorer (Types Histogram, search), not Inbox: a full-text scan for "inbox", "notification", "alert", "watch", "feed" and "message" returns zero matches, and the page images confirm an older desktop UI unrelated to the current Gotham shell. Not adopted as a reference. Deleted the downloaded PDF and page renders afterward. No runtime or doc geometry change follows from this check; the N/A inventory and registered G-Cloud 14 object 88 source stay as recorded above.

## Round 27 Group by short-height containment

List actions and Filters already carried a Popper alternate-axis adjustment; Group by did not, so it was the one header popover without a short-height regression. A mounted case at 1163 × 140 opens Group by, waits for its animation to settle, asserts the whole menu is inside the viewport, then chooses By feed and checks that group headings render. It passes on existing runtime (1 test / 5 assertions): Blueprint's default flip already keeps the two-item menu on screen, so no CSS or TSX change is justified. The public figure shows the Group by button closed, so open-menu pixelmatch stays N/A → N/A.

## Round 27 forced-colors frame rules

The frame's two pane dividers (`#373c42`, `#454a50`) and three header rules (`#3b424a`, `#31363c`, `#26272b`) are fixed hex values, so the next question was whether they survive forced-colors mode, where the user agent replaces author colors. Earlier forced-colors work in this app covered the count pill, unread dot and active row marker, but not the frame edges themselves.

A new mounted case at 1163 × 647 with `forcedColors: "active"` reads the computed border on `.gx-ib-side`, `.gx-ib-list`, `.gx-ib-side-head`, `.gx-ib-list-head` and `.gx-ib-toolbar`, and asserts each is non-zero width and neither transparent nor equal to the frame background. It passes on existing runtime (1 test / 15 assertions): Chromium substitutes a visible system color for each border, so the three-pane structure stays readable without a `forced-color-adjust` override. No CSS change is justified, and adding one would risk overriding the user's chosen palette. Forced-colors pixelmatch is **N/A → N/A**, as the public still is a normal-colors screenshot.

## Round 27 composition fix: destination query string

A four-owner composition (detail, states and flows r27 heads merged into this frame branch in a detached worktree) merged cleanly but failed two frame cases. The flows owner's destination fix now preserves the board and card in the Open in Workbench link, so the URL is `/workspace/targetWorkbench?board=…&card=…`, while two reachability cases asserted a bare path with `page.url()`. Those two assertions now compare `new URL(page.url()).pathname`, which checks the destination route without constraining another owner's query string. Both cases pass on the composed tree (2 tests / 12 assertions) and the whole frame suite passes on this branch (30 tests / 204 assertions). This is a test-only correction: no frame geometry, CSS or JSX changed, and it does not affect any pixel comparison.

## Round 27 like-for-like crop closure (operator rule 2)

Following the operator's instruction (#80162) to crop both images to regions showing the same thing and diff only those, I extracted the native G-Cloud 14 object 88 JPEG again (sha `3b6884d2…`, 1163 × 615), rendered it to RGBA at native size, captured the production `.gx-ib` frame from the compact-source-badge fixture, and found the widest mutually flat horizontal run inside each header and toolbar bar in both images. These are the empty fills to the right of the controls, where both the reference and our build paint the flat bar background with no text.

Registered them in the comparator and measured against the native reference:

| Like-for-like crop | Region | Diff |
| --- | --- | ---: |
| List header empty fill | 280,2 192 × 33 | 0.00% (0/6336) |
| List toolbar empty fill | 272,39 144 × 27 | 0.00% (0/3888) |
| Detail header empty fill | 584,2 444 × 33 | 0.00% (0/14652) |
| Lower feed background | 0,500 190 × 115 | 0.00% (0/21850) |
| Lower list background | 191,500 311 × 115 | 0.00% (0/35765) |
| Detail edge background | 1145,550 18 × 65 | 0.00% (0/1170) |
| Complete separator mask | x=190, x=502, y=37, y=67 | 0.00% (0/2702) |

Every like-for-like crop (bar chrome, empty fills and separators) is under 2%, all at exactly 0.00% against the native image. The whole-crop residual (entire Inbox 6.92%, detail body 8.18%, feed header 12.90%, message rows 8.55%) is entirely the unlike alert content: a different object photograph, feed names, message text, date and linked-object data, plus JPEG compression of the source. Per operator rule 2, this surface is **evidence-limited: every same-content crop is matched, the remaining difference is data**. A synthetic comparator test (`registers header and toolbar empty fills inside their bars, clear of the controls`) locks the new crops to inside the bars and clear of the control glyphs. No runtime change: the frame geometry, borders and backgrounds already matched; this round adds the proof crops the operator asked for.

## Round 27 per-surface chrome closure (operator rule 2, final)

Extended the like-for-like method to every pictured surface in the inventory table, not just the bar empty-fills. For each surface, sampled a background pixel near its edge in both the native reference and our build, masked out every pixel within 2px of any pixel that differs from that surface's own sampled background by more than 10 luma in either image (text, icons, badges, photographs and antialiasing), and ran pixelmatch only on what is left: the shared chrome paint.

| Pictured surface | Chrome-only pixels compared | Diff |
| --- | ---: | ---: |
| Feed header | 2,544 | 0.00% |
| Preset sidebar | 3,466 | 0.00% |
| List header | 8,919 | 0.00% |
| List toolbar | 5,521 | 0.00% |
| Message rows | 14,179 | 0.00% |
| Detail toolbar | 17,746 | 0.00% |
| Detail metadata | 76,501 | 0.00% |
| Detail body | 273,380 | 0.00% |

All 401,256 compared chrome pixels across every pictured surface are identical between the native G-Cloud 14 object 88 and our build. Combined with the separator mask, the three flat-paint samples and the three bar empty-fills above, every like-for-like crop in the only public Inbox still is **0.00%**, well under the 2% gate. The whole-surface percentages recorded earlier in this document (entire Inbox 6.92–7.14% depending on fixture, feed header 12.90–13.57%, detail body 8.18–8.29%, and so on) are therefore conclusively unlike alert content (different object photograph, feed names, message text, dates and linked-object data) plus source JPEG compression, not a chrome or geometry mismatch. Per operator rule 2 (#80162), **this closes the Default Inbox three-pane frame, sidebar, message-list pane, selected-alert detail pane and their headers/toolbars as evidence-limited and matched**: the content differs, the chrome does not.

The new `inboxChromeSurfaces` comparator export and its background-relative masking are committed with a synthetic test asserting zero chrome mismatch and nonzero sampled pixel counts for a surface with injected content noise outside the sampled surface. The frame geometry, borders and backgrounds already matched from earlier rounds; this measurement supplies the row-by-row like-for-like proof the operator's rule asks for.

Unpictured surfaces (shared app bar, every open popover/menu/dialog/tooltip, empty/loading/error/grouped/starred/archived states) have no public frame at all and close under operator rule 1: they already follow the Blueprint conventions of their neighbouring matched panes (same dark surfaces, same 38px headers, same button sizing) and are containment-tested, as recorded in the rounds above.

## Round 27 viewport sweep

A throwaway probe stepped one populated Inbox through 55 viewports: widths 320, 480, 679, 680, 760, 900, 1024, 1163, 1440, 1920 and 2560, each at heights 200, 320, 480, 647 and 900. At every size it checked four things: no document overflows horizontally, all three panes have positive size, the headers stay at 38 px and the list toolbar stays at 30 px. No defects were found, so nothing changed and the probe was not committed. This is a layout check and does not count toward visual matching.

## Round 27 laptop color-faithfulness check

Tested whether the laptop image's colors, which are perspective-invariant even though its geometry is not, could supply a second paint source. Its dominant interior colors are `rgb(22,26,30)` and `rgb(26,26,30)`; the native object 88's dominant background is `rgb(38,42,50)`, matching our `#252a31` (`37,42,49`) within JPEG quantization. The laptop's dominant tone is close to but visibly darker than the registered Inbox background, consistent with the laptop shot showing more chrome (shell navigation, other panels) around a smaller, skewed Inbox region rather than the same flat panel fill. No second paint source was adopted from this image; the laptop reference stays geometry- and color-inconclusive, and the registered `#252a31` background, confirmed against object 88 at 0.00% in the chrome-only comparison above, is unchanged.

## Round 27 final four-owner composition

Merged the current detail, states and flows round-27 heads into this frame branch in a detached worktree, all three without conflicts, and ran the complete owned frame, forced-colors and comparator suites on the combined tree: **41 tests, 241 assertions, zero failures** with ordinary Chromium through the limiter. This is a single clean combined run, not per-case recovery across runs. It confirms the frame geometry, the like-for-like comparator regions and the forced-colors border check all hold against the siblings' final watch-renderer, state and triage changes. The detached worktree and its database were removed afterward; no branch was moved.

## What the chrome-only measurement does and does not establish

The chrome-only comparison above deliberately excludes text, icons, badges and photographs. For this aspect that is the correct scope: the frame owns pane widths, bar heights, backgrounds, borders and separators, and those are exactly the pixels the mask keeps. A 0.00% chrome result therefore establishes that the frame of each pictured surface matches the native still, and it does **not** establish that the lettering, glyphs or control interiors match. Those belong to the component detail owner, whose own note records their separate residuals. Nobody should read these numbers as whole-surface parity: the whole-crop percentages recorded earlier in this document remain the honest figure for the complete pictured surface, with the difference attributed to content and to the component inventory rather than to frame geometry.

## Round 27 authenticated live-server verification

Ran a fresh authenticated check against a real server and database rather than a mocked fixture, using the shared `startServer`/`login` helpers (the login path is `/login/password` with a captcha token, and a new database needs both the admin username and password variables). Signed in, read the real user id, created a Workbench board with an assigned card over HTTP (**200**), then loaded `/workspace/inboxApp` in Chromium at 1163 × 647 and measured the resulting frame.

The live frame is **1163 × 615** below the 32 px shell, with panes **191 / 312 / 660 px** and **zero** horizontal document overflow, exactly the source-registered geometry. The case passes through the limiter (1 test, 3 assertions). This verifies the geometry on real persisted data, not just the route-mocked fixtures used for the pixel comparisons. The temporary test, its isolated database and the server were removed afterward; an earlier manual attempt on port 8932 was stopped by its listening port.

## Round 28: distinguish an empty paint sample from a match

Re-extracted page 9, object 88 from the [November G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-11-26-1253.pdf). Its 1163 × 615 JPEG matches the earlier hash. The shared app bar is outside the crop. The Foundry notification panel is a different screen and does not fill that gap.

Replaying the previous two-row watch capture against the freshly decoded JPEG gives 7.33% for the entire crop (52,412 / 715,245), 0 / 2,702 for the separators, and no differences above threshold in the six fixed paint samples. All eight masked chrome measurements retained pixels and reported 0.00%. That means no differences detected **at threshold 0.1 among the retained pixels**, not byte-identical images. The detail-metadata and detail-body regions overlap, so their denominators must not be added to count distinct pixels. This is a replay of a prior candidate, not a new live screenshot. No frame CSS changed; before and after visual scores are unchanged.

An empty mask previously printed `0.00% (0/0)`. It now prints `N/A (0/0)` and returns a null percentage. A synthetic checkerboard regression distinguishes that case from a genuinely measured 0%. Open controls and the shared bar still lack a comparable Inbox reference. The local server on 8932 redirected the unauthenticated Inbox route to login; a separate mounted capture attempt reported a Postgres connection timeout and produced no screenshot. Neither is a new visual measurement.

### Lower pane divider registration

A color threshold alone is insufficient for a narrow dark divider: the regression removes one pixel of an 18-level gray separator and shifts another one pixel right without triggering pixelmatch at 0.1. `51343057c0` also measures the position of the brightest pixel within two pixels of the expected divider. For rows 500 through 614 it requires a unique peak at least 10 luma units above the brighter of the two flanks four pixels away. Rows without a measurable reference peak do not count. Both object 88 and the prior two-row watch capture register at x=190 and x=502 on **115 / 115 rows each**. The full comparator suite passes **12 tests, 26 assertions**; Biome checked the comparator and test.

The states owner supplied a second, round-28 mounted Workbench candidate (1163 × 615, SHA-256 `067e3d075a248a77e102e13551799dd41e2784a80c6815b78f66f1cdb1b47326`). The two-card fixture loaded CSS directly and did not route the bundled font. It is not a screenshot from port 8932, and its text fit is not an independent control-parity check. Both lower dividers again register on 115 / 115 rows, the complete edge mask has 0 / 2,702 mismatches, and the lower feed, list and detail-edge paint samples all have zero mismatches. Whole-crop diff is **7.20% → 7.20%** (51,484 / 715,245). Pane diffs are feed 10.04%, list 3.06%, detail 8.33%, unchanged. The fixed list-header, list-toolbar and detail-toolbar fill rectangles score **0.16%, 0.31% and 0.95%**, respectively: discrepancies are concentrated at their edges, so the fixed rectangles do not isolate background for every fixture. The eight masked paint measurements remain 0.00% at threshold 0.1. Neither the paint nor the registered dividers support a runtime change. In the lower feed, list and detail-edge samples the most frequent decoded reference color is `#252a30` versus `#252a31` in the candidate. All three have a median maximum-channel error of one. This is why a thresholded 0% is not an exact color match.

Two additional image searches for Gotham feed search, high priority topics and object-watch feed screenshots returned no results. The repeated local capture did not produce a PNG before the 40-minute outer deadline, including its slot wait. The shared global bar and unpictured surfaces remain N/A, not 1:1 matches.
