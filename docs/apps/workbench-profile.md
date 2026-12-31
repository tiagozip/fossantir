# Civilian Workbench board profiles

Workbench is original Gotham-style code, not a captured Target Workbench client. The public native article establishes that detail panels and requirements can differ between workflows; it does not establish a configuration API, editor, seven universal panel types or the semantics of redacted event fields. This implementation is a civilian configuration model, not an inferred proprietary wire contract.

## Storage and compatibility

An optional `profile` lives beside `name`, `cards` and `cardOrder` in the existing `/gotham/api/v1/boards` payload. `POST` and `PUT /{id}` persist it in the existing `gotham_items.data` JSONB through the authenticated Compass resource store. Existing resource permissions, names, settings, autosave queue and retry behavior remain in use. No table or SQL migration is needed.

Version 1 has `tabs` and `checklist`. Tabs have stable `id`, user-editable `label` and `kind`: `checklist`, `properties`, `links` or `activity`. Checklist/Links/Activity may each occur once. Multiple property panels can select distinct property subsets from an ontology object type using `selection: { objectType, keys }`. Without a selection a property panel displays all the selected object's properties. A type mismatch shows an honest empty state, not properties from another object. If the saved type is not listed in the ontology, the editor marks it unavailable and retains the saved selection until you change it. Links retain real link loading and Add/Show card actions; Activity retains real persisted card logs.

Each requirement has stable `id` and editable `label`. Completion stays in the existing card `checks` array, preserving Gaia and Inbox consumers. Applying configuration remaps every card's checks by requirement identity in one board update. Reordering/renaming retains completion, new requirements start false, and removal discards completion. Apply never moves cards. Completing the last pending requirement keeps the existing next-column behavior. Empty checklists do not auto-advance. Stage names still come from Gotham settings.

Boards with no profile retain the exact previous four tabs and four civilian requirements. They are not rewritten on read. On first Apply those requirements acquire stable `default-0` through `default-3` IDs without losing booleans. Malformed or future-version configurations are preserved on unrelated saves and cannot be overwritten by this editor; their checklist is visibly unavailable. This is a lazy additive compatibility adapter, not a claim of migration from an external profile format.

## Editing

Open a saved board, then **File → Configure board profile…**. The Blueprint dialog supports renaming, adding, removing and reordering panels and requirements, plus ontology property selection. Apply updates the active board through normal autosave. Cancel/Escape discards the draft. Closing the dialog returns focus to File if focus would otherwise be lost. Empty titles, duplicate singleton panels and empty filtered property selections are invalid. The last panel cannot be removed. New boards start with the legacy default, not another board's configuration. Public read-only boards have no configuration command.

The editor is original functionality, not a source-looking reconstruction. It uses existing Blueprint controls and the existing ontology rather than invented property values. Grouped Activity events and external workflow automation remain outside this model; no inactive labels or non-civilian workflow names are added.

## Verification

- `server/test/gotham-workbench-profile.test.ts`: schema and identity remapping.
- `server/test/gotham-workbench-profile-editor.test.ts`: unavailable types, future versions, Escape, empty checklists and compact dialog controls.
- `server/test/gotham-workbench-profile-mounted.test.ts`: mounted draft editing, property panel content, completion, reload, cancel, validation and narrow long requirements.
- `server/test/gotham-workbench-profile-store.test.ts`: authenticated board API and SQL roundtrip, author preservation, board isolation, real File menu editor and reload.
- `bun scripts/capture-gotham-workbench-detail.ts output --configured`: deterministic configured civilian Checklist, Activity and filtered property captures, with a complete profile/object manifest. No reference labels are copied. This fixture is not like-for-like source data and cannot establish pixel parity.

See the [states footage note](../reference/footage/ref-gotham-workbench-look-states.md) for fixed native comparisons and explicit residuals.
