# objects data funnel

`objectsDataFunnelApi` uses `/objects-data-funnel/api`. the extracted `ViewService` contract has four endpoints.

| method | path | local response |
| --- | --- | --- |
| PUT | `/view/snapshot` | `{snapshotId}` with an in-memory snapshot |
| POST | `/view/currentV4` | `{views: [{locator, resolved: {ref, views: []}}]}` |
| POST | `/view/currentStreamV3` | per locator, the active stream view from `server/lib/streams.ts` for the object type's backing dataset on the `ref.branch` branch (default master): `resolved.views:[{viewRid,datasetRid,branch}]`, empty when no active stream exists. tested in `server/test/objects-data-funnel-stream-view.test.ts` |
| POST | `/view/policiesV3` | `{policies: []}` |

the contract appears in bundle `fdad6ed22f9421020af06aab66084cb4d0a810870223dad3a39fd875216977d5.js` and other application bundles. the current-view callers iterate `response.views`, match `locator.rid`, and inspect `resolved.views` for database types such as `highbury` and `oql`. the local service returns no database views because it does not run either indexer. object-type rids follow the existing ontology service's dataset-name mapping and read the shared store.

unknown object-type rids and snapshot identifiers return a Conjure-style 404. malformed locator arrays return 400. snapshots retain requested object types until the process exits. a current-view request can reuse `snapshotId` and omit `objectTypes` to read the saved selection.

there are no captured funnel responses. the snapshot response, policies response, and stream-view response are local inferred shapes; the bundle exposes their routes but no consuming code that establishes those response fields. this port does not run ingestion, materialize snapshots of object data, or evaluate policies. unrelated paths and methods fall through to the router.
