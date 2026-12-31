# GraphService

The client resolves this service to `/monocle/api`. Existing handlers use the shared dataset lineage engine, including registered dependencies, pipeline transforms, code references and ontology backing datasets.

`POST /links/downstreamObjects`, `downstreamObjectsV2` and `downstreamObjectsV3` return reachable identifiers excluding the requested roots. `/links/graphV2` returns nodes with directional links; `/links/source` restricts these to incoming dataset links. `/links/hierarchy` and `hierarchyV2` return ancestor and descendant depth maps. `/links/intersection` and `intersectionV2` compute identifiers between roots, or the requested ancestor/descendant closure.

Requests use `resourceIdentifiers` and optional `type` or `excludeDownstream`. `server/test/monocle-graph.test.ts` dispatches all nine operations through `server/router.ts` against a registered three-node dependency chain and an unrelated resource. Branch-sensitive lineage remains a limitation of the shared engine. `POST /links` is also covered by the same test: changing the persisted dependency graph changes the directional links returned for a resource. The inventory previously listed the legacy variants as unresolved despite their existing handlers; the extracted client contract resolves them to `monocleApi`, and a direct router probe answers all nine plus `/links`.
