# GraphServiceV2

The operations live under `/opus-server/api/graph/v2` in `server/services/vertex.ts`. The bundle confirms the path parameters, methods, request bodies and optional `useLayersV2` query on version reads. No graph response captures exist locally.

- `GET graph/{graphRid}/{versionNumber}` and `GET graph/{graphRid}/{versionNumber}/autosave/{autosaveIndex}` read immutable saved graph snapshots.
- Both version and autosave `PUT .../revert` restore the snapshot and record a new manual version, without overwriting history.
- `POST graph/{graphRid}/enableVersioning` snapshots the initial graph; `PUT graph/{graphRid}/autosaveConfig` persists retention settings. Autosaves honor `maximumCount` without removing manual versions.
- `POST graph/published/{graphRid}` changes a published graph, visible through its pointer. `GET legacy-graph/{graphRid}` reads the current definition.
- `POST template`, `GET/PUT template/{graphTemplateRid}`, `POST template/{graphTemplateRid}/duplicate`, `GET template/metadata/{graphTemplateRid}` and `POST templates` persist, read, update, independently copy, derive object types and batch-select template definitions.

Version histories and templates use Postgres KV; graphs and pointers reuse the existing Vertex SQLite store. `server/test/graph-v2.test.ts` dispatches all fourteen assigned operations through `server/router.ts`, including independent copies, published edits, immutable history, both revert forms and bounded autosave retention. Successful r14 traces show Postgres, SQLite or shared Vertex state. The unresolved operation inventory is stale; no new backend implementation was needed for these paths.

Reads that carry a version or an autosave also return `versionHistory`, `autosaveHistory` and `autosaveConfig`, because the client offers a revert only when they are present. Publishing over a newer published version answers `mergeRequired` with the conflicting subgraphs, and a second call with `subGraphMerges` keeps the published or the updated side of each one. `POST graph/{rid}/duplicate` accepts a graph or a graph pointer and needs read access on the source and write access on the destination folder. A missing pointer, template or template metadata reads as `null`.
