# Compass data catalog

`/workspace/compass/data-catalog` is the Compass Data Catalog tab. it renders with the unmodified client against live Compass handlers.

## endpoints

The landing page calls:

- `GET /compass/api/collections` -> `{ values, nextPageToken }`, where each value is a collection record with `securedProperties` for short and long descriptions, required categories, default grouping category, organization markings and ordering.
- `GET /compass/api/collections/children` -> `{ values, nextPageToken }`, listing resources that are promoted or belong to at least one collection. collection membership is exposed as a `collections` index map on each decorated resource.
- `GET /compass/api/categories` -> `{ values, nextPageToken }`, where each value wraps a tag category and its tags.
- collection details use `POST /compass/api/batch/collections` for the header and `GET /compass/api/collections/{rid}/children` for the file list.

Collection create, edit, delete, ordering and add/remove-resource writes are in `server/services/compass-extras.ts` and persist in the Compass kv state. collection detail pages render for locally created collections.

## permissions

The create controls check `POST /multipass/api/authz/batch/operations` on `ri.compass.main.collection-root.0` with `compass:collections:create-collection` and the `compass:tags:*` operations. Gatekeeper treats this synthetic collection root as an admin-only Compass manage resource, so admins receive those operations and ordinary users do not inherit collection-root management only because the rid is unknown.

## promoted files

The Files tab is backed by the same `collections/children` response. GraphQL `FolderViewUpdateResourceStatusesMutation` resolves to `updateResourceStatuses`; setting `status: "PROMOTED"` stores `compassState.statuses[rid] = "PROMOTED"`, returns resource metadata with `PromotedResourceStatus`, and makes the resource appear in `GET /compass/api/collections/children` even without a collection.

## verification

On port 6341 with an isolated postgres database and headless Playwright `chromium.launch()`:

- `/workspace/compass/data-catalog` rendered the Collections and Files tabs, loaded `collections`, `collections/children`, `categories` and the collection-root authz checks, and produced no console or page errors.
- a locally created collection opened at `/workspace/compass/data-catalog/collections/{rid}`, showing its title, description, settings and empty file list with no console or page errors.
- posting `FolderViewUpdateResourceStatusesMutation` for `ri.compass.main.folder.datasets` returned `PromotedResourceStatus`; a subsequent `GET /compass/api/collections/children` included that rid.

The two failed Playwright resource entries in those checks were aborted GraphQL bulk requests during navigation teardown, not handler failures, and the server logged no `[stub]` lines for the exercised Data Catalog paths.
