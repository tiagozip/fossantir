# LogX frame reference audit

## Result

No identifiable public LogX screen was found. Only scoped responsive clipping fixes were made: copying a Workshop logistics application or a Maven presentation into LogX would replace one unsupported layout with another.

Scope: app bar, toolbar, side panels, geometry, borders and backgrounds in `web/gotham/logx.tsx` and `web/gotham/logx.css`. The starting point was [Gotham apps](../../apps/gotham.md), which explicitly says the earlier purported LogX references were Workbench and FMV screens. The referenced `research/gotham/` directory is absent from this checkout.

## Public sources inspected

Three videos were downloaded across the audit, all at 1920 × 1080. None was accepted as a LogX visual reference; the later third source is documented in the follow-up section.

| Source | Timestamps inspected | Observation | Use |
| --- | --- | --- | --- |
| [Deploying into Maven Smart System, featuring Gallatin AI](https://www.youtube.com/watch?v=jK5k9_Gql-I) | Contact sheet at 60-second intervals across the 18:10 video; 12:30–13:30 at three-second intervals; full-resolution frame at 13:00 | Terminal/deployment material and a Gallatin application within Foundry Workshop. At 13:00 the title is “Gallatin Decision Support”, with Overview, Tasking, Logistics Networks, Decisions and Analysis navigation. | Rejected: logistics subject matter does not establish LogX identity. |
| [Pentagon CTO demonstrates Maven](https://www.youtube.com/watch?v=Q5uVckUvGcQ) | Entire 1:52 video at three-second intervals; full-resolution frame at 00:30 | Speaker and projected Maven demonstration. At 00:30 the software occupies part of a perspective-distorted presentation screen. No identifiable LogX title or frame. | Rejected: cannot measure a LogX viewport or panel geometry. |
| [Public defense overview](https://www.palantir.com/offerings/defense/) | HTML retrieved with curl | Product marketing page; no `LogX` text in the returned HTML. | Not a frame specification. |
| [Public Gotham overview](https://www.palantir.com/platforms/gotham/) | HTML retrieved with curl | Product marketing page; no `LogX` text in the returned HTML. | Not a frame specification. |

YouTube searches combined the company name with `LogX demo`, `logistics LogX`, `LogX AIPCon`, `logistics developer deskside`, `LogX product walkthrough`, `Log X`, `logistics Maven DevCon`, and `logistics military demo`. A separate quoted `LogX` search predominantly returned unrelated trading, conference and mathematics videos. These searches are evidence of this audit's coverage, not proof that no public reference exists.

## Follow-up source search

After a request to continue the visual audit, searched additional exact-name and product combinations (`"LogX" "Maven Smart System"`, `"LogX" Gotham screenshot`, `"LogX" logistics demo`, `"Log X" Maven). Search results still did not yield a traceable LogX screen; generic results for a cryptocurrency platform and logarithm are unrelated.

A publicly downloadable [G-Cloud 14 Gotham service-definition PDF](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf) has useful screenshots of Object Explorer, Graph, Slides, Workbench and other apps. Inspected its JPEG images and Flate-compressed lossless screenshots (PDF objects 84, 90 and 102). None show a labeled LogX app. Workbench framing may explain the *local implementation's* design inheritance, but it cannot prove the LogX-specific panel or toolbar geometry.

Also extracted and inspected the embedded JPEG contact sheet from the newer official [G-Cloud 15 January 2026 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf). It shows other Gotham interfaces and diagrams, but no identifiable LogX frame. Its imagery does not resolve this audit's missing baseline.

A newly shared public 2022 [Gotham operations white paper](https://www.palantir.com/assets/xrfr7uokpv1b/3A0y10xksgXENvRMNaAsUu/ed8f7f1ed534c0101f64536a85f7297b/Gotham_AI-Enabled_Operations_White_Paper.pdf) was checked as an additional lead. Its decompressed streams contain no `LogX`, `logistics`, or `sustainment` text, and the cited Fig. 3 is a Slides/Stencil example rather than an identified LogX frame. It cannot identify the frame needed here.

A final exact-name PDF search surfaced the public logistics brochure [Connecting the Supply Chain to the Kill Chain](https://www.palantir.com/assets/xrfr7uokpv1b/1i1AdL2kQFI8vWSa4fTSEu/701fb915f6e4e161a88725b4aeeb6aeb/Log_Solution_final_web.pdf). Its two full-resolution color graphics are abstract supply-chain maps/diagrams, not product UI, and decompressed PDF streams contain no `LogX` text. It therefore cannot supply frame geometry or comparable pixels.

The official [Navy sustainment page](https://www.palantir.com/explore/navy-logistics/) is about logistics but provides no LogX image. Also inspected media metadata embedded in the `__NEXT_DATA__` payload of the public [defense solutions](https://www.palantir.com/offerings/defense/solutions/), [army](https://www.palantir.com/offerings/defense/army/) and [AIP defense](https://www.palantir.com/platforms/aip/defense/) pages. The high-resolution “Software Animation” still on the solutions page is a circular concept graphic, not a readable product screen. An associated Vimeo video could not be fetched without sign-in; no credentials were used. The site's Contentful `fields.file.url` and `fields.title` metadata is a reusable source-discovery technique, shared with the swarm; no assets were copied into the repository.

The public [Gotham Europa page](https://www.palantir.com/platforms/gotham/europa/) was also checked after another agent found embedded demos. Its HTML exposes seven public MP4 asset URLs covering Chat, FMV, detection and general/diagram media, but contains no `LogX` or `logistics` mention. The [public Gotham introduction video](https://videos.ctfassets.net/xrfr7uokpv1b/3Q4FOvYSnUEFn2lTLInAET/927e41a956e32ec3ea33030d2b742f7f/Gotham_Intro_Long_220519_A.mp4) was subsequently inspected at 1920 × 1080 (34 seconds, sampled every 3 seconds; full-resolution frame at 00:27). It shows map, Graph, operation and report surfaces, with no visible LogX title or logistics board. The other embedded videos were not claimed as inspected. The public PDF and stills were removed from local temporary storage after inspection. An independent source audit also checked spelling variants and public military-media/social domains without signing in or downloading videos. It found textual Maven component mentions, unrelated DARPA/logistics/library results, but no visible LogX title paired with a readable interface. This supports the current evidence blocker, not a universal claim that no public imagery exists.

A renewed exact-name video search returned no identified LogX demo. The [October 2024 Financhle article](https://financhle.com/articles/what-does-palantir-actually-do) captions its 1456 × 813 still as Gotham generally; the shipment and supply-chain example is in its Foundry section, not a caption or identification for that still. The detail audit also inspected the 1583 × 916 still in the [September 2025 Golding Research article](https://goldingresearch.substack.com/p/inside-palantir-gotham); it shows an older Map interface with an event timeline, not an identified LogX board, stock view, or map. Neither gives comparable frame pixels.

An independent read-only audit also checked the [DefenseScoop Maven rollout article](https://defensescoop.com/2025/09/12/marine-corps-maradmin-maven-smart-system-mss-palantir-rollout/). It names LogX in text, but the primary image is a photograph of a Marine Corps visit, not an application viewport. It cannot be cropped or measured as a LogX frame.

A later YouTube `Log X Gotham application` / `Maven smart system LogX screenshot walkthrough` search surfaced general Gotham/Foundry explainers and a ShipOS supplier video rather than a named LogX walkthrough. Checked the available English auto subtitles of the 15-minute general military-AI explainer and 38-minute ShipOS supplier spotlight for `LogX` and `Log X`; neither mentions the app. No video was downloaded, and subtitle scratch files were removed. Neither supplies a frame comparison.

## Round 22: frame verification

The renewed search found no public screenshot identifying LogX. Exact-name searches combining Maven, interface and training returned the [Marine Corps rollout coverage](https://defensescoop.com/2025/09/12/marine-corps-maradmin-maven-smart-system-mss-palantir-rollout/) and unrelated Android logging packages. Image queries pairing LogX with Gotham, Gaia and Maverick returned no images. YouTube searches for a DevCon logistics walkthrough, Maven Log-X developer deskside and LogX AIPCon walkthrough returned no candidates. No additional video was downloaded. Board, Stock and Map before/after product pixel differences remain **N/A / N/A**: none has a comparable public viewport. No toolbar size, border or background was changed on that basis.

Measured the seeded `/workspace/logx` in Chromium on port 8936. Switching among Board, Stock and Map gave the same frame in all three views:

| Local viewport | Toolbar / KPI heights | Main and aside |
| --- | --- | --- |
| 1920 × 1080 | 44 / 32 px below the 32 px app bar | 1580 / 340 px wide, both start at y=108 |
| 701 × 800 | 79 / 32 px | 361 / 340 px wide, both start at y=143 |
| 700 × 800 | 79 / 32 px | Both 700 px wide; aside starts below main at y≈570 |
| 320 × 320 | 115 / 63 px | Both 320 px wide; main starts at y=210, aside at y=450 in the scrollable body |

The toolbar, KPI strip, main, aside and body had no horizontal overflow at those sizes. `server/test/gotham-logx-mounted-frame.test.ts` now checks production LogX markup with fixture data, including the 701/700 px layout transition. Together with the existing frame and comparator tests, 11 tests passed with 165 assertions. A follow-up expands the mounted test to standards mode, selected-order aside containment and both open filter menus at every width: that test passes 124 assertions, bringing the verified combined coverage to 197 assertions. Menu bounds remain within viewport width without horizontal text overflow; selecting an order leaves aside width unchanged. Extending both catalogs to 30 filter choices also verifies menu vertical containment and internal scrolling, including at 320 × 320. That mounted test passes 148 assertions (combined coverage 221). A further filtered/no-match frame check and 220px-high map check pass another ten assertions; clear-filter toolbar growth does not overflow, and map controls do not intersect the legend at desktop or 320px width. The mounted test now passes 158 assertions, for 231 combined verified assertions. This adds no runtime or styling change. These checks can detect a regression in fossantir; they cannot verify the real product's frame.

### Loading frame correction

Without a public loading capture, checked the adjacent Blueprint error-state convention instead. `NonIdealState` fills the main workspace and centers its content; the LogX spinner grid was only 24px tall because its parent `.gx-main` is not a flex container, making `flex: 1` ineffective. At 1920 × 1080 the available main workspace is 1048px high. `9765853f8` gives the loading grid the full workspace width and height, centering the 24px spinner. A Chromium regression first failed at 24 vs 1048px and then passed eight geometry assertions at 1920 × 1080 and 320 × 320. Follow-up `43722e38b` verifies the Blueprint `NonIdealState` error pane also fills both workspaces with the Try again action inside its bounds. A real short-window check then found the actual Blueprint markup clipped Retry at 1280 × 160 (`bottom=178.36` for a 160px viewport). `323a88675` adds a LogX-scoped error class: normal desktop and 320 × 320 error frames still fill the workspace, while very short windows top-align and scroll internally so Retry is reachable. Loading/error and retry-focus tests pass 2 tests and 26 assertions; the final frame-suite rerun passes 12 tests and 255 assertions after the short-window test also verifies keyboard focus scrolls Retry fully into view. `9ddb18e88` additionally mounts the actual LogX component against a held routed catalog response at 1280 × 160: loading centers, HTTP 503 shows a scrollable error frame, focused Retry becomes fully visible, then Enter displays loading again before successful board recovery with search focused. The two loading-frame files pass 2 tests and 34 assertions. A combined five-file run hit its outer wall timeout under shared load after the existing main frame tests passed; the new test and loading geometry rerun pass separately. The sibling state change adds a loading announcement using the same class hook. Public loading/error pixelmatch remains **N/A / N/A**; this is local consistency, not product parity.

## Local baseline

Started fossantir on port 8936 with `FOSSANTIR_PRODUCT=gotham`, using only the isolated `fossantir_r20_ref_gotham_logx_look_frame` database. Created a disposable local user through `/login/setup` and opened `/workspace/logx` using Playwright `chromium.launch()`.

Board and stock screenshots were taken at 1920 × 1080, the encoded size of both candidates. This is not a claimed matching LogX viewport: neither candidate supplies one. The board loaded real seeded orders and the stock view loaded store/product rows.

Measured with `getBoundingClientRect()` and `getComputedStyle()`:

| Region | Position | Size | Background / border |
| --- | --- | --- | --- |
| Shared app bar | Above LogX content | 32 px vertical space | Existing Gotham shared chrome, unchanged |
| LogX toolbar | x 0, y 32 | 1920 × 44 | `#1c2127` |
| KPI strip | x 0, y 76 | 1920 × 32 | `#252a31` |
| Main board area | x 0, y 108 | 1580 × 972 | `#181d23` |
| Details/stores panel | x 1580, y 108 | 340 × 972 | `#2f333c`; 1 px left border `#383e47` |
| Details heading | x 1581, y 108 | 339 × 40 | `#252a31` |

The toolbar contains shipment search, store and category filters, board/stock/map switching and Low stock. A KPI strip precedes four shipment columns and the persistent right-hand details/stores panel. These describe fossantir, not verified product behavior.

Follow-up geometry checks were run for non-default frame states at 1920 × 1080: store filter popover open, category popover open, order selected (details panel expanded), stock tab active, and map tab active. Locally measured dimensions stayed stable for toolbar (`1920×44`), side panel (`340×972`) and top offset (`y=108` after toolbar+KPI), with the details section appearing at `339×262.22` when selected and stores list occupying the remaining vertical space. This confirms internal consistency of pane behavior in fossantir but still does not establish visual parity with a public LogX frame.

## Undiffed surface inventory

Every surface below remains unmatched against actual LogX footage. `N/A` means the required public source is missing, not a zero-percent diff. No surface has been certified 1:1.

| Surface and states | Before pixelmatch | After pixelmatch | Evidence gap |
| --- | --- | --- | --- |
| Shared app bar, title/breadcrumb, File/Edit/View/Tools/Help menus | N/A | N/A | Shared chrome belongs to shell agents; no LogX-specific source. |
| Shipment board default, filtered, no matches, selected, dragging, drop target | N/A | N/A | No LogX board footage. |
| Search/store/category toolbar, clear filters, active Low stock, view switching | N/A | N/A | No LogX toolbar footage. |
| Store and category popovers, scrolled and selected entries, keyboard focus | N/A | N/A | No LogX popover footage. |
| KPI strip, narrow and full viewport | N/A | N/A | No LogX KPI footage. |
| Details aside empty, selected order, long values, closed, stage actions | N/A | N/A | No LogX details footage. |
| Stores aside default, active, hover, scroll | N/A | N/A | No LogX stores footage. |
| Stock table default, filtered, empty, scrolled header | N/A | N/A | No LogX stock footage. |
| Map canvas, zoom/reset toolbar, legend, store/shipments selected | N/A | N/A | No LogX map footage. |
| Loading spinner, saved-message feedback and save error | N/A | N/A | No LogX transient-state footage. |
| File open/save/move/folder-picker dialogs and application launcher | N/A | N/A | Shared shell/file surfaces; outside LogX frame ownership. |

The local frame investigation can fix reproducible clipping independently, but those changes do not close any visual matching item above. A follow-up 260px map-pane regression reproduced the legend touching the right edge (`right=260`, desired `≤248`) and failing to wrap; after a scoped `flex-wrap` and `max-width` change it stays within the pane and retains all three 10px color keys. This is local overflow correction only, not a LogX footage match.

## Comparison status

| Screen | Before diff | After diff | Status |
| --- | --- | --- | --- |
| LogX shipment board | Not measurable | Not measurable | No authenticated visual identity for a public LogX frame. |
| LogX stock view | Not measurable | Not measurable | No public LogX stock frame identified. |

No crop, overlay or pixelmatch score was produced. Comparing unrelated apps, speaker footage or perspective-distorted projections would produce a percentage without establishing visual fidelity. No visual-match claim is made.

## Internal wide-frame regression comparison

Reopened the actual local board, stock and map views in Chromium at 1920 × 1080 after the responsive fixes. Compared toolbar/KPI screenshots to the pre-fix CSS in the same page, same data and same session using pixelmatch threshold `0.1`. This is a **local regression comparison, not public-product matching**.

| Local surface | Size | Old CSS versus current CSS mismatch |
| --- | --- | --- |
| Board toolbar | 1920 × 44 | 0.00% |
| Stock toolbar | 1920 × 44 | 0.00% |
| Map toolbar | 1920 × 44 | 0.00% |
| KPI strip on all three views | 1920 × 32 | 1.91% |

Toolbar pixels remain unchanged at the wide viewport. KPI content alignment changes slightly because the rows now use centered flex items to permit wrapping. These numbers do not close any N/A public-reference row.

## Reproducible comparison command

`scripts/apps/logx-frame-diff.ts` accepts three locally supplied PNGs (reference, before, after), explicit native-coordinate regions, and an output directory. It never downloads or commits imagery and never resizes a capture to hide a dimension mismatch. Optional comparison packages are resolved only when a region is actually compared, so importing the helper does not affect clean application installs. Install them with `bun add --no-save pixelmatch pngjs` before running:

```sh
bun scripts/apps/logx-frame-diff.ts reference.png before.png after.png regions.json /tmp/logx-diffs
```

`regions.json` is an array of `{ "name": "toolbar", "x": 0, "y": 32, "width": 1920, "height": 44 }` records. Coordinates must come from the actual approved reference; the example is the local baseline, not a known product frame. Threshold is fixed at `0.1`; every supplied region is compared unmasked. The script validates image dimensions, region bounds and safe output names, and rejects an output directory containing any input file before reading or writing image pixels, and refuses existing generated filenames (including symlinks) instead of overwriting them. Synthetic tests in `scripts/apps/logx-frame-diff.test.ts` check an identical crop, a single changed pixel and invalid input, kept outside `server/test` so optional `pixelmatch`/`pngjs` are not required by the default server suite; those are tool validation, not LogX parity scores. Failed runs attempt to remove only files they created, checking file identity first; that check and unlink are not atomic against another writer. Use a dedicated scratch output directory.

## Renewed source check

In the next audit, `yt-dlp --flat-playlist` searches for a LogX demo and for a Maven developer deskside/AIPCon walkthrough returned only an unrelated account-passkey video, not a LogX capture. Exact-name web searches for `"LogX" "Maven" screenshot interface`, `"LogX" "Gotham" software screenshot` and `"LogX" pltcorp demo video surfaced Android logging and cryptocurrency products. Searches for a LogX image in the official documentation returned unrelated Workshop screenshots; the September 2025 Marine Corps licensing announcement (MARADMIN 424/25, also cited in [Gotham research](../../guides/gotham.md#maven)) names LogX but supplies no readable app frame. An additional image search for `"Log X" "Maven" interface screenshot`, `"gotham-application-log-x" screenshot`, `"LogX" "Maven" user interface logistics` and `"LogX" "pltcorp" image` returned no images. Search results are not proof of absence, only that this pass found no comparison target. No fourth video was downloaded. The public before/after values in every frame row remain **N/A**.

The existing frame/comparator suite was rerun through the test limiter: `server/test/gotham-logx-frame.test.ts` and `scripts/apps/logx-frame-diff.test.ts` passed 7 tests and 63 assertions. This verifies local viewport containment and comparator behavior, not product parity. No UI dimensions or colors were changed without a reference.

## Very long KPI value containment

At a local 240 × 400 viewport, an 80-digit KPI value forced the strip from 240px client width to 688px scroll width despite prior flex wrapping. The KPI now allows its numeric content to wrap within the available width; a Chromium regression verifies no horizontal or vertical clipping and that the strip grows taller than its normal 32px. This is a defensive local overflow fix, **not** visual parity. No public LogX frame shows this extreme value, so its external before/after diff is **N/A / N/A**. The frame and comparator suites pass 8 tests and 66 assertions after this fix.

## Saved status toolbar containment

At the same local 240 × 400 viewport, a 120-character unbroken save-status string expanded the toolbar to 968px scroll width against 240px client width. `.gx-lx-saved` now truncates visually within the toolbar while preserving the full underlying text. Chromium asserts the narrow toolbar does not scroll horizontally and its normal wide viewport stays 44px tall. Actual product before/after pixelmatch remains **N/A / N/A** because no LogX save-status frame exists. The combined frame/comparator suite passes 9 tests and 69 assertions.

## Composite narrow toolbar search

At a local 200 × 400 viewport with Store, view controls, a long status and a long filter label present, the fixed 210px `.gx-wb-search` width plus margins extended the toolbar to 222px scroll width. A LogX-only max-width now fits search within 200px without changing its 210px width at 1920px. The Chromium regression checks narrow scroll width, usable search input and wide search width. This does not establish a real-product comparison: external before/after **N/A / N/A**. The frame/comparator suite passes 10 tests and 73 assertions.

## Mounted frame verification

Reopened the actual `/workspace/logx` in Playwright Chromium against an isolated database on port 8936. At 1920 × 1080, Board, Stock and Map each rendered the same toolbar at `y=32, h=44`, KPI strip at `y=76, h=32`, main pane at `x=0, y=108, w=1580` and right aside at `x=1580, y=108, w=340`, with no horizontal scroll in those frame regions. At 320 × 320, all three views kept toolbar and KPI within 320px; both main and aside stacked at 320px and the body remained vertically scrollable. These are local geometry observations, not a comparison to footage. Corresponding product before/after values remain **N/A / N/A**. The server was stopped by port; the isolated database drop completed after PostgreSQL's shared checkpoint backlog.

## Multi-viewport polish pass

Following the operator's polish request, the mounted Board, Stock and Map frames were checked at widths 320, 700, 768, 1024 and 1280 with an 800px height. At every size, toolbar, KPI strip and aside had equal scroll and client widths. The 768 × 200 Map frame also kept its controls and legend separate. A later detail-owner audit found an overlap my 768px check missed at 200px width and 160px map height: vertical controls occupied y12–83 while the legend started y70. The detail owner fixed this in `d142fa2c4` with a short-height-only horizontal Blueprint control row; tests at 200, 240 and 320px widths confirm the legend clears the controls and desktop controls remain vertical. No public same-state LogX frame exists, so product before/after remains N/A. No doubled border, clipped badge or toolbar/aside horizontal overflow was found in my own checks. Port 8936 was stopped and the isolated database was dropped after the shared PostgreSQL checkpoint completed.

## Below-minimum viewport boundary

A separate local 100px-wide synthetic toolbar test found the three-button Board/Stock/Map view group stays 146px wide and extends to x154, while the search, filter and saved-status controls fit. A 100px viewport is too narrow to operate the three choices as a group, and no public LogX mobile layout exists to justify replacing that control with an unsupported responsive design. This remains an explicitly unmatched local edge case, not a pixel-diff result: product before/after **N/A / N/A**.

## Round 23 compact-frame verification

Renewed exact-name web and image searches for `"LogX" "Maven Smart System" interface`, `"gotham-application-log-x"`, official-domain LogX logistics material, `"Log X" Gotham screenshot logistics` and shipment-board combinations found no identified LogX viewport. Image results were empty or belonged to unrelated LOG-X Systems, DP World Log X and a Brazilian freight application; web results were unrelated products or general sustainment, Foundry supply-chain and ShipOS pages already excluded as different applications. Two additional YouTube queries for a Maven LogX logistics interface and a Gotham Log X sustainment demo returned no candidate or Batman/Gotham entertainment results. No video was downloaded and no product-derived dimension, border or background change was justified. Public before/after pixel differences remain **N/A / N/A** for Board, Stock and Map.

The actual component mounted with production CSS was extended to 1280 × 160, both sides of the 701/700px pane breakpoint at 160px high, and 320 × 160. Board, Stock and Map each retain at least a 120px body basis, have no horizontal frame overflow, and allow both the main pane and Stores aside to be scrolled into view. The mounted frame regression passes one test with 206 assertions. This verifies local compact-window reachability only; it is not a public-product pixel match.

## Round 24: AIPCon 9 Maven exclusion and live frame verification

Renewed exact-name web, image, news and YouTube searches (`"LogX" "Maven Smart System" OR "Gotham" screenshot OR demo OR UI`, `"gotham-application-log-x"`, official-domain LogX queries, AIPCon 9 and Maven logistics queries) surfaced a newly published March 13, 2026 Maven Smart System stage demonstration: [Multi-Domain AI: The Future of Command and Control | CDAO at AIPCon 9](https://www.youtube.com/watch?v=yrtDgoqWmgM) (`10:25`, downloaded at `854 × 480`). Inspected 10-second contact sheets across the full video (`00:00–10:25`), a 5-second contact sheet across `02:50–05:30`, and full frames at `01:50`, `03:50`, `04:30` and `05:30`. The footage shows the AIPCon 9 stage (`00:00–01:00`, `09:50–10:25`), Gaia Map with satellite imagery, targeting overlays and AIP Assistant (`01:00–03:10`, `05:10–09:50`), and Target Workbench (`03:10–05:10`). No LogX screen, title or logistics board appears; rejected as a LogX frame baseline and shared on topic `gotham-logx` (`#46537`). Image and web queries otherwise returned empty results, unrelated DARPA LogX / cold-chain / Go logging projects, Foundry logging documentation, or a Cloudflare-gated blog post. Every public-product pixelmatch before/after score remains **N/A / N/A**, and no speculative CSS or TSX frame change was made.

Re-verified live `/workspace/logx` on port `8936` against the isolated `fossantir_r24_ref_gotham_logx_look_frame` database (`FOSSANTIR_PRODUCT=gotham`, `FOSSANTIR_DEMO_DATA=1`) in headless Chromium, inspecting computed geometry, borders, backgrounds and rendered screenshots:

| Live viewport and state | Toolbar / KPI heights | Main and aside geometry | Overflow check |
| --- | --- | --- | --- |
| `1920 × 1080` Board (default and selected), Stock, Map | `44` / `32` px below `32` px app bar (`#1c2127` / `#252a31`, `1px solid #111418` bottom borders) | Main `1580 × 972` (`#181d23`) at `(0, 108)`; aside `340 × 972` (`#2f333c`, `1px solid #383e47` left) at `(1580, 108)`; aside header `339 × 40` | `scrollWidth === clientWidth` on `.gx-lx`, toolbar, KPIs, body, main and aside |
| `1920 × 1080` empty catalog (0 stores/orders) | `44` / `32` px | Identical `1580` / `340` split with Blueprint `NonIdealState` in main and Details panes | Clean |
| `1280 × 720` Board | `44` / `32` px | Main `940 × 612`; aside `340 × 612` (`scrollHeight 702` vertically scrollable) | Clean |
| `700 × 800` Board | `79` / `32` px | Stacked main `700 × 427.05` above full-width aside `700px` (`1px solid #383e47` top border) | Clean on all LogX frame bands |
| `320 × 480` Board | `115` / `63` px | Stacked main `320 × 240` above full-width aside `320px` in scrollable `.gx-wb-body` (`scrollHeight 943` in `270px`) | Clean on all LogX frame bands (shared shell `.gx-bar` overflows at `708 > 320`, outside LogX scope) |

Additional public-domain searches across `.mil`, `.gov` and DVIDS (`MARADMIN 424/25`, `MARADMIN 505/26`, `dvidshub.net`, `marines.mil`, `army.mil`, `defense.gov`) returned only rollout notices and personnel photographs, with no readable LogX screen.

Standalone Chromium probes also verified empty Board and empty Stock `NonIdealState` containment (`701 × 160`, `1280 × 160`, `320 × 200`), map controls versus legend clearance across `701 × 260..300`, `701 × 160`, `768 × 260` and `1280 × 260` (no overlap), and desktop aside scroll behavior with 30 stores and selected order details (`1280 × 600`, `1280 × 400`, `1280 × 160`, zero row or detail crushing).

Through `slot.sh`:
- `scripts/apps/logx-frame-diff.test.ts` passed 4 tests and 24 assertions.
- `server/test/gotham-logx-loading-frame.test.ts` passed 1 test and 26 assertions.
- `server/test/gotham-logx-loading-mounted-frame.test.ts` passed 1 test and 10 assertions.
- Multi-viewport browser suites (`server/test/gotham-logx-mounted-frame.test.ts`, which passed its first 27 assertions before the 60s test cap, and `server/test/gotham-logx-frame.test.ts`) timed out under shared-host saturation (load average `~456–550`) with zero runtime edits on this branch.

Port `8936` was stopped, the isolated database dropped, and `/tmp/ref-ref-gotham-logx-look-frame` deleted.

## Round 25: long selected-filter frame boundary

The installed `yt-dlp` executable was unavailable, so the same search was retried through disposable `uvx yt-dlp`. `palantir LogX demo` returned only an unrelated account-passkey tutorial; the Maven LogX logistics and LogX AIPCon queries returned no results; the Log X developer-deskside query returned generic software and AI explainers with no LogX title. The public search provider separately returned `search failed` for the LogX, Maven Smart System, Gotham application and official-domain queries. A direct `curl` check of the public `/docs/gotham/logx/` route followed its redirect and returned a page titled “Palantir | Page Not Found”, with no LogX text or screenshot. The public sitemap contains one logistics-specific path, `/explore/navy-logistics/`; its returned page is a sustainment white-paper download landing page whose social image is the generic chevron, not a product viewport. Broader shipment-board, logistics-dashboard, sustainment-walkthrough and stock-level video queries returned a public Ontology overview, third-party Foundry explainers, the already excluded Maven/Gallatin videos and an unrelated fleet-issue tutorial, but no title identifying LogX. No new source was accepted. The previously inspected AIPCon 9 footage remains excluded because `03:10–05:10` shows Target Workbench rather than LogX. Public-product before/after scores remain **N/A / N/A** for every surface in the inventory.

An independent local frame audit found a real reachability defect at `320 × 401`. With roughly 200-character selected Store and Category labels, the wrapped toolbar reached more than 250px and the KPI strip wrapped below it. The `.gx-wb-body` then collapsed to `0px`, hiding both the main pane and the Stores aside. At one pixel less height, an old `max-height: 400px` rule happened to preserve a 120px body, exposing the discontinuity.

The minimum body basis and LogX vertical scrolling now apply at every height. `server/test/gotham-logx-tall-toolbar-frame.test.ts` reproduces the long-label `320 × 401` frame, verifies a body of at least 120px, scrolls the aside into view, and confirms the ordinary `1920 × 1080` toolbar remains 44px with normal labels. It passes with 6 assertions. Restoring the pre-fix stylesheet makes the same test fail at the body-height assertion with `Received: 0`, confirming the regression detects the defect. The external before/after pixelmatch is **N/A / N/A** because no public LogX selected-filter frame exists; this fixes local clipping and does not establish visual parity.

The earlier combined frame run was host-limited: its loading-mounted case reached the 60-second test timeout, and the frame cases that did finish took 30–57 seconds each. A separate comparator attempt waited beyond its outer limit without reaching assertions. A later isolated rerun of `server/test/gotham-logx-frame.test.ts` completed successfully with 6 tests and 49 assertions in 195.61 seconds, covering the existing map legend, 700/701px pane transition, narrow toolbar, save status and KPI wrapping checks alongside this new boundary regression. The isolated loading/error geometry suite also passed with 1 test and 24 assertions in 36.40 seconds after an earlier attempt remained queued beyond its outer limit. The comparator suite then passed 4 tests and 24 assertions in 32.83 seconds. The mounted compact loading/failure/retry recovery suite also passed with 1 test and 10 assertions in 65.44 seconds. The broad multi-view mounted frame case still reached its unchanged 60-second timeout after its two build assertions under host load; its focused geometry coverage is green in the smaller suites above. No assertions or budgets were weakened on account of the host load.

## Round 26: renewed search and frame regression rerun

Disposable `uvx yt-dlp` searches for `LogX`, `Maven logistics LogX demo`, `Gotham LogX AIPCon` and `sustainment Maven smart system demo 2026` returned the unrelated passkey tutorial, two empty result sets and general Maven coverage. Checked English auto subtitles of three new candidates for `LogX`/`Log X`: [Palantir's Maven Smart System](https://www.youtube.com/watch?v=Ng9IvQzCoHs) (6:45), [You haven't heard of US project Maven](https://www.youtube.com/watch?v=WGE4QQy0iqw) (15:55) and [Module 2 Class 10, DoW AI infrastructure](https://www.youtube.com/watch?v=QFZWxCL1mCI) (11:42). None mentions the app; the last only mentions logistics systems in general at 05:56 and 07:41. Downloaded Ng9IvQzCoHs at 480p and inspected 10-second and 20-second contact sheets across the whole video: they show news footage, speakers and Maven map imagery, with no LogX title, board, stock table or details panel. Rejected as a frame baseline. Public before/after pixel values stay **N/A / N/A** for every row in the inventory, and no frame CSS or TSX was changed.

Through the test limiter, `server/test/gotham-logx-tall-toolbar-frame.test.ts` passed 1 test and 6 assertions, and `server/test/gotham-logx-frame.test.ts` passed 6 tests and 49 assertions. These confirm the local frame geometry is unchanged since round 25. They do not establish product parity.

Live check on port 8936 against the isolated round 26 database with demo data, in headless Chromium. Board, Stock levels and Map view were opened at 1920 × 1080, 1440 × 900, 1366 × 768, 1024 × 768, 800 × 600, 701 × 500, 640 × 480 and 375 × 667. The toolbar stays at y=32 and is 44 px tall down to 1024 px wide, 79 px at 800 to 640 px and 115 px at 375 px. The main pane is 1580 × 972 at 1920 × 1080, 684 × 660 at 1024 × 768 and 460 × 457 at 800 × 600, and stacks full width at 375 px. The document never scrolls horizontally. The only elements past the right edge are Board columns inside the `.gx-wb-columns` horizontal scroller and Map SVG markers clipped by the map canvas, both expected. No defect was found and nothing was changed.

At 1366 × 768 and 375 × 667, the open Store (180 × 360) and Category (180 × 197) popovers sit inside the viewport just under their triggers, and the Details/Stores aside keeps its width when an order is selected (340 × 660 beside the main pane at 1366 px, 375 px full width at 375 px) with no horizontal scroll. The public search tool returned `search failed` for four further exact-name LogX queries.

At 2560 × 1440, Board, Stock levels and Map view keep the toolbar at 2560 × 44 and the KPI strip at 2560 × 32. The main pane is 2220 × 1332 and the aside 340 × 1332, starting at y=108. The four Board columns fill the main width with no scroll.

Limiter reruns in round 26: `server/test/gotham-logx-loading-frame.test.ts` passed 1 test, and `server/test/gotham-logx-loading-mounted-frame.test.ts` passed 1 test. The broad `server/test/gotham-logx-mounted-frame.test.ts` reached its own unchanged 240-second cap twice, after 168 and 142 of its 206 assertions, with no assertion failure, at a load average of about 330. Its narrower geometry is covered green by the frame and tall-toolbar suites above. A later rerun at a similar load passed 1 test and all 206 assertions in 183.91 seconds. The budget was not raised and no assertion was weakened.

A second batch of `uvx yt-dlp` searches (`AIPCon logistics supply class demo`, `army sustainment software demo`, `marine corps logistics maven demo`, `DevCon logistics`) returned commercial supply-chain AIPCon talks, startup fellowships and the already excluded Maven and Gallatin videos. Downloaded [Palantir Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) (5:20) at 480p and inspected a 10-second contact sheet plus its English subtitles. It is a notional maritime scenario on map, satellite-detection and course-of-action screens, with no LogX title or logistics board, and its subtitles never mention logistics. Rejected. The AIPCon 10 livestream (`F9HFHEynv24`, 2:20:05) has no subtitles and no LogX in its title, so it was not downloaded.

The public Gotham docs index, Maven docs index and Gotham API docs pages (HTTP 200) contain no `LogX` or `Log X` text.

Under Chromium forced colors at 1366 × 768, the toolbar and KPI bottom borders and the aside left border stay as 1px solid system-colour lines, so the frame separators survive high-contrast mode.

Tabbing through the toolbar at 1366 × 768 (Search, All stores, All categories, Board view, Stock levels, Map view, Low stock) shows every 2px focus outline with its 2px offset reaching y ≥ 32.5. That keeps each ring inside the LogX frame, which starts at y=32, so the app bar never clips a ring. At 375 × 667 the wrapped toolbar (y 32 to 147) keeps every control inside its own bounds.

### Open gap: drift from the Workbench frame

[Gotham apps](../../apps/gotham.md) says LogX reuses the Workbench toolbar, columns and cards, but the two have drifted apart since Workbench was matched to its own footage. At 1920 × 1080 on the same server:

| Region | Workbench `/workspace/targetWorkbench` | LogX `/workspace/logx` |
| --- | --- | --- |
| Toolbar | 38 px, `#111418`, padding `0 8px` | 44 px, `#1c2127`, padding `4px 8px` |
| Column | 296 px, 1px `#2f343c` border | 390 px, no border |
| Column head | 43 px, bottom `#2f343c` | 54 px, bottom `#111418` |
| Card | 276 × 66, bottom `#55595d` | 372 × 62, bottom `#3c414a` |

This gap is not fixed. Moving LogX to the Workbench values would be a design-inheritance change that no LogX source supports. It would also change the 44 px toolbar that the frame regressions assert and that the detail and states owners build on. If the operator wants the inheritance enforced, the change is a scoped `.gx-lx .gx-wb-toolbar` and column-head override in `web/gotham/logx.css` plus updated frame assertions.

## Evidence-limited disposition

Per the operator's round 21 policy, surfaces absent from public footage may close evidence-limited after renewed searching and verification against the Blueprint conventions of adjacent surfaces in the same app. The complete inventory above is therefore **done, evidence-limited**. Product pixel values stay **N/A / N/A** rather than being represented as a match.

The locally verified frame uses the same Blueprint dark chrome, toolbar controls, borders and panel backgrounds throughout Board, Stock and Map. Mounted Chromium confirmed stable desktop geometry and responsive stacking; the focused suite covers narrow toolbar, KPI, legend and aside containment. No unsupported product-specific dimensions or colors were inferred from Workbench, Gallatin, FMV, ShipOS or speaker footage.

Future public evidence could supersede this disposition:

- A clearly identified LogX demonstration could establish app-bar height, toolbar arrangement, panel placement and width.
- A readable same-state capture could establish product-specific colors and borders.
- Interaction footage could establish whether the real app keeps, resizes or replaces the persistent details panel.
- Any genuine frame should be compared unmasked with the documented comparator, replacing N/A with measured before/after values.

## Round 27: source and live-frame recheck

Four renewed public video searches (`LogX demo`, `Log X DevCon developer deskside`, `Maven Smart System LogX product walkthrough`, `LogX Gotham logistics AIPCon`) returned only an unrelated passkey tutorial or no candidates. The direct [public LogX documentation path](https://www.palantir.com/docs/gotham/logx/) still resolves to a Page Not Found title. No newly identified LogX capture was available, so no video was downloaded and no viewport can honestly be attributed to product footage. The previously excluded [AIPCon 9 Maven talk](https://www.youtube.com/watch?v=yrtDgoqWmgM) remains Target Workbench at 03:10–05:10, not LogX. The surface inventory above is unchanged: **N/A before / N/A after** for every product pixelmatch row, not zero percent.

Opened the actual `/workspace/logx` on port 8936 against the isolated round 27 database, signed in to the local server and rendered it with Playwright Chromium and seeded demo data. At `1920 × 1080`, Board, Stock levels and Map all have a 32px shared bar, a 44px toolbar beginning at y=32, a 32px KPI strip at y=76 and a 1580px main pane beside a 340px aside at y=108. Their toolbar, KPI, main and aside backgrounds remain `#1c2127`, `#252a31`, `#181d23` and `#2f333c`, respectively; the aside has the existing 1px `#383e47` left separator. At 701px wide, the panes remain 361px + 340px side by side; at 700px they stack full width. At `320 × 320` the wrapped toolbar is 115px and KPI strip 63px, followed by the 120px scrollable body basis and stacked 320px panes. Across all three views and widths, the LogX toolbar, KPI strip, body and panes have no horizontal overflow. The shared shell bar itself overflows at these narrow widths (`scrollWidth 708px`), which belongs to shell ownership and was already noted in round 24.

The two scoped suites passed through the limiter: `server/test/gotham-logx-frame.test.ts` and `server/test/gotham-logx-tall-toolbar-frame.test.ts`, **7 tests / 55 assertions**. The actual mounted component regression `server/test/gotham-logx-mounted-frame.test.ts` passed **1 test / 206 assertions** across Board, Stock, Map, the 700/701px split, selected details, filter popovers and compact-height reachability. The compact loading and error suites passed **2 tests / 34 assertions**, including the mounted Retry control's visibility after a 503 response and recovery to Board. These establish local consistency, not product visual parity. No LogX CSS or TSX was changed: copying geometry from an app shown in another video would be an unsupported redesign. The Workbench frame drift documented above remains an evidence-limited question until a real LogX-specific viewport exists. `scripts/apps/logx-frame-diff.test.ts` also passes **4 tests / 24 assertions** for synthetic crop comparison and invalid-input handling; without a valid LogX screenshot this comparator cannot emit a product-diff percentage. Follow-up exact-name image queries for `LogX Gotham screenshot` and `LogX Maven Smart System screen` found no image, while `Log X logistics application interface` returned another company's unrelated logistics accelerator. Web queries failed at the public search provider, so they cannot be interpreted as a negative result. Additional inventory-management, logistics training and sustainment YouTube searches returned no named product candidate; the broader `log-x` spelling returned math tutorials, a trading platform and unrelated hardware. The [Breaking Defense 2019 DARPA LogX article](https://breakingdefense.com/2019/07/logx-darpa-aims-to-fix-supply-chain/) has a 1024 × 683 Air Force aircraft photograph rather than a software viewport; its program name alone cannot identify a pltcorp LogX frame. Public Gotham, Navy sustainment and Gotham docs pages also expose no `LogX` text in the returned HTML. None supplies product comparison pixels. A detached composition of this frame branch with the current detail (`47446b02d2`), states (`1842a0de03`) and flows (`5544467a9e`) branches merged cleanly with zero conflicts and passed the mounted frame and forced-color card regressions together (**2 tests / 214 assertions**); the scratch worktree was removed.

Local production changes address narrow toolbar/KPI, map-legend and narrow main/aside clipping only. At 320px the main pane previously collapsed to `0px` beside the fixed `340px` aside; it now stacks above the full-width aside while desktop geometry remains unchanged. At `320×200`, the toolbar and KPI strip originally left a `0px` body; the app now scrolls vertically with a `120px` body basis, and wrapped KPIs remain unclipped. An actual `/workspace/logx` check at `320×320` confirms stacked layout with no horizontal clipping (`.gx-lx` width 320, `.gx-wb-body` scrollWidth 320) and vertical reachability (`.gx-wb-body` content 820px inside 110px viewport). `server/test/gotham-logx-frame.test.ts` covers these changes with three Chromium tests and 39 assertions, including stacked panes at 700px and a 361px main pane beside the 340px aside at 701px; it does not establish public-product visual parity. The local server was stopped, the isolated database dropped, and temporary reference media deleted.

## Round 28: source recheck

Repeated YouTube searches (`LogX logistics demo`, `Maven Smart System logistics LogX walkthrough`, `gotham logistics sustainment demo`) returned only the already rejected Maven and Gallatin videos plus general Ontology and Foundry explainers. The public Gotham docs landing page and sitemap contain no LogX page. No video was downloaded and no frame was compared. Board, Stock and Map pixel differences stay **N/A / N/A**, and no runtime or style change was made. Host load was too high for a fresh browser run, so the mounted frame measurements above are unchanged and not re-measured.

Three further web searches (LogX with Maven, Gotham shipment board, Marine Corps screenshot) returned the Marine Corps and DefenseScoop text mentions of LogX, the logistics brochure and Gotham API pages, and no application image. This agrees with the states audit that `/docs/gotham/logx/` does not exist publicly.

The mounted frame test was started again under the slot limiter at load average 270 and produced no result inside a 400 second wall limit. It is not counted as a pass for round 28; the last recorded passing run above stands. Application code is unchanged since then.

The public Sustainment and Logistics pages ([sustainment](https://www.palantir.com/offerings/defense/sustainment/), [logistics](https://www.palantir.com/explore/sustainment/logistics/)) contain no `LogX` text. Their two screenshot assets (1200 × 800 and 1637 × 1091) are marketing crops of Foundry logistics content that carry no LogX title, so they cannot give a LogX viewport or panel geometry. They were deleted after inspection. Pixel differences remain **N/A / N/A**.

The 5 minute 20 second [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) video was downloaded at 480p and sampled every 12 seconds as a contact sheet. Its title and description do not mention LogX and no frame was matched to a LogX board, Stock view or logistics map. It was deleted afterwards. Pixel differences stay **N/A / N/A**.

A final run of `gotham-logx-frame.test.ts` under the slot limiter, at load average near 280, failed with `Page crashed` while setting content in Chromium (the long saved status test). That is a host resource failure, not an assertion on frame geometry. It is not counted as a pass and no application code changed this round.
