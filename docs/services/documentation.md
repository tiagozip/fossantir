# documentation service

file: `server/services/documentation.ts`, prefix `/documentation/api`.

the client calls this service through the `rosetta` and `rosettaApi` base urls in `docs/reference/endpoints.json`, both of which point at `/documentation/api`.

## covered endpoints

| method | path | response |
| --- | --- | --- |
| POST | `/documentation/api/v2/release-notes/pagination` | `{"releaseNotes": [...], "nextOffset": null}` (real seed on page 1) |
| POST | `/documentation/api/v2/release-notes/paginationV2` | `{"releaseNotes": [...], "nextOffset": null}` (real seed on page 1) |
| GET or POST | `/documentation/api/v2/release-notes/date` | `{"releaseNotes": [], "nextOffset": null}` |
| GET or POST | `/documentation/api/v2/release-notes/media` and `/media/v2?mediaFilename=` | 404 conjure error, `Documentation:ReleaseNoteMediaNotFound` |
| various | `/documentation/api/documentation/...` | shared custom documentation store, also available under `/aip-assist/api` |
| GET | `/documentation/api/fossantir/docs` | `[{path, title, section}]` for every markdown file under `docs/`, sorted by folder then path |
| GET | `/documentation/api/fossantir/docs/page?path=` | `{path, title, html}`, the file rendered with `Bun.markdown.html`. an empty path means `README.md`. a path outside `docs/` or not ending in `.md` gets a 404 conjure error, `Documentation:PageNotFound` |

the two `fossantir/docs` routes are not part of the client contract. they back the local documentation app described in [documentation.md](../apps/documentation.md).

## shapes

the request body for the pagination calls carries `productId`, `applicationIds`, `pageSize`, `offset`, and for `paginationV2` also `supportedApplicationIds`. the handler only reads `offset`.

the response shape comes from the client, not from a guess. `releaseNotes` is read as an array and `nextOffset` gates the next page with `nextOffset > 0`, so `null` ends pagination on the first request. the captured body in `server/captured/documentation/api/v2/release-notes/pagination.body` has the same two top-level keys and carries real release notes from Foundry. the handler serves it for the first page (`offset` 0 or undefined) to seed the UI, and returns an empty page for subsequent offsets.

each release note row has the fields `id`, `type`, `description`, `categoryTitle`, `categoryId`, `applicationTitle`, `applicationId`, `date`, `title`, `prominence`, `releaseVersion`, `productId`, `frontendApplicationId`, `mediaFilenames`, `longDescription`, and `applications`. the empty page never produces a row, so none of these are emitted yet.

## handled stubs

The custom documentation routes share `server/lib/aip-assist-documentation.ts` and PostgreSQL tables for documentation metadata and named documents. Create, update, delete, list, source lookup, document upsert/delete/fetch, simple substring search, availability, notepad association and sync status are implemented. `documentNames`, `documentationRids`, `query` and `resultCountLimit` are honored. Document deletion cascades with its documentation. The client uses the `/aip-assist/api` base for these routes; `/documentation/api` is also supported. The exact search result and sync-status shapes remain inferred, and search does not do semantic indexing. `server/test/aip-documentation-live.test.ts` and `server/test/documentation-service.test.ts` verify the lifecycle, with traced PostgreSQL work for all operations. The latter explicitly exercises all twelve DocumentationService paths through both the shared AIP Assist base and the documentation base, including removal from source lookup, listing and search after deletion. The r15 verification also asserts document replacement, case-insensitive search, documentation filters, result limits and sync-status filters. Every assigned operation succeeded with PostgreSQL work in the trace; the unresolved inventory entries are stale for these routes.

`ReleaseNotesService.getReleaseNotesByDate` (`/v2/release-notes/date`) returns an empty page (`{"releaseNotes": [], "nextOffset": null}`).

## workspace route status

`/workspace/documentation` has no dedicated shell in `server/shells/`. `server/index.ts` therefore falls back to `compass.html`, which loads the workspace chrome and then shows the Compass 404 in the main area. a headless Playwright sweep against port 6298 confirmed that the route triggers two successful `POST /documentation/api/v2/release-notes/pagination` requests with no `[stub]` lines, but the visible page body is still the Compass 404. this gap is routing and shell coverage, not a missing `DocumentationService` handler.

The r16 regression adds a second documentation record to the lifecycle test. It checks that same-named documents stay isolated per documentation rid, that sync-status filters by several rids, and that deleting one documentation removes its documents from search while the sibling's documents remain.

The r17 lifecycle test uses router dispatch with serialized JSON requests on both API bases. All twelve assigned operations succeed with PostgreSQL work, and cross-base reads, document isolation, filtering and cascading deletion remain verified after the router's access checks and response filtering.
