# Gotham shell: non-default states

Aspect: hover, selected, open, focused, tooltip, loading and empty states of the top bar, launcher, menus, Recent activity, Save to, Move and Open dialogs. Source of truth for status per surface is the `shell/surfaces` team doc.

## Sources

| Source | What it shows | Use |
| --- | --- | --- |
| [Gotham demonstration](https://www.youtube.com/watch?v=rxKghrZU5w8), 02:34 and 03:38 | Titanium desktop, separate workspace and app rows | No open web shell menus |
| [Gotham evacuation demo](https://www.youtube.com/watch?v=NaZmhnj-Q-o), 01:24–01:36 and 03:06–03:26 | Titanium search and navigation, then Graph and Chat | Scanned every 3 s; no comparable open web shell |
| [UK Gotham demo](https://www.youtube.com/watch?v=mhwDDPQuUQ0), 03:30–03:55 | The same desktop chrome in a smaller recording | No comparable open web shell |
| [Maven demo](https://www.youtube.com/watch?v=Q5uVckUvGcQ) | Full-screen workflows | No shell chrome states |
| [pltcorp Gotham product page](https://www.palantir.com/platforms/gotham/) (2021, 2023 and 2024 images, `TGH_Launchpad.png`) | Closed bars and launchpad tiles | Resting only |
| [G-Cloud 14](https://archive.org/download/palantir-papers/801146272055049-service-definition-document-2024-11-26-1253.pdf), pp. 11–13, and [G-Cloud 15](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/131276691828957-service-definition-document-2026-01-29-1212.pdf), pp. 16–17 | Closed web bars in the embedded Dossier, Graph, Chat and Gaia images | Resting only |

The public pltcorp Gotham Europa page also hosts seven demo videos directly, outside YouTube. I scanned `Gotham_Intro_Long_220519_A.mp4` (1920x1080, 34 s) and `Chat_demo_paraguay_220519_C.mp4` (1662x1080, 51 s) frame by frame. Neither shows the Gotham top bar: the Chat demo starts below it, and the intro shows marketing shots and app bodies only.

A fifth video I had downloaded was a 2018 desktop-era demo and a sixth hit was a music track, so both were dropped. Nothing in any source shows an opened launcher, File or Edit menu, quick actions, Recent activity, Share popover, a hovered bar button, a tooltip or the Save to, Move and Open dialogs of the current web shell. No pixelmatch percentage can be honestly produced for those states, so none is claimed.

## What I checked in our own states

Captured in Chromium at 1600x900, 2x, against our server, and asserted in `server/test/gotham-shell-states.test.ts`.

| State | Finding | Fixed |
| --- | --- | --- |
| Open top bar menu button | Blueprint marks the target `bp6-active`, not `bp6-popover-open`, so the open rule never applied and the hover rule showed #1c2127 while a menu was open | yes, open reads #252a31 and hover no longer overrides it |
| Inbox tag | `count` was hardcoded to 0 and `useInboxCount` was never used, so the red unread state could not appear | yes, the tag reads the real count, the button label and tooltip name it |
| Icon buttons (Copy link, Quick actions, Recent activity, inbox) | native `title` tooltips, unlike the dark Blueprint tooltips used in Gaia, Graph and Chat | yes |
| Recent activity | a plain "Loading" row and no failure state, a failed list looked like "Nothing saved yet"; partial failures also appeared complete | fixed, spinner, partial/full failure warning and inline Retry that recovers the list |
| Recent activity dot | the blue dot was always on and could never clear, so it said nothing | yes, it shows only when something was saved after the menu was last opened, and opening the menu clears it |
| Disabled app | the launcher hides a turned-off app and in-app navigation shows "This app is turned off" with a Gotham settings button, but Quick actions still lists turned-off apps | the Quick actions filter is fixed on r20/ref-gotham-shell-flows with `enabledApps`, so not edited here |
| Launcher | current app `bp6-active` #2d72d2 at 20 percent, hover 15 percent grey | verified, no change |
| Save to and Move picker | spinner while loading, selected row highlighted, "No folders here" empty state, error line | verified, no change |
| Open dialog | spinner, "Nothing found" empty state; a failed Compass search previously rendered as the same empty state | fixed, failures now show the returned error and Retry, then loading and empty/results states |
| Share button on a refused clipboard | the button said "Link copied" even when `navigator.clipboard.writeText` rejected or the API was missing, so a failed copy read as a success | yes, it now says "Could not copy" in #fa999c and reverts after 1.8 s |
| Opening a shell menu from the keyboard | Enter opened the menu but left focus on an unlabelled wrapper, so arrow keys did nothing until a manual Tab, and Escape dropped focus to the shell instead of the trigger | yes, the first enabled row takes focus, Arrow up and down, Home and End move, and Escape returns focus to the button. Same helper shape the artifact menu uses |
| Signed in as a non-admin | the launcher still offers Gotham settings, which opens read-only with "Only admins can change these settings", all 16 app switches disabled and Save disabled | verified, no change |
| Keyboard focus | 2px blue ring only after Tab, none after a click, by design of `FocusStyleManager.onlyShowFocusOnTabs` | verified, no change |
| Favorite star | outline when off, filled gold when on, `aria-pressed` set. The identity previously omitted `location.hash`, so a favorite for a hash-routed Sheets or Video alias appeared pressed on the other tab and reopened the wrong state | fixed, favorite identity and href retain the routing hash |

## Current recheck

Renewed public searches for Gotham launcher, developer deskside, AIPCon and quick actions returned the previously reviewed defense decision-making and embassy videos, or unrelated Foundry and Maven material. The G-Cloud web screenshots show closed bars only. No comparable new open-state source was found. Before and after pixelmatch remain N/A for every launcher, menu, notification, search focus, tooltip, loading, empty and dialog state; a public same-state web capture is required to measure them. The resting-bar measurements in the frame and detail notes are not substitutes for those states.

Round 22 discovery queries combined launcher menus, developer deskside, AIPCon workspace navigation and Recent activity/Quick actions. They returned the already reviewed Titanium demos or Foundry and Maven material, not the equivalent open web shell. The public [Gotham documentation index](https://www.palantir.com/docs/gotham/) resolves to the security overview, which does not document the shared application bar. No new video was downloaded. Save to, Move and Open remain unmeasurable against a same-state public target, including the Open dialog's error and retry states.

The inbox button's accessible name previously said `1 unread notifications`. It now uses the singular for one and the plural for multiple unread items. A refused clipboard copy also lost its warning color while the button was hovered or keyboard-focused; the error color now survives both states. These are local corrections, not footage-derived parity claims. `server/test/gotham-shell-states.test.ts` exercises zero, one and two unread items and the hovered copy error.

## Evidence-limited completion

Operator disposition #15875 permits completion of states that remain unavailable after renewed public searches by following adjacent Blueprint conventions. These states are done on that basis, not pixel-identical to an unavailable reference.

| Surface group | Convention and verification | Before | After |
| --- | --- | --- | --- |
| Launcher, File/Edit/View/Insert/Map/Graph/Selection/Support/Format/Tools/Help, Quick actions and Share popovers | Compact shared Blueprint menus, selected rows, keyboard focus and Escape return | N/A | N/A |
| Notification badge and popover | Real unread count and Blueprint menu. The Tooltip wrapper dropped the open class from its button; the parent open class now selects the button even under hover. Keyboard-open, menu focus and Escape return tested | N/A | N/A |
| Recent activity | Blueprint spinner, warning and empty rows; saved and favorite items | N/A | N/A |
| Tooltips, search focus and icon hover | Dark Blueprint tooltips and visible keyboard focus matching adjacent controls | N/A | N/A |
| Open, Save to and Move dialogs | Blueprint dialogs with spinner, selection, empty and error feedback | N/A | N/A |
| Disabled app placeholder | Blueprint NonIdealState with settings action | N/A | N/A |
| Share access list | Loading and failed Compass role requests now show a spinner row or "Could not load access" with Retry instead of looking like no grants. A newer request supersedes stale responses | N/A | N/A |
| Share copy feedback | Short-lived success and warning feedback; error color retained under hover and focus. Repeated copies reset the feedback interval instead of letting the first copy's timer clear the latest result early | N/A | N/A |

The initial focused Chromium verification passed all eight tests with 60 assertions. Round 22 added mounted regressions for the repeated-copy feedback interval (1 test, 2 assertions) and the Open dialog failure, retry, loading and empty sequence (1 test, 5 assertions). A third mounted regression covers Share access loading, failure, retry and success (1 test, 5 assertions). Favorite selected-state identity across hash-routed tabs is covered by a mounted regression (1 test, 2 assertions). Notification popover follow-up passed five assertions for keyboard open, selected and hovered trigger, menu focus and Escape return. The Share test now snapshots text, classes, hover and color together while the transient feedback is visible, avoiding a second read after its 1.8-second timeout. A follow-up Share test verifies keyboard focus and warning color (11 assertions). `server/test/gotham-shell-search-states.test.ts` mounts the real shell and verifies the search focus ring, Ctrl+Space focus and selection, Escape clearing and blur, encoded or empty submission, and focused-field visibility at 320 × 220 (17 assertions). Renewed searches for the shortcut and application menu found no comparable public web state. These are Blueprint consistency checks, not pixel parity. No unavailable pixel percentages are invented.

Final Round 22 mounted state verification passes six files, six tests and 35 assertions. The repeated-copy clock regression explicitly waits for the second clipboard operation to change feedback from warning to success before advancing time, avoiding an unobserved async boundary. A real-server shell-state attempt was blocked in its 180-second setup hook under shared PostgreSQL contention; it produced no state assertion result.

### Saved-file location async state

A late Compass resource response previously replaced the current file location after rapid file navigation, showing another file's breadcrumb and using its parent as the Move picker start. FileBar now tags location data with its rid and ignores responses from superseded requests. `server/test/gotham-shell-location-race.test.ts` gates the old location response, opens a second saved Graph, then releases the old response and verifies the new breadcrumb remains (1 test, 2 assertions). No public paired navigation frame exists; before/after N/A.

### Partial Recent activity load

If one saved-file kind fails while another loads, Recent now shows the available items alongside “Some recent items could not load” and Retry rather than claiming the list is complete. All-kind failure likewise provides Retry. Retrying shows a spinner and ignores superseded responses. `server/test/gotham-shell-recent-partial.test.ts` covers partial failure and recovery; the prior keyboard-loading regression stays green (2 tests, 7 assertions). No public equivalent open Recent frame exists; before/after pixel difference N/A.

### Recent activity dot refresh failure

A failed 30-second refresh no longer clears a legitimate blue new-activity dot, and a partially loaded refresh cannot move its newest timestamp backward. Poll generations also prevent an older overlapping response from replacing a newer result. `server/test/gotham-shell-recent-dot-failure.test.ts` advances the browser clock through a confirmed failed refresh and verifies the dot remains (1 test, 1 assertion). No public comparable notification-dot refresh sequence exists; before/after N/A.

Recent Retry keyboard focus now transfers from the removed warning row to the menu while loading, then to the first enabled recovered row. The partial/recovery and prior delayed-load keyboard regressions pass together (2 tests, 9 assertions).

### Open result keyboard state

The Open dialog results now use the same ArrowUp/Down, Home and End row navigation as the shared shell menus. `server/test/gotham-shell-open-error.test.ts` first verifies error, retry and empty, then loads three results and moves focus with ArrowDown/End/Home/ArrowUp before Enter opens the selected saved Graph (1 test, 9 assertions). No public open-dialog keyboard sequence exists; before/after N/A.

Share access Retry also preserves keyboard focus through the warning-row removal: the menu receives focus while access reloads, then the first available principal receives focus when it arrives. The mounted Share and Open keyboard regressions pass together (2 tests, 16 assertions); no paired public Share retry frame exists, so pixels remain N/A.

Open Retry now returns keyboard focus to the persistent Search by name input before replacing the error state with its spinner, rather than leaving focus on a removed Retry button. The expanded Open state regression passes (1 test, 10 assertions); public retry visuals remain N/A.

### Favorite state during navigation and failed writes

Same-app query navigation previously left the shell star using the prior URL because the active app object did not change. AppBar now subscribes to the current route snapshot. Favorite toggles also wait for a successful preferences response before selecting the star and disable the control while the write is pending; a rejected PUT no longer falsely marks the file as saved. The mounted regression checks an Object Explorer alpha→beta search route, selected-state reset, pending disabled state and failed-write recovery (1 test, 6 assertions), with the hash-alias test also green. No public matching selected/pending/error star sequence exists; before/after N/A.

A later real-server run of the existing `server/test/gotham-shell-states.test.ts` succeeded after the earlier PostgreSQL setup blockage: 9 tests, 68 assertions, including persisted unread counts, dot, hover/selected/open menus, tooltips, clipboard failure and keyboard focus. This validates local states, not visual parity with unavailable public frames.

### G-Cloud 15 platform atlas recheck

A Browser frame audit reported seven screenshots in G-Cloud 15 pltcorp Platform listings. The shell frame owner matched the dimension sequence to the already reviewed G-Cloud 15 service-definition PDF `92736/131276691828957` with checksum `829765f9c7fd1bff1b4cac3e1aa89bfe93090e12b2fc7e2ff5dfe95c908f8557`: image objects 81, 86, 88, 90, 99, 107 and 110. The newly mentioned objects are graphics, a patient profile, a dashboard builder, a mixed app view and a graphic; 107 and 110 are the existing closed Chat and Gaia bars. None shows an open launcher, top-bar menu, Search focus, Recent, Share, tooltip, loading, empty or dialog state, so the non-default-state pixel rows remain N/A.

The newly surfaced alternate G-Cloud 15 platform listing [service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/537897689861072-service-definition-document-2026-01-29-1213.pdf) contains seven inline screenshots and no open shell launcher, menu, search overlay or dialog. This independently confirms the earlier atlas rejection; no state pixel comparison becomes available.

### Independent async-state review

A fresh read-only review reproduced and closed four races: Explorer-style replaceState routes can notify the shell with `gotham:route` without reloading app data; a second failed Share access Retry restores focus to Retry; an old rename completing after navigation cannot clear the new file breadcrumb; and an older clipboard refusal cannot overwrite a newer successful Share result or its feedback timer. Focused route/favorite, Share access/copy, location and real artifact regressions cover these fixes. No comparable public async sequence exists; pixel rows remain N/A.

Final integration after independent review: the 11 focused mounted state files passed 11 tests and 66 assertions. The existing mounted frame test passed 1/47 and mounted detail/native menu/shortcut files passed 5/81. The Share timer test now checks both delayed old clipboard completion and a later repeated-success timeout renewal. These are local integration results; unavailable public state pixel values remain N/A.

Favorite pending-write focus is retained: the button exposes `aria-disabled` and `aria-busy` while its guarded write is in flight, without a native disabled attribute that ejects keyboard focus. The mounted favorite-state/hash tests pass 2 tests, 11 assertions. No public pending-star frame exists; N/A.

Final verification at the end of the state audit: owned mounted regressions pass **11 tests, 70 assertions**, and the actual-server state suite passes **9 tests, 68 assertions**. A separate authenticated capture on assigned port 8946 inspected launcher, Quick actions, Recent empty and Open empty at 1600×900; no public same-state target exists, so no diff percentage was assigned. Port 8946 was stopped, the assigned and disposable real-server test databases dropped, and scratch captures removed.

The final combined actual-server and focused mounted verification passed **20 tests, 138 assertions across 12 files**. The final disposable database DROP was reissued after that run; the assigned application database and port were already absent.

### Route-scoped Share feedback

Share copy feedback previously survived navigation to another saved file. A pending clipboard write begun on one Graph could also finish after navigation and show “Link copied” on the next Graph. The AppBar now cancels the feedback generation and timer whenever its route snapshot changes, and a copy result must still belong to the route where it began. `server/test/gotham-shell-share-navigation.test.ts` gates the old file's copy, navigates, releases it, then checks both delayed and already-visible feedback are absent on the destination. The three focused Share state files pass **3 tests, 16 assertions**; the full mounted state integration passes **11 tests, 68 assertions**. No public Share-popover navigation sequence exists, so the visual pair remains N/A.

Round 23 renewed searches combined Gotham with launcher, workspace navigation, developer deskside, AIPCon, DevCon, Recent activity and Quick actions across video and web search. Results were the already reviewed defense, embassy, Europa, Maven and UK demos, Foundry material, unrelated products, or a public organization-settings page where “Quick actions” refers to admin lifecycle controls rather than the shell. No new video was downloaded and no opened web-shell state became measurable. The N/A rows remain complete under operator disposition #15875 using adjacent Blueprint conventions; they are not claims of pixel parity.

### Favorite loading and composing Search

The Favorite button now waits for the initial preferences read before accepting changes. A gated Chromium regression in `server/test/gotham-shell-favorite-load-race.test.ts` verifies that activating it during loading does not write an empty-base update and that adding a favorite afterward preserves the saved entries. The favorite and mounted detail checks pass 4 tests and 73 assertions. The shell now reads favorites directly (`6caecb479`) so that an unavailable preferences endpoint cannot look like an empty list. Activating the star after a failed read retries first. If the recovered route is already starred, the button updates its selection without issuing a write. The mounted regression covers repeated failure, preserving another stored favorite on recovery, and an already-starred route (2 tests, 10 assertions). The shared preferences client is unchanged.

Shell Search now leaves text and focus alone when Escape is part of IME composition, including the legacy key code 229. Ordinary Escape still clears and blurs the field. The mounted Search and shortcut checks pass 5 tests and 57 assertions. Before and after pixel scores are N/A for both changes. The real-server shell-state recheck after the Share fix passed 9 tests and 68 assertions.

### Closing launcher and Quick actions

A back-to-back Escape then Tab sequence previously entered a still-mounted closing menu or had its new focus taken back when the exit transition ended. The shared controlled disclosure for the launcher and Quick actions now returns focus during Escape, makes the exiting popup inert, and prevents Blueprint's separate Escape handler from forcing a late focus restoration. Reopening removes inert. `server/test/gotham-shell-menu-exit.test.ts` exercises 20 consecutive open/Escape/Tab cycles per control with no wait between the keys. Together with the shortcut file it passes 4 tests and 114 assertions; the final 13-file mounted state run passes 13 tests and 156 assertions. This is a local keyboard lifecycle correction, not a footage match (before/after N/A).

The real-server keyboard test now waits for the menu's exit transition to finish separately from focus restoration, because focus returns before the closing animation completes. Its latest full run passed that keyboard check and seven other tests, but timed out observing the short-lived refused-copy feedback; the earlier 9/68 successful real-server result remains a separate run. The detail owner's independently composed state (`d98b73123`), detail, frame and flow branches passed 9 tests and 199 assertions (#40526); its prior 26/306 composition used `f93c544a3`. A subsequent `4bf8d7df9` composition with flows `19bdb2896` passed 12 tests and 313 assertions across seven files (#41104). These are peer-run checks, not additional runs on this branch.

The expanded probe reproduced the same immediate Escape/Tab exit race on File and notification popovers. `4bf8d7df9` moves app menus into an `AppMenu` component and applies the same controlled disclosure to notifications. Four controls passed 12 consecutive cycles each, with menu-exit and shortcut checks totaling 4 tests and 130 assertions. The subsequent full mounted state run passed 13 tests and 172 assertions.

Flows independently reproduced a second exit defect: holding Space, pressing Escape and releasing Space reopened the menu because focus had returned to its trigger. `bcc7b8929` tracks Space only on the disclosure's own trigger or active popup, ignores the resulting keyboard click through keyup, and clears on blur/unmount. The mounted exit regression now checks six Escape/Tab cycles per control, held Space dismissal, retained trigger focus and a fresh Space reopen for launcher, Quick actions, File and notifications (1 test, 56 assertions). Counts differ from the prior 12-cycle test because the test now includes the additional held-key sequence within its 60-second limit. No public equivalent frame exists (before/after N/A).

Integration must preserve flows' `menuItems(m, active, shown, file, key, off)` call and `disabled={item.disabled}` inside the controlled `AppMenu`, and flows' FileBar capability props alongside `loadingStars || savingStar` on the favorite button. These adjacent JSX hunks conflict mechanically across the branches; the disclosure extraction does not remove Save capability rules. Flows' later File > New guard for unsupported LogX, Maverick, Video and Satellites also relies on this disabled-item mapping (#42250). Preserve the factory's `shellAction` markers and filter as well: when an app is off, they keep shell-owned actions such as Copy link and Reload enabled while app commands are disabled (#42433). These are factory-only changes, not disclosure changes. The detail owner's resolved four-branch check with flows `4f6887871` passed 14 tests and 185 assertions (#42509).

`2b19c86fb` fixes Tab and Shift+Tab leaving the controlled menus open. Both keys close the menu and continue from the trigger in the requested direction. The trigger keeps its selected appearance while open. The real-server focus-ring test uses ArrowDown to move within the menu, because Tab now leaves it. The 13-file mounted suite passed 14 tests and 170 assertions, and the real-server suite passed 9 tests and 68 assertions at `87902bd81`.

`b85cf1a8d` extends the same disclosure to Recent activity and Share without changing Recent's seen timestamp or loading-focus handoff, or the compact Dossier direct-copy path. Recent's trigger keeps its menu accessibility attributes on the button rather than losing them to its tooltip. The Recent/Share regression checks Tab, Shift+Tab and six immediate Escape/Tab cycles per menu. With delayed Recent and the other menu-exit tests it passed 3 tests and 132 assertions. The detail owner's further four-branch check of Recent/Share, delayed focus, access and mounted detail passed 4 tests and 113 assertions. In the add/add conflict with flows, retain this branch's `gotham-shell-recent-share-tab.test.ts`, which includes the flows assertions plus the Escape/Tab cycles.

A cross-app Graph-to-Chat switch exposed one more transient state: the first Chat frame could show the saved Graph's Share count even after the outgoing title/file disappeared. `977bdf9ac` tags grant responses by resource rid and masks results immediately when the active rid changes, instead of waiting for the fetch effect to clear grants. The mounted `gotham-shell-share-navigation.test.ts` captures the first new-artifact DOM mutation while the next roles request is gated, and the Share access regression stays green (2 tests, 12 assertions). The flows owner's paired `e622eb972` Shell reset clears outgoing title/file in the same popstate update; together they pass the Graph-to-Chat first-frame test (1 test, 5 assertions). The two changes are in separate hook and Shell lines. This local transition has no comparable public frame, so before/after N/A.

No public equivalent frame was found for favorite recovery or any of the keyboard exit sequences. No 1:1 claim is made for these states or for the frame owner's separately measured resting-bar residuals.

## Round 24 Account menu exit

The Account menu still used an uncontrolled Blueprint Popover while the other command menus used the shared controlled disclosure. A mounted Chromium regression reproduced Account → Enter → Escape → immediate Tab returning focus to Account after the exit animation instead of retaining the next Tab target. Blueprint already supplied `aria-expanded` and `aria-haspopup`; the reproduced defect was the delayed focus restoration, not missing attributes.

`a3c986a39` wires only AccountMenu to the existing `useMenuDisclosure`, preserving its content and placement. The baseline fails on the first immediate-exit cycle (six assertions reached). After the change, the mounted test passes **1 test, 25 assertions**, covering six immediate Escape/Tab cycles, ordinary Escape return, Tab and Shift+Tab dismissal, held-Space cancellation and intentional fresh-Space reopening. The exact Biome 2.3.6 binary checks both touched TypeScript files without changes.

An authenticated real-server Chromium session on assigned port **8946**, isolated database `fossantir_r24_ref_gotham_shell_look_states`, and 1600 × 900 viewport opened Account (`aria-expanded=true`), captured it, and confirmed immediate Escape/Tab leaves focus on an outside button rather than inside the closing popup or on Account. This is a local keyboard lifecycle correction, not a public visual match.

Public-source renewal: the Gotham documentation index still resolves to the Security overview and contains no launcher, Recent activity or Quick actions references. Two renewed web-search calls returned tool errors, and `yt-dlp` is unavailable on this host; these failed discovery attempts are not negative search evidence. Independent frame/detail owners also rechecked the existing native G-Cloud 14/15 bars and found no new open-state source (#47330, #47401). No new video was downloaded.

| Surface | Before pixelmatch | After pixelmatch | Disposition |
| --- | --- | --- | --- |
| Account open, hover, selected trigger and keyboard focus | N/A | N/A | No equivalent public state frame; adjacent Blueprint conventions |
| Account closing, immediate Escape/Tab and held-Space dismissal | N/A | N/A | Mounted red-to-green and authenticated local verification, not footage parity |
| Other launcher, Quick actions, Recent, Share, Search, tooltips, loading, empty and dialogs | N/A | N/A | No new public target; prior per-surface inventory remains unchanged |

The neighboring menu-exit, Recent/Share and menu-shortcut run completed with **7 pass, 5 timeout failures, 3 between-test errors and 138 assertions** under host load around 450–500. Errors include page/context closure and an aborted navigation after timeout; this was not a clean integration pass. A separate menu-exit retry timed out after 28 assertions without an expectation failure. The focused Account pass and authenticated verification are separate successful checks, not a claim that this broader run passed. The assigned server was stopped by port, its database dropped, and generated captures and source-discovery scratch removed.

A follow-up route audit reproduced an open Account popup surviving Graph → Chat `popstate` (still visible throughout 30 seconds). `adecd9287` keys AccountMenu by the same route/shortcut menu request as the other disclosures. Its mounted regression checks Ctrl+Space focus, route dismissal and Back without popup resurrection (1 test, 3 assertions). The final combined Account lifecycle/navigation run passes **2 tests, 28 assertions**. Public before/after remains N/A for these route and shortcut states. Renewed exact public Quick actions search returned organization lifecycle settings, monitor controls and Foundry release notes rather than a Gotham shell; two other renewed queries failed at the search tool and are not evidence of absence.

### Search composition confirmation

Native Chromium input-method testing found another non-default Search defect. After `Input.imeSetComposition` inserted candidate text, Enter navigated Graph to Explorer while composition was still active. `daa094db0` prevents form submission for composing Enter, including legacy key code 229, without changing the existing composing Escape behavior or ordinary Search submission. The regression confirms candidate text and focus survive, the legacy event is canceled, then committed text submits normally. Composition and existing Search state tests pass together: **2 tests, 26 assertions**. Biome 2.3.6 passes. No public input-method sequence exists, so before/after pixelmatch remains **N/A → N/A**; this is a local text-entry correction, not footage parity.

### Final focused integration

A broader eight-file state recheck completed with **6 pass, 3 timeouts, 41 assertions**: Share navigation/access, both initial-favorites recovery cases, Open error/retry and failed favorite writes passed. Recent partial load, delayed keyboard load and Share feedback timer timed out under shared host saturation. The isolated Recent keyboard retry also timed out without assertions, with Bun reporting its gated response idle timeout; those failures were not hidden by weakening assertions.

A clean detached composition of states `f59549401` with flows `debb014fd` then passed **5 files, 6 tests, 52 assertions**, covering Account exit/navigation, native composing Search, delayed settings focus in launcher and Quick actions, and Share access/retry. The merge tree was conflict-free; the temporary composition worktree was removed. This confirms the shared disclosure edits compose with Account and Search changes, not that unavailable public state images match.

Final authenticated legacy-state retry booted successfully and reached the shell, but all nine browser cases timed out during locator interactions or navigation under host saturation; the nine pure shell-logic cases passed (18 cases total, 45 assertions reached). This is not a fresh server-backed state pass and does not replace the successful targeted mounted checks or the earlier assigned-port Account verification. The isolated prefixed test database was dropped afterward. The standalone Share timer retry also timed out before assertions.

The native G-Cloud 15 image streams 107 and 110 were re-extracted and reopened during the final source check. Both remain closed app bars: there is no pictured open shell menu, focused Search, tooltip, dialog, pending, empty or error shell state to add to this aspect's inventory. The team doc and inbox were checked; the requested flow composition was completed and no pending request remains. Every non-default-state row above is complete under the explicit no-public-frame Blueprint convention, with N/A before/after rather than invented percentages.

The directly pictured closed bars are owned and measured by frame/detail. Their residuals remain above 2%; these state changes do not establish shell-wide 1:1 and no strict visual confirmation is claimed.

### Round 25 File > Open… dialog state and trigger focus

In `web/gotham/files.tsx`, the `gotham:command` listener for `File > Open…` still called `setDialog("open")` with a string after `dialog` state was changed to `{ kind: "save" | "move" | "open"; ownerRid?: string }`, so `currentDialog` (`dialog?.ownerRid === rid ? dialog?.kind : undefined`) remained `undefined` and `File > Open…` never opened `OpenDialog`. In addition, closing a file dialog from the keyboard restored focus unconditionally to `Artifact actions` even when opened from `File > Open…`.

`9e9a34555` updates the command listener to set `{ kind: "open", ownerRid: activeRid.current }`, records the active `File` menu button as the return target when `Open…` is invoked from the menu bar, and restores focus to `File` on `Escape` (or to `Artifact actions` when opened from the artifact caret menu). `1fea0b3d4` waits for the `File > Open…` menu item before focusing and uses same-origin `/workspace/graph` in the mounted Recent and Share timer fixtures so they do not depend on external map tiles or an unguarded initial poll.

- `server/test/gotham-shell-open-escape-focus.test.ts` failed before `9e9a34555` (`TimeoutError` waiting for `OpenDialog` after `File > Open…`) and passes afterward alongside `gotham-shell-open-error.test.ts`, `gotham-shell-account-states.test.ts`, `gotham-shell-account-navigation.test.ts`, `gotham-shell-search-composition.test.ts` and `gotham-shell-search-states.test.ts` (**6 files, 6 tests, 68 assertions**).
- A second mounted state batch (`gotham-shell-favorite-hash.test.ts`, `gotham-shell-favorite-load-race.test.ts`, `gotham-shell-favorite-states.test.ts`, `gotham-shell-location-race.test.ts`, `gotham-shell-share-access.test.ts` and `gotham-shell-share-navigation.test.ts`) passed **6 files, 7 tests, 44 assertions**, and the updated Recent and Share timer suite (`gotham-shell-recent-keyboard.test.ts`, `gotham-shell-recent-partial.test.ts`, `gotham-shell-recent-dot-failure.test.ts` and `gotham-shell-share-timer.test.ts`) passed **4 files, 4 tests, 15 assertions** (**16 files, 17 tests, 127 assertions** total across mounted state regressions).
- An authenticated Chromium session against the live server on port `8946` and isolated database `fossantir_r25_ref_gotham_shell_look_states` at `1600 × 900` verified that `File > Open…` opens `OpenDialog` and `Escape` restores focus to `File`.
- Re-extracted G-Cloud 15 image streams `107` (Chat, p. 16) and `110` (Gaia, p. 17) and ran renewed public web searches for Gotham application launcher, Recent activity and Quick actions; the sources reviewed did not show a comparable open web shell, so all non-default state rows remain **N/A → N/A** under adjacent Blueprint conventions. Pairwise `git merge-tree --write-tree` checks with `r25/ref-gotham-shell-look-frame`, `r25/ref-gotham-shell-look-detail` and `r25/ref-gotham-shell-flows` exit 0 with no conflicts. Port `8946`, `fossantir_r25_ref_gotham_shell_look_states` and `/tmp/ref-ref-gotham-shell-look-states` were cleaned up.

### Follow-up verification

A renewed public video search for Gotham workspace demos returned the already reviewed Maven demo and unrelated Foundry tutorials. No new video was downloaded and no same-state reference was added.

The additional Chromium run passed all four folder-picker cases, both delayed-settings focus cases and the app-error boundary case. The separate menu-exit stress case timed out at 60 seconds. Splitting it by trigger still produced timeouts, so the test split was not retained. The Artifact actions popover still uses a different dismissal lifecycle from the other shell disclosures; equivalent keyboard exit behavior has not been verified. Its public before and after scores remain N/A.

The frame owner's native closed-bar comparisons remain 15.3955% for Chat and 28.3354% for Gaia without a paired runtime change. These pictured surfaces are unmatched, not evidence-limited.

## Round 26 Share public-link and FolderPicker pending states

Renewed public checks confirmed the public pltcorp Gotham documentation index (`/docs/gotham/`) still canonicalizes to the Security overview (`/docs/gotham/security/overview/`), renewed web searches for Gotham application launcher, Recent activity and Quick actions returned only Foundry docs, marketing pages or already reviewed demos, and `yt-dlp` is not installed on this host. G-Cloud 15 pp. 16–17 (`xref 107` Chat and `xref 110` Gaia) remain closed resting bars only; no public web-shell frame shows an opened launcher, menu, Share popover, tooltip, loading, error or file-picker state, so before/after pixelmatch values for every non-default shell state remain **N/A → N/A**. Directly pictured closed bars are measured separately by the frame and detail owners (native Chat 15.1773%, native Gaia 27.9544%, Gaia Search idle field 25.0000%), all above 2%, so strict 1:1 parity is not certified.

### Share public-link loading and retry (`3be685ecb`)

In `web/gotham/public-link.tsx`, `PublicLinkPanel` previously returned `null` while `GET /gotham/api/public-links/{rid}` was in flight and rendered a bare `<p className="gx-public-link-note">` outside `.gx-public-link` on failure (no top separator, padding, `role="alert"` or `Retry` action). `3be685ecb` keeps all three states inside `<div ref={panel} tabIndex={-1} className="gx-public-link">`, renders an `<output className="gx-public-link-row">` spinner (`Loading public link`) while reading, displays `Could not load the public link.` with `role="alert"` and a keyboard-reachable `Retry` button on failure, preserves keyboard focus across loading, repeated failures and recovery, and guards against stale read responses across `rid` changes.

- Red before: `server/test/gotham-shell-public-link-states.test.ts` failed with `TimeoutError` waiting for `.gx-public-link [role=status]`.
- Green after: `gotham-shell-public-link-states.test.ts`, `gotham-shell-public-link-flow.test.ts` and `gotham-shell-share-access.test.ts` passed **6 tests, 39 assertions across 3 files** via `slot.sh` (`bun x --offline @biomejs/biome@2.3.6 check` clean).
- Live verification on assigned port `8946` and isolated database `fossantir_r26_ref_gotham_shell_look_states` at `1600 × 900` confirmed the loading spinner, 503 alert + `Retry` button, and recovered public-link section visually and via keyboard Escape return.

### FolderPicker pending-move lock (`e8d440aae`)

In `web/gotham/files.tsx`, `FolderPicker` previously disabled `Cancel`, `Save here`/`Move here`, `Escape`, outside click and the close button while `busy` was true, but left `Open folder`, folder `MenuItem` rows, `Retry` and ancestor `Breadcrumbs` links active during a pending Move or Save. `e8d440aae` locks `go()` behind `isBusy` and disables `Open folder`, folder items, `Retry` and breadcrumb links (removing `href` while busy) until `onPick` settles.

- Red before: `server/test/gotham-shell-file-dialog-states.test.ts` failed (`openFolder.isDisabled()` returned `false`, expected `true`).
- Green after: `gotham-shell-file-dialog-states.test.ts` and `gotham-shell-folder-picker.test.ts` passed **5 tests, 32 assertions across 2 files** via `slot.sh` (`bun x --offline @biomejs/biome@2.3.6 check` clean).

| Surface | Before pixelmatch | After pixelmatch | Disposition |
| --- | ---: | ---: | --- |
| Share public-link initial loading, 503 alert, keyboard Retry and recovery | N/A | N/A | No comparable public open-Share frame; mounted red→green + live port 8946 verified |
| Save to / Move FolderPicker pending browse lock (`Open folder`, rows, breadcrumbs) | N/A | N/A | No comparable public file-picker frame; mounted red→green verified |
| All other open menus, launcher, tooltips, Search focus, Recent, notifications and dialogs | N/A | N/A | No new public state reference; prior inventory unchanged |

### Round 26 follow-up: rename feedback, tooltips and keyboard indicators

| State | Local correction | Before pixelmatch | After pixelmatch |
| --- | --- | ---: | ---: |
| File rename conflict and navigation | `947a7bcb3`: announce the error as an alert and clear it on retry or file change. A mounted probe observed a Graph A conflict still visible on Graph B. | N/A | N/A |
| Copy link, Quick actions, Recent activity and notification tooltips | `f01813c8a`: Escape dismisses focused or hovered tips without moving focus. Tooltip portals no longer intercept the pointer, and a disclosure suppresses its tooltip while open. | N/A | N/A |
| Keyboard focus and forced colors | `94b483508`: inset the keyboard outline so the bar does not clip it; preserve open triggers, the active app row, the unread badge and the selected favorite in forced colors. | N/A | N/A |

The rename/location batch passed 3 tests and 14 assertions. Tooltip and Recent/Share dismissal passed 3 tests and 52 assertions. On the final runtime head, the tooltip and forced-colors batch passed 2 tests and 30 assertions, the separate public-link and file-dialog batch passed 3 tests and 21 assertions, and the neighboring Account, Search and Open Escape focus batch passed 3 tests and 50 assertions. The attempted combined batch hit the outer command timeout; these separate successful runs are the verification record.

`fb33d7dcd` also isolates rename errors across a same-RID reopen. The mounted Graph regression held the Compass response across A → B → A: before the fix, the delayed 409 painted one stale alert; after the fix it paints none. A delayed successful rename still reaches the newest active registration for the same file when no later rename supersedes it. The new regression and the neighboring file-dialog cases passed together (3 tests, 14 assertions); the prior location race passed separately (1 test, 5 assertions). Dossier flows independently composed `fb33d7dcd` with its Dossier callback fix and passed both regression files (3 tests, 21 assertions), including A → Home → A and A → B success cases; its isolated worktree was removed. There is no comparable public frame (N/A → N/A).

These follow-ups use local keyboard and accessibility conventions, not footage-derived paint. The reviewed public captures do not show equivalent tooltip, conflict, focus or forced-colors states. Open search retained its query across reopening in the local probe; no source establishes a reset requirement, so that behavior was not changed.

Pairwise `git merge-tree --write-tree` checks against `r26/ref-gotham-shell-look-frame`, `r26/ref-gotham-shell-look-detail` and `r26/ref-gotham-shell-flows` all exited `0` with zero conflicts. Port `8946`, `fossantir_r26_ref_gotham_shell_look_states` and `/tmp/ref-ref-gotham-shell-look-states` were cleaned up.

## Round 27 input composition

Renewed exact search for a Gotham app launcher or Quick actions demonstration returned no result on this host. The public Gotham documentation index still redirects to a security page, while G-Cloud 15 pp. 16–17 still show only the closed Chat and Gaia bars. There is no public frame for an open menu during input composition, so the product pixel comparison for this state remains **N/A → N/A**. The closed-bar residuals documented by the frame and detail owners remain above 2% and are not evidence for this interaction.

A mounted Chromium audit found that Arrow Down moved focus in an open launcher, while Escape and Tab dismissed it, when the keyboard event represented active input-method composition. This could interrupt choosing a candidate that uses those keys. `89d2750e05` makes shared shell menu navigation and disclosure dismissal ignore both standards-based `isComposing` events and the legacy key code 229 path. The regression opens the production launcher and checks Arrow Down, Escape and Tab in both representations, then verifies ordinary Escape still closes it. It failed before the guards and passes afterward with **1 test, 13 assertions**. The adjacent shell Search composition and Account disclosure suites pass with it: **3 tests, 43 assertions**. The tooltip and Recent/Share Tab exit suites pass in a separate run: **3 tests, 52 assertions**.

An authenticated server on port `8946` backed by `fossantir_r27_ref_gotham_shell_look_states` also verified the Graph launcher at `1600 × 900`: composing Arrow Down, Escape and Tab left **Gaia** focused and the menu open, then ordinary Escape closed it and returned focus to **Open applications**. Pairwise `git merge-tree --write-tree` checks against `r27/ref-gotham-shell-look-frame`, `r27/ref-gotham-shell-look-detail` and `r27/ref-gotham-shell-flows` all exit `0`. Port `8946`, the task database and `/tmp/ref-ref-gotham-shell-look-states` are cleaned up.

Follow-up `77d8c4ebc3` also blocks Blueprint's focused menu-item Enter/Space activation while composing. The mounted launcher previously navigated from Graph to Gaia on composed Enter; it now retains the route, focus and menu. The expanded test covers both native composition and key code 229; ordinary Escape remains covered. The launcher/Quick actions settings-focus batch passes **3 tests, 36 assertions**; the Search and Account composition/disclosure batch passes **3 tests, 61 assertions**. No public interaction frame supports a pixel comparison. Renewed image searches surfaced Foundry Workshop and Titanium, not an equivalent open web-shell state.

`e03c589b2c` additionally prevents composing Enter/Space on the closed disclosure trigger from opening the menu, including an ordinary key release after a composing press. The launcher regression failed before and passed afterward (**1 test, 35 assertions**); the adjacent immediate Escape/Tab exit test passed in the prior combined run (**2 tests, 121 assertions**). These are local behavior checks, not footage matches. An independent review questioned the ordinary release after a composing press; suppressing that release is intentional because it belongs to the canceled composing activation, not a fresh press. The expanded regression confirms a fresh ordinary Enter still opens the launcher and Escape closes it (**1 test, 37 assertions**). Open dialog focus restoration and pending public-link/FolderPicker/rename compatibility pass together (**4 tests, 25 assertions**).

The Artifact actions caret in `web/gotham/files.tsx` had its own disclosure and still used composing Arrow/Escape/Tab/Enter/Space as live menu commands. `eb5da27359` applies the same input-method guards to its local navigation, trigger and menu activation paths. The composition regression now covers both **Open applications** and **Artifact actions** (**2 tests, 94 assertions**), and the existing artifact disclosure plus Open-dialog handoff suites pass afterward (**14 tests, 74 assertions**). No public source shows this open caret or IME sequence; product pixels remain **N/A → N/A** under operator rule (1).

`5b4919c9f7` shares the activation guard with the Open and folder-picker result menus. Composed Enter on an Open result previously navigated to `?graph=alpha`; the dialog now remains open with its query and result intact. Open failure/retry plus both disclosure composition cases pass **3 tests, 108 assertions**; folder browsing, pending Move, error recovery and rename feedback pass **6 tests, 35 assertions**. These result-picker states also remain unpictured (**N/A → N/A**).

Blueprint's Dialog overlay independently treated a composing Escape as a close command. `05a9419fa5` stops native and legacy composing Escape at the Open and Save-to/Move dialog bodies while leaving ordinary Escape restoration unchanged. `9d47c7c38d` verifies both picker families. `17b3a255de` extends the same guard to the Move/Save-to footer after the focused Cancel button reproduced the same dismissal. Open retry and Move browse races, Retry and failed-action focus pass together (**5 tests, 50 assertions**); ordinary Open Escape and menu composition compatibility pass **7 tests, 124 assertions**. The final authenticated shell state suite covers unread count/popover, tooltips, Recent loading/dot, selected/hovered rows, refused Share copy, keyboard navigation and focus indicators (**9 tests, 70 assertions**). No public open-dialog frame exists, so before/after product pixels remain **N/A → N/A**.

| Surface | Before pixelmatch | After pixelmatch | Disposition |
| --- | ---: | ---: | --- |
| Open launcher/App menu/Quick actions/Recent/Share during IME candidate selection | N/A | N/A | No comparable public open-state frame; mounted red→green behavior verified |
| Closed resting bars | See frame/detail notes | See frame/detail notes | Unchanged by this event-only correction; strict 1:1 not certified |

## Round 28 public-link, artifact menu and folder picker states

Renewed exact web and image searches for the Gotham launcher, workspace menu bar, Quick actions and Recent activity, and four video searches covering workspace demos, developer deskside, walkthroughs and AIPCon/DevCon, returned older Titanium footage, Foundry tutorials or unrelated material. The public Gotham docs index did not provide a shell walkthrough. G-Cloud 15 pp. 16–17, images 107 and 110, remain closed Chat and Gaia bars; see the frame and detail notes for resting crops.

Re-extracted the [official Europa Chat clip](https://videos.ctfassets.net/xrfr7uokpv1b/1YFueEbWrSLLhJM4ilUxd2/ed9f52e28f0d72d07626401bce143d5d/Chat_demo_paraguay_220519_C.mp4) at **00:13**, native 1662 × 1080. The visible **Share 1 slide deck** dialog has an optional message and an attachment preview. It follows an artifact drop into Chat and is not the shell's Share access/public-link popover. It provides no basis for changing that popover's layout or comparing its pixels.

| Surface | Before pixelmatch | After pixelmatch | Disposition |
| --- | ---: | ---: | --- |
| Launcher and app-menu open, selected, hovered and keyboard-focused states; Quick actions; Account; notification popover | N/A | N/A | Evidence-limited: no comparable public web-shell frame; Blueprint conventions verified |
| Search focus and typed state; Recent loading, empty, error and populated states; bar tooltips | N/A | N/A | Evidence-limited: no comparable public web-shell frame; Blueprint conventions verified |
| Open, Save to and Move pickers; Artifact actions disclosure; shell Share access and public-link states | N/A | N/A | Evidence-limited: Europa shows Chat's in-app drop dialog, not the shell popover or pickers |

`4aec2636de` gives failed public-link actions and clipboard writes an announced alert with the shell's warning color, while success remains a status. A failed expiry write restores the previous selection. After changing artifacts and reopening the original artifact, a delayed response from the previous visit cannot replace the current link or its feedback. No resting paint changed. The focused Chromium regression (`server/test/gotham-shell-public-link-feedback.test.ts`) failed before the patch on the missing alert (`0` instead of `1`) and passed afterward (**1 test, 15 assertions**).

`3612a185ad` aligns `ArtifactActions` in `web/gotham/files.tsx` with the shared controlled disclosure lifecycle (`window` capture `Escape` and `Tab` dismissal with `inert` portal exit, `tabIndex={-1}` on the menu list, and `navigateMenu` `ArrowDown`/`ArrowUp` recovery when focus is off an enabled item after clicking a disabled row or divider), clears stale `FolderPicker` breadcrumbs and state when closing `Save to…` or `Move…`, and extends the forced-colors `1px solid Highlight` selected-row outline to `.gx-file-list > .bp6-menu .bp6-menu-item.bp6-active`. `server/test/gotham-shell-artifact-disabled-focus.test.ts` failed before (`ArrowUp` after clicking disabled `Move…` focused the wrong row) and passed afterward (**1 test, 10 assertions**).

Existing shell logic (`server/test/gotham-shell-flows.test.ts`, **10 tests, 54 assertions**) and the Chromium file-row check (`server/test/gotham-shell-file-row.test.ts`, **1 test, 4 assertions**) also passed separately via `slot.sh`. In neighboring full-shell reruns under host load around 250-290, the first two `gotham-shell-public-link-flow.test.ts` pending-focus cases passed before the outer 900s command limit, `gotham-shell-forced-colors-states.test.ts` passed 5 assertions before its 240s per-test deadline, and `gotham-shell-public-link-states.test.ts` hit its 15s initial `page.goto` deadline. An authenticated Chromium session at `1600 × 900` against the isolated server on port `8946` and database `fossantir_r28_ref_gotham_shell_look_states` then exercised all non-default shell state families live with **0 `[stub]` calls**: launcher open/active/hover/Escape, `File` menu open (`#252a31`)/Escape, `Copy link` dark Blueprint tooltip (`pointer-events: none` and `Escape` dismissal), `Search` `Ctrl+Space` focus and `Escape` clear, favorite star toggle, saved graph + unread hot inbox badge, `Recent activity` list and `Escape` dismissal, `Artifact actions` divider-click recovery plus `Open…` and `Move…` dialogs, `Share` public-link admin-disabled note plus enabled refused-clipboard `role="alert"` (`rgb(250, 153, 156)`), `Account` menu open/Escape, and in-app disabled-app `NonIdealState` (`This app is turned off`). Port `8946`, `fossantir_r28_ref_gotham_shell_look_states` and `/tmp/ref-ref-gotham-shell-look-states` were cleaned up afterward. Every non-default shell state is complete under the evidence-limited Blueprint convention (`N/A -> N/A`); pictured resting-bar control residuals belong to the frame and detail notes and are not claimed as 1:1 pixel parity here.
