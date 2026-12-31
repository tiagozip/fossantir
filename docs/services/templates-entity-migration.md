# TemplatesEntityMigrationService

Base: `/foundry-templates/api`. The three handlers remain canned and are not claimed as live or verified.

The templates app bundle `e0111997...js` supplies the migration contract:

- `POST /templates/migrate-entities/preview` receives `{individualPreviewEntityMigrationRequests: [{type: "previewOntologyMigrationRequest", previewOntologyMigrationRequest: {sourceOntologyRid, targetOntologyRid, templateInstanceRid}}]}`. The page reads `individualPreviewEntityMigrationResponses[0].previewOntologyMigrationResponse.templatesGeneratedOntologyResources` and `.userCreatedOntologyResources`. Each preview row needs `rid` and `displayName`.
- `POST /templates/migrate-entities/migrate` receives `{individualEntityMigrationRequests: [{type: "migrateOntologyRequest", migrateOntologyRequest: {sourceOntologyRid, targetOntologyRid, templateInstanceRid}}]}`. The page waits for success before showing its success dialog.
- `POST /templates/migrate-entities/change-ontology-input` appears in the generated bridge class, but no invoking consumer or concrete request/response payload was found in the available bundles. No captured migration body exists under `server/captured/`.

Local blocker, rechecked for r13: `server/lib/ontology-registry.ts` can now persist multiple ontology metadata records, so absence of destination metadata is no longer the blocker. However, `server/services/ontology-metadata.ts` still attributes resolved entities to its single `ontologyRid`, and `server/lib/store.ts` keeps object and link definitions in global collections without per-ontology ownership. Template deployment's `copyArtifacts` in `server/services/foundry-templates.ts` copies Compass descriptors only, not ontology object types, actions, links or backing definitions. Consequently there is no per-ontology persisted entity ownership to migrate or real template-generated ontology entity set to preview. Updating a template's string input map would not perform the requested entity migration and is intentionally not presented as an implementation.

The ontology entity-association table stores links between entity and resource identifiers, not entity definitions or ownership. Moving those association rows would not migrate the entities that the UI previews.

The r15 recheck confirmed the same store-level blocker. `ObjectTypeDef` and `LinkTypeDef` have no ontology ownership field, and `/ontology/ontology/getOntologyRidsForEntities` assigns every recognized entity to the same ontology. The existing `moveEntities` helper in `server/lib/ontology-permission-projects.ts` changes project membership, not ontology ownership. The client derives the source ontology from the deployed instance's ontology artifact mapping; this mapping does not identify which ontology entities the installation created. A preview based on the global lists would incorrectly include unrelated entities, and changing the mapping alone would leave those entities in the source. No successful trace is claimed for these three operations.

Prerequisites: multi-ontology entity ownership in the existing ontology store, type-specific template deployment, and a concrete change-ontology-input payload. Preview should then classify template-generated versus user-created entities from actual instance artifact mappings, and migrate should update the existing entity store transactionally.
