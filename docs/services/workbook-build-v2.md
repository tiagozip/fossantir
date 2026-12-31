# WorkbookBuildV2Service

`WorkbookBuildV2Service` handles `POST /workbooks/{workbookRid}/branches/{branch}/run-build`, `POST /workbooks/{workbookRid}/branches/{branch}/cancel-build` and `POST /workbooks/{workbookRid}/branches/{branch}/get-running` under both `/vector/api` and the `/ai-fde/api` workbook bridge.

`runBuild` reads `nodeIdsFilter`, `shouldBuildDescendants` and `shouldBuildEphemeralDescendants`, walks the branch logic-node dependency graph, includes persisted or ephemeral descendants as requested, records unscheduled downstream nodes in `staleNodes`, stores per-node `{type: "vector", vector: {buildRid}}` build descriptors in the branch state persisted to PostgreSQL, and returns `{nodeBuilds, staleNodes}`. `getLatestBuildInfos` reads the active `nodeBuilds` map. `cancelBuilds` removes matching running nodes by `nodeIdsFilter`, `logicNodeIds` or `buildRids` and returns the remaining `nodeBuilds` and `canceledNodeIds`.

`server/test/workbook-build-v2.test.ts` covers descendant selection, stale ephemeral downstream detection, `get-running` readback, partial cancellation by node id and cancellation by build rid.
