# organization and project service

The legacy `OrganizationAndProjectService` is mounted at `/compass/api` by `server/services/000-compass-organization-project.ts`. The bridge declarations in bundle `2512cdfa...js` specify the methods and paths. No legacy hierarchy response captures exist; shapes remain inferred. The operation extractor explicitly maps this service to `compassApi` so the previously unresolved operations can be scored on the correct base.

## verified operations

- `POST /batch/hierarchy/organizations` and `/batch/hierarchy/projects` resolve requested resources using shared organizations and the Compass tree.
- `GET` and `POST /hierarchy/organizations`, and `GET` and `POST /hierarchy/organizations/{rid}`, list, create, read and update organizations with PostgreSQL metadata.
- `GET /hierarchy/organizations/{rid}/project-rids`, `/hierarchy/organizations/{rid}/projects`, `/hierarchy/organizations/all-projects` and `/hierarchy/namespaces/{namespaceRid}/project-rids` derive organization and namespace memberships from the resource tree. Namespace listing supports pagination.
- `POST /hierarchy/projects` and `/hierarchy/service-projects` create resources and persist hierarchy metadata in the existing stores.
- `POST /convertExistingProjects` persists conversion flags, except with `isDryRun=true`.
- `GET /hierarchy/projects/{projectRid}/scope` derives namespace and organization scope.
- `POST` and `GET /hierarchy/projects/{projectRid}/imports` update and read the existing Compass import state. Writes wait for persistence before responding. Duplicate, missing, ancestor and already-contained resources are excluded by the shared import helper.
- `PUT` and `DELETE /contact-information/{projectRid}` write and delete project contacts in PostgreSQL.
- `POST /markings/{rid}` applies marking patches to the shared resource.
- `POST /roles/service-projects/{rid}` applies role-grant patches. `POST /roles/{rid}/remove-disable-inherited-permissions` persists cleared inheritance configuration.
- `POST /search/projects` filters projects by name and organization with pagination.
- `POST /ui/batch/resources/location` walks the shared parent tree and computes project membership and location paths.

`server/test/compass-organization-project.test.ts` dispatches all 23 operations through the router and checks meaningful readbacks, filtering and pagination. It also verifies persisted imports, organization metadata preservation, marking removal without losing unrelated markings, search page traversal, and cleared inheritance configuration. Contact replacement is read back through project hierarchy, and resource locations are checked before and after moving a folder into a project to prove the enclosing project and path are recomputed. Regression coverage checks that a project batch resolves descendants to their enclosing projects, unknown RIDs stay distinct from real matches across batch endpoints, and revoking a service-project grant leaves an equivalent grant on an ordinary project intact. Traced tests show PostgreSQL activity or shared Compass state for every operation. This note describes the local contract, not exact remote organization-policy semantics.

## shapes the client reads

- `POST /batch/hierarchy/projects` answers a map of `{organization, project}`. The client reads `organization.resource.rid` and `project.resource.rid`, and treats a missing project as an absent key, so unknown resources are left out instead of answered with null.
- `GET /hierarchy/organizations/all-projects` answers `{values: [{organization, projects}]}`. The project parent picker keeps entries whose `organization.resource.operations` contains `compass:create-project` and uses `organization.resource` as the namespace, so the resource is the namespace folder. There is one entry for each pair of organization and namespace.
- `GET /hierarchy/resources/{rid}/project` answers 204 when no project encloses the resource, because callers compare the result with null.
- `POST /search/projects` sorts by `sort.field` (`NAME`, `LAST_MODIFIED`, `RID`) and `sort.direction`, and filters by `organizations`, `tags` and `directRoleGrantPrincipalIds`. That last argument maps a principal id to role ids, and an empty role list matches any direct grant. The `roles` argument is not applied: every call site in the bundle sends an empty list.

Listings leave out trashed projects and projects the caller cannot see.
