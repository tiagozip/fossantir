# magritte-coordinator

prefix `/magritte-coordinator/api`, service key `magritteCoordinatorApi`, file `server/services/magritte-coordinator.ts`.

## what the corpus contains

the extracted bundles do not include the full Data Connection app (`data-ingestion-app`). the only complete caller previously traced in the corpus was automation through `NamedCredentialService`, so that part is implemented against the real contract.

there is now one browser-proved app surface: a 2026-11-24 Playwright check on `/workspace/data-ingestion-app/splash` successfully rendered the Data Connection splash chrome and observed three real preload calls from the shipped shell:

- `GET /magritte-coordinator/api/extract-store/extracts/source`
- `GET /magritte-coordinator/api/source-store/sources/types`
- `GET /magritte-coordinator/api/external-stack/front-end-preload-info`

those three routes now answer healthy empty payloads and let the splash render with counts at zero.

that same check proved the actual Sources, Syncs, Agents and Listeners flows remain blocked on missing client chunks. the page requested lazy chunks `25e8ad77...`, `132648cb...`, `6430fa92...`, `62f29dec...`, `a6cd5592...`, `4e9d0307...` and `b6d91fab...`, all missing from the corpus; the local server aborted those loads, so no deeper client request contract can be observed. an earlier attempt with on-demand chunk fetching enabled also failed because the real host returned `503 URX` for the same missing data-connection chunks.

## named credentials (contract from the bundles)

| method | path | response |
| --- | --- | --- |
| POST | `/named-credentials/temporary` | json string, the new credential id. body `{ name, description, credential: { secrets } }` |
| POST | `/named-credentials/temporary/{id}/make-permanent` | credential info |
| POST | `/named-credentials` | credential info |
| PUT | `/named-credentials/batch` | map of id to credential info |
| GET | `/named-credentials/{parentRid}/list` | list of credential info |
| GET | `/named-credentials/{id}/info` | credential info, 404 if unknown |
| DELETE | `/named-credentials/{id}` | `{}` |

automation passes the returned id to `OnBehalfOf.credentialId(id)`. secrets are kept in memory and never returned, only their names.

## inferred, empty-but-healthy

- `GET /sources`, `/sources/search`, `/sources/stale-sources`, `/sources/{rid}/syncs`, `/sources/{rid}/agents`, `/syncs`, `/agents`: `{ values: [], data: [], nextPageToken: null }`
- `GET /sources/{rid}/status`: `{ sourceRid, status: "HEALTHY", state: "HEALTHY", healthy: true, lastCheckedAt, errors: [], warnings: [] }`
- `GET /sources/{rid}` and `GET /agents/{rid}`: 404 with a conjure style error body, since no sources or agents exist yet
- `GET /status`, `/health`, `/ping`: `{ status: "HEALTHY", checkedAt }`

paths other than these return undefined and fall through to the `{}` stub. when a real data connection screen shows up, the paths and page shape here are the first thing to check against it.

named credentials are saved to the postgres kv table under magritte-coordinator/credentials and survive restart. the data connection screens could not be driven in a browser because the app lazy chunks are missing from the corpus, and even when on-demand chunk fetch is turned on, the real host returns 503 for them. the source, sync and agent shapes above remain unverified against the client.

## source registry

sources and agents are stored in the kv table under `magritte-coordinator/sources` and `magritte-coordinator/agents`. a source is created by `POST /source-store/source/v2` or `/source-store/source/v3`, which the SourceStore client calls `addSourceV2` and `addSourceV3`. both return the new source rid as a JSON string. `POST /sources` also creates one and returns the full view. the source type comes from `source.type` in the request body and defaults to `directory`.

`GET /source-store/sources/rids` and `/source-store/sources/descriptions` now read the registry.

the flat routes below have no client contract in the bundle corpus, because the `data-ingestion-app` chunks that would call them are missing. the shapes are our own choice. every list answers `{ values, data, nextPageToken, totalCount }`, paged by `pageSize` (default 100, max 500) and a numeric `pageToken` offset.

- `GET /sources` lists all sources.
- `GET|POST /sources/search` filters by `query` (name or rid substring) and `sourceType`.
- `GET /sources/stale-sources` lists sources with no successful extract run in the last 7 days. `staleAfterMs` overrides the window.
- `GET /sources/{rid}` answers the source view, `PUT` or `PATCH` renames it, `DELETE` removes it. an unknown rid answers 404 `Magritte:SourceNotFound`.
- `GET /sources/{rid}/status` derives health from the extracts of that source: `UNHEALTHY` when a CData source lacks OAuth, `DEGRADED` when any extract's last run failed, otherwise `HEALTHY`. CData rids that were never registered keep answering, so the oauth flow still works.
- `GET /sources/{rid}/syncs` lists the extracts registered against the source, each with its last run and status.
- `GET /sources/{rid}/agents` lists attached agents, and `PUT` with an array of agent rids sets them.
- `GET /syncs` lists every extract, optionally filtered by `sourceRid`. `GET /syncs/{rid}` and `/syncs/{rid}/runs` answer one sync and its run history.
- `POST /agents` registers an agent, `GET /agents` lists them, `GET|DELETE /agents/{rid}` reads or removes one, `POST /agents/{rid}/heartbeat` marks it healthy and `GET /agents/{rid}/sources` lists the sources it serves.

`server/test/magritte-sources.test.ts` covers the whole cycle.

The output metadata API under `/magritte-coordinator/api/output-metadata` stores resource metadata by source and key. PUT replaces, POST to a source merges fields, and single/bulk reads resolve the latest source for each resource. DELETE removes all sources for the requested resource and key.
