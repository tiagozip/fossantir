# Gotham War Room: interactions and workflows

This note covers the interaction side of `web/gotham/warroom.tsx`: what each control, menu, drag and key does, and the order of steps in the usual workflows. Layout, colors and states are in the look notes and the `warroom/surfaces` swarm doc.

## Sources

No public frame, video segment or docs page shows the War Room app, so none of its interactions can be copied from the real product.

| source | result |
| --- | --- |
| UK G-Cloud 14 and 15 pltcorp Gotham service definitions, text and figures | no War Room section or figure. Gaia is described as a "collaborative geospatial command and control application", Dossier as a real-time collaborative editor, Inbox and Chat as the notification and messaging apps |
| client bundle strings `69d1886812f8.operation` = "War Room" and `3de39bb5d7b2.warRoomDescription` = "A modern solution for battle management command and control" | the only public wording. The app id is `gothamWarRoomApp`, routed at `/workspace/operation` |
| [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8), 480p | reviewed 00:00–05:18 on a three-second contact sheet: command map, mission workbench and object lists; no identifiable War Room task or member flow |
| [Gotham: Europa](https://www.youtube.com/watch?v=tZVx3BTkLlI), sampled every 10 seconds | maps, objects and messaging, no identifiable War Room workflow |
| renewed YouTube searches for `pltcorp Gotham War Room application demo` and `pltcorp Gotham battle management war room workflow` | returned the two reviewed Gotham videos, Maven demonstrations and unrelated third-party products; no same-app interaction reference |
| [G-Cloud 15 Platform service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-15/documents/92736/537897689861072-service-definition-document-2026-01-29-1213.pdf) | shared atlas inventory identifies Gaia, Graph, ontology and Explorer-style helper screenshots, not War Room; no new interaction target |
| [Palantir Gotham Demo of a US Embassy Evacuation](https://www.youtube.com/watch?v=NaZmhnj-Q-o), 480p, sampled every 6 seconds | reviewed on a contact sheet and OCR: a title card and a geospatial map and object view, no War Room task board, members, facets or log |
| pltcorp docs paths for War Room | redirect or 404. Round 23 recheck: `/docs/gotham/war-room/overview/` and `/docs/foundry/war-room/overview/` return the "Page Not Found" page, and the public sitemap lists only `gotham/` and `gotham/europa/` |
| round 23 YouTube searches `pltcorp gotham war room tasks members battle management demo` and `pltcorp gotham command post collaboration demo` | no results for the first. The second returned the reviewed Gotham defense video, Maven, AIPCon and third-party explainers, so there is no new War Room footage |

Because nothing shows the real flows, the interaction set follows the conventions already used by our sibling apps: right-click menus and keyboard triage from Inbox, drag of object links from Dossier, confirmed delete from Chat. Every pixel comparison for this app is N/A.

## What each control does now

| area | interaction | before | now |
| --- | --- | --- | --- |
| Tasks | pick a task | none | click a row, or `ArrowDown`/`j`, `ArrowUp`/`k` when no input or dialog has focus. The picked row has a left accent and scrolls into view when picked from the keyboard. `Esc` clears it |
| Tasks | complete or reopen | row button only | row button, `x`, `Space`, or right-click "Complete"/"Reopen". Each change adds a log entry |
| Tasks | rename | none | double-click the text, `F2` or `Enter`, or right-click "Rename". `Enter` and blur save, `Esc` cancels, an empty text keeps the old one. Double-clicking inside the editor selects a word and keeps the draft, and the row can't be dragged while it is being edited |
| Tasks | open the row menu | right-click only | right-click, `Shift+F10` or the `ContextMenu` key on the picked row, matching Graph |
| Tasks | reorder | none | drag a row onto another, `Alt+ArrowUp`/`Alt+ArrowDown`, or "Move up"/"Move down" in the menu. With an owner filter active, the move commands step to the adjacent visible task. The full order is saved |
| Tasks | delete | trash button, no log | trash button, `Delete`/`Backspace` or the menu. The pick moves to the next row and the log records "Deleted task" |
| Tasks | add | the add field | `n` focuses the add field |
| Charts | click an owner in "Tasks by owner" | legend was static | opens Tasks filtered to that owner. A chip above the table names the filter and its cross clears it |
| Tasks | assign | owner popover | the menu adds "Assign to me" and "Show only this owner" |
| Views | switch view | tab buttons | `1` Charts, `2` Tasks, `3` Log, `4` Objects, when no input has focus |
| Log | right-click an entry | none | Copy text, Show tasks owned by this author, Delete entry. Delete is only enabled on your own entries |
| Rooms | right-click a room in the side list | none | Open, Rename room, Copy link, Delete room |
| Rooms | delete | the side-list menu asked for confirmation, but the top Room actions menu deleted immediately | both entry points open the same confirmation naming the room, its task count and log count. A failed delete keeps the room and shows an error in the dialog |
| Rooms | rename | only via the artifact title | "Rename room" in the room menu and the side list menu opens a title dialog and logs the change in that room. Renaming another room from the side list no longer opens it, so the open room and its unsent drafts stay as they were |
| Objects | right-click or open a linked object | popover with three links and Unlink | one menu on the row and on the share button: Open in Gaia, Graph, Dossier, Copy link, Add as a task, Unlink |
| Objects | drag | none | the row drags out as a Dossier object link, and the pane accepts one or many dropped object links, fetches them and links the new ones with a single log entry. Duplicates are ignored. Double-click opens it in Dossier |

Tests: `server/test/gotham-warroom-flows.test.ts` starts a Gotham server and drives Chromium through each flow above, reading the room back from `/gotham/api/v1/rooms/<id>` after every change. `server/test/gotham-warroom-edit-browser.test.ts` mounts the production component without PostgreSQL and verifies that Escape does not poison the next inline rename and that the Room actions delete path cannot bypass confirmation.

## Verification

An authenticated local Chromium pass on port 8955 created a room, added a task, reopened the room, and opened and canceled the delete confirmation. The persisted room reopened with one task and its log; the server emitted no stub calls. Screenshots were inspected locally and removed. There is no public same-app frame for a pixel comparison, so before and after remain N/A for the task editor, Room actions menu and delete alert. This is an evidence limitation, not a 1:1 claim. Mounted Chromium passes 1 test with 5 assertions for the two repaired flow sequences. An unsupported external URI drop is ignored without allowing the browser's default drop navigation; the Objects drop area is exposed as a named region. A delayed object lookup resolving after confirmed room deletion is discarded rather than sending an update to the deleted room. If a log update is saved while an object lookup is pending, the resolved object is linked onto the latest room state rather than overwriting that log update (red before, green after). This race failed before the guard (extra PUT after DELETE) and passes after. The mounted regression also confirms that both Delete and `x` yield whenever a pointer-open task context menu is visible, even before a menu item receives focus, then resume after Escape. It passes 1 test with 13 assertions, including a check that pressing Enter in the inline task editor writes a single rename log entry and that task shortcuts yield while the owner picker is open. The persistent Chromium flow suite passes 10 tests with 37 assertions, covering keyboard, inline editing, context menus, drag order, both room-delete entry points, object linking, owner filtering and log deletion permissions. Switching rooms now discards unsubmitted task and log drafts as well as task selection and editing state, so an old draft cannot be submitted to a different room. Its first two setup attempts timed out under shared PostgreSQL contention; using a fresh test database prefix allowed the complete run.

## Round 23

There are no new public sources (see the table above), so every pixel comparison is still N/A before and after. A local interaction audit found fifteen defects. Each was reproduced red in Chromium before its fix:

| defect | red before | fix | test |
| --- | --- | --- | --- |
| double-clicking inside the inline task editor ran `startEdit` again and reset the draft to the old text | the input went back from "Check soil deeply" to "Check seeds" | the cell ignores double-clicks while its row is being edited, and the row is not `draggable` while it is edited, so a text selection can't start a row drag | `gotham-warroom-edit-browser.test.ts`, 1 test with 15 assertions |
| `j`/`k` picked rows off screen in a long task list | after 40 `j` presses the picked row was below the viewport | keyboard picks scroll the picked row into view with `block: "nearest"`. Mouse clicks don't scroll | `gotham-warroom-pick-scroll.test.ts`, 1 test with 2 assertions |
| "Rename room" on a room that wasn't open switched to that room, which cleared the open room's unsent task draft | the URL room changed to the renamed room | rename patches the target room by id and leaves the open room alone | `gotham-warroom-flows.test.ts`, facet rename test, 10 tests with 41 assertions in the persistent server suite |
| Copy link on a linked object and Copy text on a log entry gave no feedback, and a blocked clipboard raised an unhandled rejection | the notice never appeared | both go through the same helper as room Copy link, which shows "Object link copied.", "Update text copied." or a "Could not copy" notice and never rejects | `gotham-warroom-copy.test.ts`, 1 test with 3 assertions |
| dragging a Dossier link across a linked object row inside the Objects pane cleared the drop highlight, because the child's bubbling `dragleave` turned it off | the highlight was off over the row | `dragleave` is ignored when `relatedTarget` is still inside the pane | `gotham-warroom-drop-hint.test.ts`, 1 test with 1 assertion covering enter, over a row and leave |
| with an owner filter on, a new task from the Add field or the object menu was owned by you and so hidden by the filter, which looked like it vanished | the added task did not appear and the placeholder still said "Add a task" | the Add field creates the task for the filtered owner and its placeholder names that owner, and the object menu's Add as a task does the same. With no filter the owner is still you | `gotham-warroom-add-filtered.test.ts`, 1 test with 7 assertions |
| room members was the only room-level edit that wrote nothing to the log, unlike status, rename, tasks and objects | adding or removing a member left the log unchanged | the member picker now logs "Added <name> to the room" or "Removed <name> from the room" | `gotham-warroom-member-log.test.ts`, 1 test with 2 assertions |
| clicking a task's trash button also ran the row's `onClick`, which reselected the deleted task's id and overwrote the next-row pick that delete had just set | the picked row jumped back to the deleted task | the trash button stops propagation so delete keeps the pick on the following task | `gotham-warroom-delete-pick.test.ts`, 1 test with 2 assertions |
| the task rows had no keyboard path to their context menu, although Graph documents `Shift+F10` and the `ContextMenu` key for exactly that | both keys did nothing | the picked task row opens its menu on `Shift+F10` or `ContextMenu`, Escape closes it, and shortcuts keep yielding while it is open | `gotham-warroom-context-key.test.ts`, 1 test with 3 assertions |
| the room delete Alert ignored Escape and outside clicks, unlike the bundle's confirm Alerts, and a double activation of Delete sent two DELETE requests because the guard read React state | Escape left the alert open, and a same-tick double click produced 2 deletes | the Alert sets `canEscapeKeyCancel` and `canOutsideClickCancel` to false only while a delete is running, and `removeRoom` holds a ref for the request in flight | `gotham-warroom-delete-alert.test.ts`, 1 test with 2 assertions, red-checked with each guard removed |
| Rename room logged "Renamed room to ..." twice when Rename was activated twice in one tick | two identical log entries | `submitRename` holds a ref that `startRename` resets | `gotham-warroom-rename-once.test.ts`, 1 test with 2 assertions, red-checked with the guard removed |
| the Add task and Log update forms added two entries on a same-tick double submit | two identical tasks | both submit handlers read a ref copy of the draft and clear it before the state update | `gotham-warroom-submit-once.test.ts`, 1 test with 2 assertions, red-checked with the guard removed |
| choosing a status twice in one tick logged "Status set to ..." twice, because the guard read `room.status` from the render closure | two identical log entries | the status item compares inside the `patch` closure, which sees the latest pending room | `gotham-warroom-status-once.test.ts`, 1 test with 2 assertions, red-checked with the old guard |
| Complete, Delete and Unlink built their next state from the render closure, so a same-tick double click wrote the change twice and logged it twice | "Completed Alpha" logged twice | `toggleTask`, `deleteTask` and `unlink` compute inside `patch` and return the room unchanged when the change is already applied | `gotham-warroom-toggle-once.test.ts`, 1 test with 4 assertions, red-checked with the old `toggleTask` |
| Add as a task in the object menu added two identical tasks on a same-tick double click | two tasks named after the object | the menu item skips a task for the same object that was logged in the last second, so a later deliberate add still works | `gotham-warroom-object-task-once.test.ts`, 1 test with 2 assertions, red-checked with the guard removed |

The persistent flows suite had one test that failed intermittently when it ran beside other files: the room facet rename test read the renamed room's log right after the title changed, before the debounced save of the log had landed. It now waits for the log entry, and the suite passed in isolation and beside the new files.

A round 23 authenticated Chromium pass on port 8955 against PostgreSQL confirmed the first three on real data: 30 `j` presses left the picked row inside the viewport on a 40 task room, a double-click inside the editor kept "Task 3 edited", the edited row reported `draggable="false"`, and renaming "Other live room" from the side list kept the URL on the open room, kept its "Live unsent draft" and wrote "Renamed room to Other live room renamed" only into the renamed room, which read back from `/gotham/api/v1/rooms/<id>`. The server logged no stub calls during the pass. A second live pass confirmed the other two: the object row Copy link showed "Object link copied.", the log entry Copy text showed "Update text copied.", and the Objects drop highlight was on when entering the pane, still on over a linked object row, and off when leaving to the body.

## Surface status

No public frame shows any War Room surface, so none needs a diff under 2%. Each interaction surface below follows the Blueprint conventions of its neighbours in the same app and our sibling apps (ContextMenu, Popover Menu, Alert, Dialog, inline InputGroup, HTML5 drag), and each one is evidence-limited: tested and done, with pixels N/A before and after.

| surface | interactions | status | before / after |
| --- | --- | --- | --- |
| task table rows | click and keyboard pick, scroll to the pick, complete, inline rename, drag and Alt+arrow reorder, delete with Undo | evidence-limited, tested | N/A / N/A |
| task context menu | Complete or Reopen, Rename, Assign to me, Show only this owner, Move up and down, Delete task | evidence-limited, tested | N/A / N/A |
| task owner popover | UserPicker assign, shortcuts yield while open | evidence-limited, tested | N/A / N/A |
| add task field | `n` focus, filtered owner, placeholder names the owner | evidence-limited, tested | N/A / N/A |
| header room menu, Status menu, Owner menu | switch room, set status, filter owner | evidence-limited, tested | N/A / N/A |
| Room members popover | add and remove people or whole groups, one log entry naming everyone | evidence-limited, tested | N/A / N/A |
| Room actions menu | New, Copy link, Rename, Clear completed tasks with Undo, Delete with confirmation | evidence-limited, tested | N/A / N/A |
| side list room context menu | Open, Rename in place, Copy link, Delete | evidence-limited, tested | N/A / N/A |
| facets (rooms, status, task owner) | click to filter or toggle | evidence-limited, tested | N/A / N/A |
| charts | owner slice opens filtered Tasks | evidence-limited, tested | N/A / N/A |
| log entry context menu | Copy text with notice, Show tasks by author, Delete own entry | evidence-limited, tested | N/A / N/A |
| Objects pane and row menu | single and multi-object link drop and highlight, drag out, double-click open, Copy link with notice, Add as a task, Unlink | evidence-limited, tested | N/A / N/A |
| New room, Rename room dialogs and delete Alert | Enter submits, Escape and Cancel close, failure keeps the dialog | evidence-limited, tested | N/A / N/A |
| view switching | 1 to 4 keys and tab buttons | evidence-limited, tested | N/A / N/A |

Round 27 adds a row for concurrent writes. Saves carry a revision, a stale one is refused and the client replays its unsaved changes onto the fresh room, so the room no longer loses an editor's work.

| surface | interactions | status | before / after |
| --- | --- | --- | --- |
| room save queue | revision check, 409 refetch and replay, failure notice only on a second failure | evidence-limited, tested | N/A / N/A |
| task Undo notice | Undo after Delete task or Clear completed tasks, cleared on room switch | evidence-limited, tested | N/A / N/A |

A final round 23 live audit on port 8955 drove every flow in one Chromium session: create a room from the dialog, add tasks, `j` pick, `x` complete, `F2` rename, `Alt+ArrowDown` reorder, the task context menu with Assign to me disabled for your own task and Show only this owner, drag reorder, trash delete, the owner slice filter, the Status menu, logging an update then Copy text and Delete entry, the Objects pane, Rename room, and delete with Cancel then confirm. 17 of 17 checks passed with zero stub calls. A later live pass also confirmed that `Shift+F10` on a picked task opens its menu and that Complete from there persists. A final live pass on a persisted room activated Complete, Add, a Status item, Add as a task and Rename twice in one tick each: every one wrote and logged exactly once, and Escape cancelled the delete alert, with zero stub calls. Two checks first failed only because the script typed three tasks with no pause, so the debounced save had not flushed when it read the room back; a rerun with pauses persisted all three tasks, picked Alpha with `j` and set it done with `x`.

## Round 24: delayed owner assignment

The public War Room documentation path still returns Page Not Found, and the frame owner's renewed 1080p inspection of [Gotham for Defense Decision Making](https://www.youtube.com/watch?v=rxKghrZU5w8) at 00:00–05:15 shows maps and workbench rather than a room. There is no same-app source for this interaction. Before and after pixelmatch for the task context menu, room switcher and assignment result are N/A, not 0%.

A local flow audit found that **Assign to me** fetched the current user asynchronously and then patched whichever room was open after the fetch resolved. Switching rooms while the request waited could assign a task with the same id in another room, or lose the assignment when the new room lacked that id. The menu action now captures the source room id before awaiting the request and patches that room by id, checking that the task still exists and does not already have this owner. A failed lookup shows a visible retryable failure notice instead of an unhandled rejection. `server/test/gotham-warroom-assign-race.test.ts` delays the user lookup, selects another room whose task intentionally shares the id, then checks that only the original room's owner and log change. This mounted test requires no PostgreSQL; `gotham-warroom-flows.test.ts` covers the normal server-backed assign path. These are our own workflow choices, not a claim of a real-product match.

## Round 24: shortcuts from focused controls

A mounted Chromium keyboard audit found that with a task picked and focus on the **Log** view button, pressing `x` completed the task and `Delete` removed it. The global task shortcut handler excluded inputs and overlays but not buttons, links or selects. It now yields whenever the key originates from a focused interactive control; the task shortcuts continue to work from the non-interactive table or page. `server/test/gotham-warroom-focused-shortcut.test.ts` failed before the change because the picked task disappeared, then passed with five assertions verifying no task writes, no focus hijack and `x` still completes the picked task after focus leaves the button. The task table, view button and focused-key result have no public same-app frame, so before/after pixelmatch for each remains N/A.

## Round 24: public read-only task shortcuts

A public read-only room hides task edit controls, but its global `F2` shortcut previously opened the task editor. Mutating `x`, Space, Delete, Backspace, Enter and Alt+arrow keys now yield in read-only mode, and `startEdit` itself refuses to open the editor in that mode. Selecting a task and switching views remain available. `server/test/gotham-warroom-readonly-keys.test.ts` mounted the actual read-only component and failed before the fix (`F2` inserted an input); it passes after with three assertions confirming no inline edit, no changed task data and no PUT. Public task editing and shortcut-state pixelmatch is N/A before and after because there is no same-app frame.

## Round 24: read-only object drop affordance

The read-only Objects pane previously canceled a Dossier object-link `dragover` and highlighted itself as a valid target, but `patchRoom` rejected the attempted write after drop. The pane now rejects dragover without the highlight in read-only mode, and `dropObject` refuses the operation before lookup. The mounted public-room regression `server/test/gotham-warroom-readonly-drop.test.ts` failed before (the dragover was accepted) and passes after with two assertions. A regular room retains its tested object-link drop flow. This is a local affordance fix; before and after product pixel scores are N/A because no comparable War Room frame exists.

## Round 25: Home and End

With a task picked, `Home` and `End` now pick the first and last task and scroll it into view, matching `j` and `k` stepping. They yield from focused controls like the other task shortcuts. `server/test/gotham-warroom-home-end.test.ts` mounts the room and passes with three assertions, including that End does nothing while the Log button has focus. No public War Room footage exists, so pixelmatch is N/A and the keys are our own choice.

## Round 25: Unassign

The task context menu gains **Unassign** between Assign to me and Show only this owner. It is disabled for an unowned task, clears the owner and logs `<task> unassigned`, and reads the task inside the patch so a same-tick double click writes one log entry. `server/test/gotham-warroom-unassign.test.ts` passes with four assertions. No public War Room menu exists, so pixelmatch is N/A and the item is our own workflow choice.

## Round 25: Clear completed tasks

The Room actions menu gains **Clear completed tasks** between Rename room and Delete room. It is disabled when no task is done, removes every done task in one patch and logs `Cleared N completed tasks`. A same-tick double click writes one entry. `server/test/gotham-warroom-clear-done.test.ts` passes with three assertions. It ignores the owner filter on purpose, since it acts on the room. No public War Room menu exists, so pixelmatch is N/A and this is our own workflow choice.

## Round 26: reselecting the current owner

The public War Room overview still resolves to `/docs/404`, and the public documentation sitemap has no War Room entry. Exact searches using the app name with tasks, the app ID with walkthrough, and a video search for Gotham War Room collaboration returned unrelated products or the previously reviewed defense demo. `yt-dlp` was unavailable on this host, so no new video was downloaded. The timestamped sources above still provide no identifiable owner-picker workflow. The before and after product comparisons are N/A.

In the local Tasks view, open the owner picker, search for the current owner and select that result. Before the fix, the task stayed assigned to the same person but gained a spurious assignment in the Log. The picker now compares the selected owner with the latest task state and preserves both the task and the log when they match. The room save queue skips unchanged room objects. Choosing a different owner still updates the task, writes the room and logs the assignment. The mounted regression is `server/test/gotham-warroom-owner-picker.test.ts`. It failed first on the unexpected assignment log and passes after `128dec453` (1 test, 5 assertions through `slot.sh`), including zero PUTs for the unchanged selection and one PUT for the new owner. Earlier setup attempts hit host-load click timeouts or an incomplete deep-link fixture response; those were corrected rather than treated as application defects. Biome 2.3.6 and `git diff --check` pass, and merge-tree checks with the three sibling branches are conflict-free. The neighboring Unassign, Status-once and Toggle-once regressions also pass together through the limiter (3 tests, 10 assertions), preserving their same-tick protections after the save-queue identity guard.

The isolated server on port 8955 started against the assigned PostgreSQL database. A Chromium visit reached the local login route, but no authenticated workflow replay was completed in this round. The mounted owner-picker regression uses routed fixtures, not a real-persistence claim. The server was stopped by port and the assigned database and scratch captures were removed. Strict product parity cannot be certified without an identifiable public War Room sequence.

## Round 26: read-only shortcut event ownership

In a public read-only room, `n`, `Shift+F10` and the `ContextMenu` key were still consumed by the global task handler even though the Add field was absent and the task menu was disabled. There was no visible action. The handler now yields on those keys in read-only mode, leaving native context-menu and browser behavior available. Editable rooms retain their shortcuts.

`gotham-warroom-readonly-keys.test.ts` dispatches cancelable keyboard events and failed before the fix: all three returned canceled. After `474dea6af`, the read-only, editable context-key and focused-control suites pass together through the limiter (3 tests, 12 assertions). Existing F2, complete and delete read-only protections remain checked. A second batch passed all four checks for Clear completed tasks, Home/End, the editable object-drop highlight and rejecting object drops in read-only rooms (9 assertions). Biome and sibling merge-tree checks are clean. No public source shows a read-only War Room shortcut sequence, so product comparison remains N/A before and after; this is a local no-op-key correction, not an observed product gesture.

The PostgreSQL-backed `gotham-warroom-flows.test.ts` suite subsequently passed all 10 tests and 41 assertions through the limiter. It drove task keys, editing, drag reorder, room switching and confirmations, Dossier link drop, chart filtering and log ownership in Chromium. This run used the suite's isolated test server, not the port 8955 smoke above. The first attempt timed out while waiting for the limiter and never started the suite.

A final mounted sweep passed 5 tests and 30 assertions: inline task editing and delete confirmation, member add/remove logging, delayed assignment across rooms, owner-filtered task creation, and copy success/failure notices.

The final double-activation checks passed for Rename room and Delete room. Submit-once initially read an empty task list after its fixed 700 ms pause under host load; waiting for the actual successful room PUT fixes that test synchronization without changing production or weakening the task/log-count assertions. The synchronized submit test passes 1 test and 2 assertions (`8e79e4b54`).

All interaction inventory rows above are complete on the evidence-limited basis permitted by operator decision #15875 and the no-public-frame stop rule. The final exact image query for Gotham War Room shared-room tasks, owners and menus again returned nothing. There is no source frame to reopen or pixel-diff; the original timestamped adjacent-product exclusions remain unchanged. Blueprint menus, dialogs, inline inputs and drag conventions are retained, with the browser flow verification above. No outstanding teammate request or unfinished owned team row remains.

## Round 27: two editors in one room

The public source position has not moved. `/docs/gotham/war-room/overview/` answers 308 to `/docs/404` with the "404 Error, Page not found" body, and a fresh `ytsearch10:palantir gotham war room` returns the Maven demonstration, two Karp clips, commentary videos and an ontology walkthrough, none of which show a room. Every comparison in this note stays N/A before and after, so this round follows operator rule 1 from post 80162: match the Blueprint conventions of the neighbouring apps and record the state.

The documented concurrency gap is closed. Room saves send the whole room, so two editors overwrote each other: the second writer's PUT replaced the first writer's tasks and log with its own stale copy, and nobody was told.

Rooms now carry a `revision`, following the Slides deck pattern already in `server/lib/gotham-store.ts`. `POST /gotham/api/v1/rooms` stamps `revision: 0`. `PUT /gotham/api/v1/rooms/<id>` takes the revision inside a transaction with `select ... for update`, refuses a stale one with `409 Gotham:RoomRevisionConflict` naming the held revision, and otherwise saves and returns `revision + 1`. A PUT with no revision still saves, so an older client or a script is not broken, and the compass resource rename and flush still run through `updateFile` exactly as the deck path does. A malformed revision is a `400 Gotham:InvalidRoomRevision`.

The War Room client no longer loses the change it was trying to save. Its per-room save queue keeps the change closures that are not yet acknowledged. On a 409 it fetches the room again, replays those closures onto the fresh copy, shows the merged room and saves once more with the fresh revision. Only a second failure raises the existing "Could not save changes to <room>" notice with Retry. A successful save adopts the revision the server returned, so the next edit is never stale.

| check | before | after |
| --- | --- | --- |
| second editor's PUT with a stale room | overwrote the first editor's tasks, 200 | `409 Gotham:RoomRevisionConflict`, stored room unchanged at revision 1 |
| PUT with no revision | saved | still saves and advances the revision |
| Complete a task while another editor added one | the other task disappeared | both tasks present, one `Completed <task>` log entry, no failure notice |

`server/test/gotham-warroom-concurrent.test.ts` drives the real server through login and asserts the refusal, the untouched stored room, the successful merged retry and the legacy write (2 tests, 12 assertions). `server/test/gotham-warroom-revision-conflict.test.ts` mounts the production component, answers the first PUT with a 409 while the fixture room gains a task from "the other editor", and asserts that a second PUT follows, the completion lands, the other editor's task survives in the table and the log shows one entry. It failed before the replay (only one PUT, the completion lost) and passes after (1 test, 4 assertions). The ten-test persistent flows suite and the same-tick batch (toggle, status, submit, owner picker, unassign, clear completed) stay green.

An authenticated live replay on port 8955 against the assigned PostgreSQL database created a room at revision 0, let a second client add "Added by the other editor" to reach revision 1, then completed "Seed task" in the browser. The room read back at revision 2 with `t0:true other:false`, one log entry `Completed Seed task`, zero failure notices and zero stub calls.

## Round 27: group members and multi-object drops

Two more interactions were only partly done, both found by comparing War Room with our own sibling apps rather than with a frame, because there is no frame.

The room members picker is a shared `UsersInput`, so choosing a group adds every one of its people at once. The log only named the first of them, so adding a three person group read as "Added Ada Lowe to the room" and the other two arrived unexplained. The member change now names everybody it added or removed, joined as "A and B" or "A, B and C". A single person reads exactly as before. `server/test/gotham-warroom-member-group.test.ts` serves a group of three from the directory, drops it on the room and asserts both the stored members and the single log entry; it failed before with only the first name and passes after. The existing single member test still passes unchanged.

The Objects pane accepted only the first link in a `text/uri-list` drop, although Gaia and Graph already read every line of the same payload through `droppedObjectRefs` in `web/gotham/gaia-workspace.ts`. Dragging three objects out of Gaia or Graph silently linked one. The pane now reads every line through that same shared helper, de-duplicated and capped by it, fetches the objects together, links the ones that are new to the room and writes one log entry naming them. Objects already linked are skipped without a log entry, and a drop where nothing resolves keeps the existing single or plural failure notice. A partial drop says how many of them failed.

| check | before | after |
| --- | --- | --- |
| drop three object links at once | one object linked, one log entry naming it | three linked in order, one entry `Linked North pump, South pump and East pump` |
| drop two links already in the room | one skipped | both skipped, no extra log entry |
| drop a link that does not resolve | single failure notice | unchanged |
| drop one good and one missing link | the good one linked, no word about the other | the good one linked and `Could not link 1 of 2 dropped objects.` |

`server/test/gotham-warroom-multi-drop.test.ts` drives the real pane with a multi-line payload and covers all four rows. It failed before the change with one object linked and passes after (1 test, 5 assertions). The read-only pane still refuses the drop, and the drop highlight test is unchanged. The ten-test persistent flows suite stays green, including its own single-object drop case.

## Round 27: undo after removing tasks

Delete task and Clear completed tasks removed work with nothing to take it back. Our Workbench already answers the same situation with an eight second Undo after archiving cards, so War Room follows that convention rather than a frame it does not have.

Both actions now remember what they removed, with each task's original position, and show a notice in the room with an Undo button for eight seconds. The notice reuses the existing `.gx-wr-notice` Callout layout and needs no CSS. Undo puts the tasks back at their old positions, skips any that are already back, and writes one log entry, `Restored task <name>` or `Restored <n> tasks`. Switching rooms clears the notice, and it only shows in the room it was raised in. The delete and clear patches now record what they removed inside the patch, so a same-tick double activation still removes and logs once.

`server/test/gotham-warroom-undo.test.ts` deletes the middle of three tasks and restores it to the middle, and clears two completed tasks and restores both in order (2 tests, 6 assertions). Both fail on the previous component, which has no Undo control, and pass now. The ten-test flows suite, the same-tick toggle, delete-pick and clear-done tests and the read-only shortcut test stay green. Pixel comparison is N/A as for the rest of this note.

## Round 28: public workflow recheck

The public [War Room overview](https://www.palantir.com/docs/gotham/war-room/overview/) again follows redirects to `/docs/404` with HTTP 200. Exact web searches combining Gotham, War Room, tasks and members return third-party redesigns or commentary, not a product interaction sequence. A documentation-scoped query returns [Boardroom](https://www.palantir.com/docs/foundry/boardroom/overview/), whose public overview describes a director agent and subject-matter AI agents. It is not evidence for the older room, task-owner, member and log application. No Boardroom controls or workflows were copied into War Room.

Two fresh public YouTube queries combined the application name with tasks/members/demonstration and developer-deskside/collaboration. The first returned no candidates; the second returned an unrelated beginner Ontology walkthrough (`Tj0YAbm41vM`, 33 minutes). It was excluded by title, not claimed as inspected footage. No additional video was downloaded. The timestamped adjacent-product exclusions in the source table remain historical inspection results, not new round 28 frame reviews.

Every inventoried interaction surface remains **N/A before → N/A after**: task picking/editing/completion/reorder/deletion and Undo, task menus, owner picker and filtered add, room/status/owner menus, members, room actions and facet menus, facets, owner charts, log menus, object linking and multi-drop, create/rename/delete dialogs, view keys and concurrent saves. There is no identifiable same-app public sequence or image from which to register an overlay or derive a new shortcut, menu label or step order. Existing Blueprint and sibling-app conventions are retained. No speculative runtime change was made, and no strict 1:1 match is asserted.

### Round 28 local verification limits

The scoped limiter run of `gotham-warroom-revision-conflict.test.ts` and `gotham-warroom-undo.test.ts` completed with **0 pass, 3 fail and 1 unhandled error**, with no assertions reached. Revision replay hit the harness's 240-second timeout; Undo encountered `goto: Target page, context or browser has been closed` and a 60-second timeout. These are failed verification attempts, not passing regressions. No test or production code was weakened or changed. Historical round 27 passes above remain historical.

The assigned database did not exist at startup and was created locally. The isolated Gotham server eventually reached its ready log on port 8955 after roughly eight minutes. A separate 180-second authenticated Chromium smoke attempt produced no progress before its outer timeout; the room table was still empty when checked, so no persistence or screenshot replay is claimed. Shared machine load was approximately 247–274 during these attempts. This establishes a local execution limit, not a product defect or parity result. Two additional limiter attempts for the PostgreSQL concurrency suite (120 and 300 seconds) produced no test output before their outer timeouts. A 300-second isolated revision-replay retry likewise produced no assertion output. No fresh passing result is claimed. The owned port 8955 server was stopped by port, the assigned database was dropped and temporary scripts and source scratch were removed. A subsequent longer isolated PostgreSQL concurrency retry reached the server readiness loop but failed after 176.7 seconds because its test server never became ready (0 pass, 1 fail; 273.85 seconds overall). Its generated `fossantir_test_warroom_concurrent` database was then dropped. The renewed exact app-ID web search and quoted task image query added no identifiable War Room reference.

### Round 28 follow-up: rename during a revision conflict

A mounted production-component reproduction confirmed the static concurrency concern for inline rename. The fixture accepts the first edit as a conflict while another editor adds a task. Before the fix, the retry sent the captured task array: the renamed text persisted but the other editor's task disappeared (`expected true, received false`). Inline rename now finds the task inside the latest room passed to its change closure, maps only that task's text and returns unchanged if it has already been renamed or removed. It preserves concurrent additions and other task fields.

`server/test/gotham-warroom-rename-conflict.test.ts` failed on the lost task before the fix and passes after (1 test, 4 assertions through the limiter). It verifies the second PUT, renamed task, surviving addition, one rename log entry, and the resulting Log/Tasks views. Earlier attempts timed out; the successful isolated run took 352.37 seconds overall, with 187.90 seconds inside the case. The existing completion-conflict neighbor also passed (1 test, 4 assertions). Commit `986fb1a7c9` contains only the rename repair and its regression; Biome and diff checks pass.

An ID-based keyboard/drag reorder candidate was explored, but its mounted checks repeatedly timed out during post-save UI reads under host load. That candidate and its test were removed instead of retaining unverified changes. The reorder replay gap remains below. A final neighboring inline-edit and submit-once run reached 13 passing assertions but timed out both cases (0 pass, 2 fail, 450.37 seconds overall); this is not a fresh neighboring-suite pass. No source shows a real-product conflict or rename sequence, so before/after product comparison remains N/A, not a gesture or pixel-parity claim.

## Gaps left

- Keyboard access to row menus is split by owner. Task rows take `Shift+F10` and the `ContextMenu` key through the flows keyboard handler. Room facets and the object row's share button already work, because both are real buttons and the browser sends a native contextmenu event on them. Making the log entry and linked object rows themselves focusable is a tab order and focus ring change, so the look-states owner took it (post 43279) and shipped it in fc9e1d3cb: both rows take focus and open their menu on `Shift+F10` or the `ContextMenu` key when the row itself is focused, and the share button keeps its own path. A merge-tree check of the flows branch against that commit is clean.
- No public reference for any War Room workflow, so the order of steps, shortcut keys and menu wording are our own choices.
- The revision replay path still needs a targeted reorder conflict regression. `saveTasks(next, text)` replaces the whole task array captured by Alt+arrow and drag reorder; replaying it after another editor adds a task may discard the addition despite the revision guard. Inline rename is now fixed and covered separately, and completion retains its functional task-map coverage. Their green results do not prove the reorder paths; the unverified reorder candidate was removed.
- Tasks have no due dates, priorities or comments, and the room has no live presence.
- Dropping files or artifacts other than object links is not handled. Object links now arrive in any number in one gesture, through the same shared helper Gaia and Graph use.
