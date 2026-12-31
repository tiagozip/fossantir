# Slides concurrent-editing follow-up

## Evidence and scope

G-Cloud 14 service definition, printed p9 and p10 caption, explicitly documents simultaneous deck assembly. The supplied parent research note was read but not modified. No pictured conflict dialog or presenter workflow was inferred. This branch implements revision preconditions with explicit recovery rather than automatic slide merging. The standalone client in `web/gotham/slides.tsx` is the contract for `/gotham/api/v1/decks`; a targeted bundle search found no captured client contract for that local path.

| Surface / state | Behavior verified | Before / after product pixelmatch |
| --- | --- | --- |
| Ordinary single-editor autosave | Two sequential server saves increment revisions; serialized, cross-deck and stale-response regressions pass. | N/A / N/A (no visual change) |
| Concurrent different-slide edits | One atomic write succeeds; the stale write is rejected without changing either local draft or stored winner. | N/A / N/A (no public conflict frame) |
| Conflict warning | Explains that the local draft is retained, shared deck unchanged, and a separate copy preserves both versions. | N/A / N/A |
| Draft download | JSON contains the losing editor's latest text and full slide payload. | N/A / N/A |
| Save draft as new deck | Creates a normal authorized independent artifact, switches only if the same draft remains active, leaves shared deck untouched; both versions survive reload. | N/A / N/A |
| Recovery failure / retry | Failed POST leaves draft in place and reports error; retry successfully creates the copy. | N/A / N/A |
| Order / slide removal / deck deletion | Exact accepted order and removed slides survive stale rejection; trashed decks cannot be resurrected by PUT. | N/A / N/A |
| Authorization | Reader can GET but cannot PUT or DELETE; unauthenticated PUT rejected. | N/A / N/A |

## Verification results

Commit `db3ec77c5`. Private database `fossantir_r25_ref_gotham_slides_flows_slides_collaboration`, local port 8991, `FOSSANTIR_PRODUCT=gotham`. Fixtures: Library opening / Saturday hours, Community garden / Spring planting, Local market / Weekend stalls. No source deck text copied.

- `server/test/gotham-slides-collaboration.test.ts`: 2 passes, 34 assertions, two independent authenticated Chromium contexts, real server/PostgreSQL. `FOSSANTIR_SLIDES_ORIGIN` must be set or this integration file is skipped.
- Autosave regression files `gotham-slides-save`, `gotham-slides-autosave-browser`, `gotham-slides-stale-save`: 5 passes, 14 assertions.
- Legacy-revision probe removed the stored revision field, read revision 0, saved revision 1, attempted stale revision 0, then read back `Open Sunday` unchanged.
- Operation tracer `.local/deck-trace/test-221516.jsonl` reports `state:["pg"]` for POST, GET, PUT and DELETE. The probe explicitly wraps the Gotham service: the server imports that service before normal tracer registration, so ordinary server tracing did not capture those routes. No tracer code was changed.
- Biome checked all touched TypeScript with `--write`: no changes applied. Existing Slides JSX has four unrelated accessibility errors; shared store has eleven pre-existing unused-destructure warnings; the integration test has six non-null assertion warnings, no errors. `git diff --check` passes.

Initial test attempts exposed setup issues rather than accepted results: default Foundry product rendered a route 404; starting the disposable server with `FOSSANTIR_PRODUCT=gotham` fixed it. A navigation-event wait on `history.replaceState` timed out after successful recovery; checking the actual query parameter resolved the test synchronization without weakening persistence checks. One attempt was interrupted by a host restart. The final complete run is green.

## Independent-review follow-up

Review found and fixed two additional paths: revision saves now use the database's ambient `transaction()` helper so authorization reads share the same connection rather than deadlocking a one-connection pool; shared shell title edits skip unconditional Compass rename for decks and go through the Slides revision-checked callback. All other artifact rename paths are unchanged. Verified against a restarted isolated server with `FOSSANTIR_PG_MAX=1`: API concurrency/authorization case passes with 22 assertions; two-context recovery plus successful and conflicting shell-title edits passes with 14 assertions. The winner's shared title survives, and the losing title is preserved on the recovered copy. An initial title locator matched both the form and shell title inputs; scoping to `.gx-artifact-title input` fixed the test ambiguity.

`server/test/gotham-slides-recovery-pending.test.ts` adds mounted coverage for editing while copy POST is held and switching to a different deck before it returns. It verifies no newer local text is dropped, no other active deck is displaced, nested template values survive, and the shared fixture is unchanged (1 pass / 11 assertions). The conflict warning now explicitly advises saving/downloading before closing or reloading. No public same-state pixels exist for these recovery states (N/A / N/A).

A second independent review reproduced a deferred persistence bug: calling the Compass store's scheduled flush inside the ambient transaction made its timer inherit an already-finished connection. The deck path now defers scheduling until after the transaction returns. `server/test/gotham-slides-durability.test.ts`, run with `FOSSANTIR_PG_MAX=1`, verifies no flush failure, persisted `resources.name` matching the accepted deck title/revision, and stale rename rejection without changing that stored name (1 pass / 7 assertions). The reviewer reproduced the failure before this fix; no shared database helper or store flush behavior was changed.

Final revalidation after `9140d65bf`: complete real-server two-context suite passes 2 tests / 36 assertions with a one-connection pool, with no store-flush failure in the server log. Mounted autosave and pending-copy suites pass together (6 tests / 25 assertions). Final tracer smoke again reads legacy revision 0, writes revision 1, rejects stale revision 0 and retains `Open Sunday`. Merge-tree with the conditional-template follow-up remains clean. Port 8991 and the assigned private database are removed.

Independent final review re-ran the original timer reproduction at pool max1 without an explicit flush after save: after 300ms the renamed resource and deck title both persisted at revision 1, with zero flush failures. No blocking findings remained. Adjacent Share, save-before-navigation and JSON export regressions also pass together (4 tests / 26 assertions). Delete retry, late delete failure on another deck, and pending-create deck-switch regressions pass together (3 tests / 23 assertions). Latest shell-flows and conditional-template merge-trees are conflict-free.

Final conflict-state public search (`Gotham Slides "conflict" "deck" collaboration`) returned unrelated presentation templates and generic issue trackers, not a Gotham conflict screenshot. Recovery warning, copy pending/error and download states remain evidence-limited Blueprint Callout/Button conventions; no pixelmatch baseline is invented.

## Limits

No automatic merge or cross-user live updates, presence, presenter changes or broad visual-parity claim. Conflict drafts stay in memory until copied/downloaded; users must preserve them before refreshing or closing. Recovery is an independent deck, not an overwrite and not an inherited sharing grant. See `docs/apps/gotham-slides-collaboration.md` for API compatibility and manual reconciliation guidance.
