# publication

PublicationService shares `/compass/api` and is implemented in `compass-extras.ts`.

- `PUT /projects/{projectRid}/preview` stores preview fields separately from the project description in the existing Postgres kv store.
- `GET /projects/{projectRid}/preview` reads that record and decorates it with current project information.
- `PUT /projects/previews/batch-get/granted-roles` returns the stored project grant roles, omitting unknown resources.

The client bundle exposes these methods on PublicationService. The request accepts preview fields including `longDescription`; the response preserves the existing project preview shape. `server/test/compass-publication-operations.test.ts` writes and reads a preview and checks a role change. Traces show Postgres work for both preview operations and shared grant memory for the role lookup.
