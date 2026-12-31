# ontology permissions

`server/services/ontology-permissions.ts` implements `OntologyPermissionService` under `/ontology-metadata/api/permissions`. `server/test/ontology-permissions.test.ts` exercises every operation listed below through the router, and traced calls read or write postgres-backed state.

## Permission reads

Single reads cover ontologies, object, link and action types, interfaces, shared properties, rule sets and workflows. Bulk reads cover ontologies, interfaces, shared properties, type groups, object types, link types and action types; the object, link and action `/users` variants evaluate each requested principal separately. The three plain type-bulk routes previously had a fixed response in `ontology-metadata.ts`; they now dispatch to this service and derive permissions from the requested types and caller. Capabilities are computed through `server/lib/authz.ts` from Compass role grants, custom roles and project inheritance rather than fixed booleans. `ontologyCreate` evaluates ontology edit access on the root.

## Roles and projects

`updateEntityRoles` and `bulkUpdateEntityRoles` validate all grant patches, authorize each entity and atomically persist additions/removals in the Compass state. Dry runs validate without writing. Editor and suggested-role operations derive principals from entity or backing-dataset grants, including both endpoint object types for link datasource suggestions. Editor discovery inherits destination-project grants for moved types until the entity receives explicit roles, like the permission reads.

Project migration, migration status, public-project reversion and entity moves use the `ontology-permissions/projects` kv record. Updates lock the record's namespace/key in a PostgreSQL transaction so concurrent package and project changes cannot overwrite one another. Migration authorizes each destination and its exact entity list before moving anything; reversion reports only entities that were still public. Permission reads inherit from the destination project until explicit entity roles are applied. Package membership is persisted, supports add/remove and moving an entity between packages, and package role updates atomically update the package plus its current members.

## Verification

The r17 focused test run matched all 30 assigned operations reported as unhandled to successful router calls with `pg` trace evidence (10 tests, 106 assertions). The existing implementation was already live; the scoring inventory was stale. The extractor now explicitly maps `OntologyPermissionService` to `ontologyMetadataApi`, and the focused probe confirms all 34 service operations are handled there. Bulk selectors reject malformed entity ids, ontology entries and user ids before permission evaluation. Additional regression tests check all three `/users` routes with two independently granted entities and two principals, proving the nested maps do not reuse the caller's permissions. Regression cases cover concurrent package additions, denied project migration, repeated reversion and malformed bulk role patches. The existing handler and test already covered the assigned operations on this branch's base, despite the stale inventory reporting them as unhandled. The previous extractor supplied both `ontologyMetadataApi` and `multipassApi` candidates; its explicit mapping now avoids the false ambiguity. Regenerate the scoring inventory after merging; no endpoint alias or duplicate permission store is needed.

## Shapes inferred from the client

- Permission maps are named by singular kind, for example `{objectTypePermissions:{rid: permission}}` and `/users` nests by user id.
- Role mutation returns an empty success object; subsequent reads expose the change.
- The client nests the principal id, for example `{type: "user", user: {user: id}}` and `{type: "group", group: {group: id}}`. Writes accept that and the flat form, reads return the nested form.
- The client grants `ontology:discover`, `ontology:view`, `ontology:edit` and `ontology:manage`. `server/lib/authz.ts` gives them the operations of the matching Compass roles. `ontology:unrestricted` counts as manage and `ontology:unrestricted-edit` as edit.
- Suggested-role and editor responses use principal ids in `editors` and `owners`. Grants to everyone are left out because the client resolves each id as a user or group. Both refuse a caller who cannot view the type, and migration status leaves out entities the caller cannot view.
- Migration results are keyed by destination project, each `{type: "success", success: {entityRids}}` because the client visits them as a union, while migration status is keyed by entity rid.
- Package writes return current `entityRids`; move/revert writes return the affected entity rids.

The `/users` reads report on other users only when the caller can view the entity. Otherwise the answer holds the caller's own entry alone. `server/test/ontology-registry-access.test.ts` covers this.
