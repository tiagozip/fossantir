# Namespace and project service

`server/services/compass-hierarchy.ts` implements the Compass `NamespaceAndProjectService` under `/compass/api/hierarchy/v2` using the shared Compass resource tree, role-grant state, marking enforcement, enrollment settings, and Postgres KV storage.

Namespaces and projects can be created and updated, including service projects, filesystem IDs, enrollment ownership, Maven coordinates, access-request configuration, organization markings, and role grants. Batch lookups derive projects, namespaces, enrollments, quotas, Maven mappings, and effective grants from that persisted state rather than returning fixed entries. Generated project RIDs are persisted as reservations.

The client contracts accept either arrays or objects containing `rids`, `resourceRids`, `namespaceRids`, `enrollmentRids`, `mavenGroups`, `ids`, or `resources`. Batch responses are maps keyed by the requested value. Namespace quota entries contain `namespaceCount` and `namespaceLimit`; project entries include their decorated Compass resource and role data.

The r15 traced regression pass covers all 14 assigned operations on the existing handlers. It also checks unique persisted RID reservations, filesystem replacement without changing another namespace, object-form batch filtering, idempotent access-request patches, and independent project access configurations. No new tables or parallel stores are needed; the unresolved/unhandled inventory labels are stale.

`server/test/compass-hierarchy-v2.test.ts` creates and mutates a namespace, project, and service project, then verifies all 23 NamespaceAndProjectService operations, including ancestry lookups, marking cleanup, access configuration patches, Maven mappings, and principal-specific effective roles.

The r17 isolated traced run passes with 109 assertions and verifies all 14 assigned paths again. It additionally resolves a project's child and grandchild folders to the enclosing namespace and checks that changing a namespace's Maven prefix changes the enrollment batch lookup. Existing shared resource and metadata stores supply the results; no duplicate handlers or tables were added.

The r16 isolated traced run passes with 102 assertions. It additionally verifies that conjunctive marking lookup inherits namespace markings without leaking a sibling project's markings, and cleanup preserves the sibling's own markings. All 14 assigned paths have successful traces containing Postgres state or shared Compass memory. The existing implementation needed no replacement.

## Markings and updates

All project and space update endpoints (`PUT /hierarchy/v2/{projects,service-projects,namespaces}/{rid}`, `POST /hierarchy/projects/{rid}` and `POST /hierarchy/service-projects/{rid}`) go through `updateContainer` in `server/services/compass-hierarchy.ts`.

- changing markings needs `compass:apply-markings` on the resource, which only Owner has. removing one without it answers `Compass:NotAuthorizedToDeclassify`, adding one answers `Compass:NotAuthorizedToUseMarkings`.
- adding a marking also needs access to that marking, unless the caller is an admin or the marking belongs to one of the caller's organizations. creating a folder, project or space applies the same check.
- `cbacProjectMarkings.cbacContainerMarkings` replaces the previous classification markings and keeps the others. `cbacMarkingConstraint`, `mandatoryMarkingConstraintPatches`, `projectAccessRequestConfigurationUpdate` and `roleSetUpdates` are stored.
- patch fields are applied and never saved or returned.
- `roleSetUpdates.*.rolesMap` is not applied to existing grants, and `projectInheritanceRoleGrantPatches` on a space is ignored.
