# share link service

`server/services/share-link-service.ts`, prefix `/shares/api` (`shareLinkServiceApi` in `docs/reference/endpoints.json`) and app prefix `/shares` (`shareLinkServiceApp`). backs the "link" tab of the compass share dialog. links are persisted in PostgreSQL (`kv` namespace `share-link-service`, key `links`) and cached in a module-level `Map` keyed by `linkId`.

## where the client calls it

the client bridge is `CompassShareLinkService` (`bundles/frontend`, search `CompassShareLinkService`). the methods and paths are:

- `getOrCreateLink` `POST /shares/links/{resourceIdentifier}`, body is the link
- `updateLink` `PUT /shares/links/{linkId}`, body is the link
- `getExistingShareLink` `POST /shares/links/hasShareLink/{resourceIdentifier}`

the bundle wires these through `fetchClient(..., "compassApi")`, not `shareLinkServiceApi`. so the real screen sends requests to `/compass/api/shares/links/...`, which `server/services/compass.ts` delegates to this service. `server/test/compass-share-links-live.test.ts` exercises create, idempotence, update, existing lookup and missing lookup through that delegation and asserts postgres persistence. Tracer verification shows postgres for create/update and shared service memory for existing lookup.

the share link url the dialog builds is `shareLinkServiceApp` + `/links/{linkId}`, which is `/shares/links/{linkId}` in the browser. `shareLinkApp` serves `GET /shares/links/{linkId}` with a `302` redirect to `compassShareLink.forwardingPath` (or `/workspace/compass/view/{resource}` if empty) when enabled, `403 ShareLink:LinkDisabled` when disabled, and `404 ShareLink:LinkNotFound` when the link does not exist.

## endpoints

all paths are relative to `/shares/api`.

- `POST /shares/links/{resourceRid}` creates a link for a store resource. returns the existing link when one is already there (get-or-create). `404 Default:NotFound` when the rid is not in the store, `400 Default:InvalidArgument` when `forwardingPath` is missing.
- `POST /shares/links/hasShareLink/{resourceRid}` returns the link for that resource, or the json literal `null` when none exists. the client checks for `null`.
- `PUT /shares/links/{linkId}` replaces the link settings (`enabled`, `forwardingPath`, `grants`, `owner`). `404 ShareLink:LinkNotFound` for an unknown id.
- `GET /shares/links/{linkId}` resolves a link. returns the link with its `url` and `forwardingPath`. `404` for an unknown id, `403 ShareLink:LinkDisabled` when `enabled` is false.
- `GET /shares/links?resource={rid}` lists links, optionally filtered by resource. returns `{values, nextPageToken: null}`. this one is not in the client bundle; it exists for tooling.

errors use the conjure shape: `{errorCode, errorName, errorInstanceId, parameters}`.

## link shape

```json
{
  "linkId": "a3f53639-740d-4543-a4c8-ca3ec084aadd",
  "rid": "ri.shares.main.link.a3f53639-740d-4543-a4c8-ca3ec084aadd",
  "createdAt": "2026-11-12T21:23:48.408Z",
  "createdBy": "78cdaabc-5f0d-49d8-a4c1-5251f635f027",
  "compassShareLink": {
    "enabled": true,
    "forwardingPath": "/workspace/compass/ri.compass.main.folder.proj-demo",
    "grants": ["role-viewer"],
    "owner": "78cdaabc-5f0d-49d8-a4c1-5251f635f027",
    "resource": "ri.compass.main.folder.proj-demo"
  },
  "url": "http://localhost:5268/shares/links/a3f53639-740d-4543-a4c8-ca3ec084aadd"
}
```

the client reads `linkId` and `compassShareLink.{enabled, grants, forwardingPath}`. `url` is built from the request origin on each response, so it follows whatever host the page uses.

## inferred semantics

- `enabled` defaults to `true` when the body omits it.
- `owner` defaults to the current user when the body omits it or sends a non-string.
- `grants` keeps only string entries.
- `resource` in a body is ignored on update. the link keeps the resource it was created for.

## checked

`PORT=5268 bun run server/index.ts` logs `services: 42` with no `[router] skip` line for this file. curl covered create, idempotent create, hasShareLink with and without a link, unknown rid, missing `forwardingPath`, list with filter, resolve, update to disabled, resolve while disabled, and resolve of an unknown id. `biome lint` reports no findings.
