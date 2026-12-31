# media-sets and blobster

files: `server/services/mio.ts` (prefix `/mio/api`) and `server/services/blobster.ts` (prefix `/blobster/api`). both keep state in memory.

## mio (MediaSetService, paths under `/mio/api/media-set`)
- `POST /media-set` creates a media set and returns `{rid, mediaSetRid, name, ...}`.
- `GET /{rid}`, `/metadata`, `/view-metadata`, `/schema` return the set, or a conjure 404 (`MediaSet:MediaSetNotFound`) for an unknown rid.
- `GET /{rid}/list-items/{bucket}`, `list-items-within-path-descending`, `listing-snapshot`, and `POST /paging`, `/pagingWithPartialPathQuery` return `{values, nextPageToken: null}`. empty for unknown sets.
- `PUT /{rid}/items?mediaItemPath=` stores the request body as an item.
- `GET /{rid}/items/{itemRid}` returns item info or a conjure 404 (`MediaSet:MediaItemNotFound`). `/signed-url`, `/original-file` (raw bytes with the stored content-type) and `/write-access` work for stored items.
- `GET /{rid}/items-by-path/{path}` and `/rid` look an item up by path.
- fixed answers (mio.ts answers `POST /read-tokens` first, see `docs/services/mio.md`): `is-staging` false, `views` and `reverse-branch-history` `[]`, `branches` and `resolve-branches` `{}`, `transactions/active` null, `filter-to-attachable-media-references` `{mediaReferences: []}`. `get-paths` returns requested mapped paths.

item and set shapes are inferred, since no capture exists. the client reads the fields above and nothing else was verified against a rendering screen.

## blobster
- `POST /blobster/api/foundry?filename=&parent=&marking=` is the upload the compass "upload file" flow calls (XHR, raw body). it returns `{rid, name}` with rid `ri.blobster.main.blob.<uuid>`. it does not create a compass resource.
- `GET /blobster/api/salt/{rid}` and `/blobster/api/foundry/{rid}` return the stored bytes with the upload content-type, or an empty 404 for an unknown rid.
