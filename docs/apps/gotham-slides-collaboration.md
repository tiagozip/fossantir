# Standalone Slides: concurrent edits

The [G-Cloud 14 service definition](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92736/801146272055049-service-definition-document-2024-05-02-1537.pdf), printed page 9 and the caption on page 10, documents simultaneous deck assembly. It does not show how conflicts are resolved. The standalone editor uses an optimistic deck revision, not live presence or automatic merging.

## Saving and recovering a draft

A save succeeds only if the stored deck revision matches the editor's base revision. If another editor saved first—even on a different slide—the stale editor keeps its draft and shows a conflict. It can download the draft as JSON or save it as a separate deck. The separate deck follows normal deck creation permissions and destination rules; it does not replace the shared deck or inherit its sharing settings. To combine edits, keep the copy or download, reopen the latest shared deck in a fresh tab, and manually apply the intended changes. Save or download a conflicted draft before refreshing or closing its tab: draft retention is in memory.

## API contract

`GET /gotham/api/v1/decks` and `GET /gotham/api/v1/decks/:id` include a numeric `revision`. New and pre-existing unversioned decks start at zero. `PUT /gotham/api/v1/decks/:id` requires the revision alongside the changes; the response includes the new revision. A missing or invalid revision returns `428`, a stale revision returns `409` without changing the deck or Compass title, and an inaccessible or trashed deck is not writable. Existing edit and trash permissions still apply. Clients that sent unconditional PUTs must reload and supply the revision. Successful writes retain the exact requested slide array, including order, removals and nested template data. One editor's serialized autosaves carry forward the revision from its own previous successful write.

## Verification

Run `server/test/gotham-slides-collaboration.test.ts` with `FOSSANTIR_SLIDES_ORIGIN` pointing at an isolated server started with `FOSSANTIR_PRODUCT=gotham` and disposable admin credentials. Two independent Chromium contexts use civilian library, garden and market slides. The tests cover simultaneous PUTs, stale reorder and deletion, read-only grants, repeated autosave, download, failed recovery retry and separate saved copies surviving reload. There is no public reference for the conflict controls. Presenter behavior is unchanged.
