# OntologyEntitiesMigrationService

Migration reads are available under `/ai-fde/api/migrate` and `/ontology-metadata/api/migrate`:

- `GET /getAdminMigrateEntitiesPermissions` returns `canMigrateEntities` from caller admin status and persisted organization-administrator roles.
- `POST /getEntitiesWithOrganizationsInDefaultOntology` reads the existing entity definitions, organization claims, and persisted action-type organization assignments; RID lists limit the results.
- `POST /getEntityDependencies` computes backing dataset and link dependencies from existing object/link definitions.
- `PUT /migrationStatus` reads persisted project locations for requested entity RIDs. Its cross-ontology migration state remains `notStarted`, since no cross-ontology migration engine exists locally. `entityLocations` is a local extension rather than a captured field.

The bundle supplies `sourceOntology`, `targetOntology`, type-specific RID arrays and target-folder maps for entity migration, `{sourceOntology, targetOntology, organizationRids, dryRun}` for organization migration, and `{targetNamespace, dryRun}` for private migration. No captured migration body exists.

Blocked writes: `PUT /actionTypes`, `POST /adminOffboardOntologyEntities`, `POST /defaultToPrivate`, `POST /ontologyEntities`, and `POST /organizationEntities`. Rechecked against the client migration bridge and consumers in `1e9366f6…js`: `server/lib/ontology-registry.ts` can persist multiple ontology metadata records, but object and link definitions in `server/lib/store.ts` remain global and `server/services/ontology-metadata.ts` attributes entities to its single ontology RID. No per-entity ontology ownership is available to move. The entity-association table stores resource references, not entity ownership. Moving strings or recording a completed job would falsely claim an ontology migration. These operations need multi-ontology ownership and transactional updates of entity definitions, Compass authorization, and external references; namespace privacy migration additionally needs an owned entity set for the target namespace. The five routes now reject with `Default:InvalidArgument` instead of falling through to a canned success. No successful migration is claimed or fabricated. Tests for reads and explicit rejections: `server/test/ontology-entities-migration.test.ts`.
