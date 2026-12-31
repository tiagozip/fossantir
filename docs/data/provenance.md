# provenance

`provenanceApi` uses `/provenance/api`. the extracted client uses `callEndpoint`, so the older `bridge.call` search does not find this contract.

bundle `88c51e3036da6a550bbdd8d8979b474f375bacc017f87297cc82ddee74bc7c3a.js` contains the endpoint table and the report picker call. the picker posts `{type:"downstreamRequest",downstreamRequest:{rootResources:[rid],depth:1}}` to `/provenance/resources/graph`, then reads `response.locators[id].containerRid`. there are no captured provenance responses.

## implemented endpoints

all paths below follow the base prefix.

- `POST /provenance/resources/graph` accepts upstream and downstream root resource requests. known roots return the locators of every resource reached within `depth` hops (all hops when omitted) and the edges between them as `{dependency, dependent}` pairs. `downstreamRequest` follows what is built from the roots, `upstreamRequest` what the roots are built from, and `bidirectionalRequest` both. edges come from `lineageEdges()` in `server/lib/dataset-lineage.ts`: eddie pipeline targets, `@transform` Input/Output pairs in code repositories and registered dependencies. ontology edges are left out. unknown roots return HTTP 404 with `Provenance:ResourceNotFound`.
- `GET /provenance/resources/{resourceId}` returns a registered locator or a locator derived from the shared resource store.
- `POST /provenance/batch/resources` accepts an array of resource identifiers and returns a map of known locators.
- `POST /provenance/resources/register` accepts one locator. `POST /provenance/batch/resources/register` accepts an array of locators. both store entries in memory and return HTTP 204.
- `POST /provenance/resources/{resourceId}/metadata` stores the supplied JSON metadata.
- `POST /provenance/resources/{resourceId}/container` accepts a container rid string and requires that resource to exist in the shared store.
- `POST /provenance/dependencies/register` and `POST /provenance/batch/dependencies/register` accept local dependency lists and keep them in memory.
- `GET /provenance/dependencies/{resourceId}` and `POST /provenance/batch/dependencies` return those stored dependency lists, or empty lists for resources with no registered edges.
- `POST /provenance/containers/resources` and `POST /provenance/batch/containers/resources` return empty resource lists because the seed data has no container membership edges.

## inferred behavior and limits

only the graph request and its `locators` map are confirmed by a calling screen. locator registration bodies, batch response maps, metadata storage, the `{dependency, dependent}` edge shape, and write responses are local compatibility assumptions. locators use `resourceId`, optional `containerRid`, and optional `metadata`. shared store resources use their own rid as their container rid; folder ancestry is not a provenance dependency.

dependency edges are inferred from pipelines and transform code, plus whatever is registered through the API. registration does not infer dependencies from Compass folders or ontology links. `foundry-dependency-service` `get-dependencies` and the dependents queries also report the pipeline and code edges between datasets. writes survive only within the current server process. malformed supported requests return HTTP 400 with `Provenance:InvalidRequest`.

HTTP validation on port 5418 passed graph reads, malformed and unknown-root errors, registration, batch lookup, metadata updates, and container updates. the router loaded the module without skip messages. biome passed. browser rendering was not tested.

when supplied, graph depth must be a nonnegative safe integer. invalid depth returns HTTP 400.
