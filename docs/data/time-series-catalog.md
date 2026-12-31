# time series catalog

File: `server/services/time-series-catalog.ts`. Tests: `server/test/time-series-catalog.test.ts`.

## where the client calls it

The `/series/v1` client (one class, five endpoints) is built with `fetchClient(..., "quiverApi")` inside `@foundry/quiver//QuiverSeriesService`. The base is therefore `quiverApi` (`/quiver/api`), not `timeSeriesCatalogApi`. The service exports two mounts over the same handlers:

- `quiverSeries`, prefix `/quiver/api/series/v1`: what the client actually calls.
- default export, prefix `/time-series-catalog/api`, `/series/v1/*` only: kept for backwards compatibility with the earlier guess.

## endpoints

| method | path | request | response |
| --- | --- | --- | --- |
| POST | `/series/v1/search` | `{ searchText?, pageSize?, pageToken? }` | `{ results: Series[], nextPageToken: string \| null }` |
| GET | `/series/v1/{seriesId}` | | `Series`, or 404 `Default:NotFound` |
| POST | `/series/v1/batch-find` | `{ seriesIds: string[] }` | `{ results: { [seriesId]: { result: Series } } }`, unknown ids are omitted |
| POST | `/series/v1/derived` | `{ node, name, units: string[], customProperties: {}, seriesIdentifier? }` | the stored `Series` |
| POST | `/series/v1/searchFieldOptions` | unknown | `{}` (inferred) |

`find`, `batch-find`, `derived` and `search` accept the `analysis` query parameter. On `derived` it records the owning analysis rid. On the others it scopes the lookup to series published from that analysis, and a mismatch is a 404 on find.

`searchFieldOptions` is handled with `{}` because its exact signature is unknown but the client accepts this.

## storage

Series live in postgres `kv` under namespace `time-series-catalog`, key `series`, as one object keyed by `seriesIdentifier`. There are two writers. `POST /time-series-catalog/api/points/v1/put/{seriesId}` registers a raw series the first time it writes points to a series id that has no catalog row, with `name` set to the series id, empty `units` and `customProperties`, `analysisRid: null` and `node: { type: "raw", raw: { seriesId } }`. An existing row, raw or derived, is never overwritten by a point write. The `raw` node type is our own choice because no bundle shows the node union. The other writer is `derived`: it is what Quiver's "publish series" calls (`upsertDerivedSeries(request, analysisRid)`, response read as `seriesIdentifier`). With no `seriesIdentifier` in the request a uuid is minted. With an existing identifier the row is updated in place and `createdAt`/`createdBy` are kept. Writes are serialised in-process.

## Series shape

Confirmed by the bundle: `seriesIdentifier`, `customProperties` (string map, read as `result.customProperties["digital-set"]`, a JSON string `{ value: [{ value, name }] }`), and the `name`, `units`, `node`, `customProperties`, `seriesIdentifier` fields the client sends on upsert. Added by the server: `description?`, `analysisRid`, `createdBy`, `createdAt`, `updatedAt`.

## search semantics

`searchText` (also accepted as `text` or `query`, string or `{ text }`) is split on whitespace and every term must appear case-insensitively in the identifier, name or description. Results sort by name then identifier. `pageSize` defaults to 100 and is capped at 1000. `pageToken` is an offset. A malformed token is a 400.

## inferred or unknown

- The body of `search` is not visible at any call site in the bundles, so the request keys above are the ones we accept, not a confirmed contract. The `{ results, nextPageToken }` response is likewise inferred.
`- The searchFieldOptions request is unknown, but we respond with {}.`
- The old `GET /series/v1/{seriesId}/points` route was removed. No `/points` literal exists in the bundles and the client reads series data through `QuiverDataService` (`/chart/...`) and the compute path, not the catalog. The module-level `points` array went with it.
- The 404 body follows the conjure error envelope (`errorCode`, `errorName`, `errorInstanceId`, `parameters`).
- `TimeSeriesSyncServiceV3` (`/time-series-catalog/api/v3/syncs/...`) is deliberately not mounted. Its only bundle consumer is the ai-fde dataset-import flow in `c3a03945...`, and that flow still cannot mount because its lazy UI chunks (`680dd7fc...`, `3f763d1d...`) are missing from the corpus and 404 locally. A 2026-11-24 headless Playwright run on `/workspace/time-series-catalog-app` also showed the page renders its shell without hitting any sync route at all; it then aborts more missing chunks (`45e2bec1...`, `d9a4cf23...`, `9e450675...`, `7dbd67e5...`) before any sync create or details screen can load. Of the sync methods, only `getSyncRun`/`getLatestCompletedSyncRun` have a readable consumer (returns `{run: null}` on a null body, so `null` would be safe); `getSyncInfo` dereferences `.sync.configuration` without a null guard (a Conjure 404 is safer than `{}`); and `getSyncCreationInfo`, `getLatestSync`, `batchGetLatestSyncs`, `preallocateSyncRid` and the rest have no in-bundle reader, so their response field names are undiscoverable. Mounting invented handlers would be unproven guesswork, so the catalog ships the implemented `derived`/`upsert` writer and `search`/`searchFieldOptions` query only.

## SeriesCatalogService

`server/services/series-catalog.ts` mounts `SeriesCatalogService` under `/time-series-catalog/api/catalog/series`, all 21 operations the bundles name. The client class is built with `fetchClient(..., "timeSeriesCatalogApi")` in 53 bundles, but no call site in the corpus passes a visible request body or reads a response field, so every shape below is our own choice and the tests in `server/test/series-catalog.test.ts` pin it.

- `PUT /{seriesIdentifier}` stores the body as the series and adds `seriesIdentifier`, `createdBy`, `createdAt` and `updatedAt`. `GET /{seriesIdentifier}` returns it or a `Default:NotFound` 404.
- `batch-get`, `batch-delete` and `read-series-permission` take a list of identifiers, either a bare array or `{ seriesIdentifiers }`. `batch-get` returns a map keyed by identifier with missing ones left out, and `read-series-permission` returns `true` for series that exist.
- `batch-create-if-not-exists` and `batch-upsert` take a map from identifier to series, or an array of series that carry `seriesIdentifier`. The first keeps existing rows unchanged, the second overwrites them. Both return the resulting map.
- data locators are free-form objects stored per series, each given a `locatorId`. `PUT /{id}/data-locators` appends and returns the series' list, `data-locators/batch-put` appends from a map, `/{id}/data-locators-filtered` and `data-locators-filtered` return locators whose scalar fields equal every scalar field of `filter`, and `batch-delete` or `batch-delete-filtered` remove all or the matching ones.
- derived series get a `derivedSeriesId` (`ri.time-series-catalog.main.derived-series.<uuid>`) and a `derivedSeriesUuid`. `derived` and `qualified-derived` create one, `derived/batch` creates several, `derived/{id}`, `derived/batch-get` and `derived-series-id-from-uuid/{uuid}` read them, and the two `batch-delete` routes only remove derived series of their own kind.

The catalog lives in the same `kv` namespace under the key `catalog`, separate from the Quiver `series` key above.
