# endpoint tests

Contract test coverage per backend endpoint and per Conjure operation. The operation list lives in [operations.json](operations.json).

Regenerate both with the scripts in [scripts/operations](../../scripts/operations):

```sh
FOSSANTIR_OP_TRACE=$PWD/.local/optrace TEST_JUNIT_DIR=$PWD/.local/junit bun run test
bun scripts/operations/extract.ts
FOSSANTIR_PG=postgres://fossantir:fossantir@127.0.0.1:5433/<your-db> FOSSANTIR_OP_TRACE=$PWD/.local/optrace FOSSANTIR_OP_TRACE_SOURCE=probe bun scripts/operations/probe.ts
FOSSANTIR_OP_TRACE=$PWD/.local/optrace bun scripts/operations/build.ts
bun scripts/operations/capabilities.ts
```

The probe boots the router in process, so give it a scratch database (see the self-hosting notes). The file `dist/operations/` holds the intermediate output and is gitignored.

## how the numbers are made

The client calls each backend through `bridge.call(service, operation, method, path)` literals in `bundles/frontend`. `extract.ts` ties each operation to an endpoint key through the `fetchClient(Class, key)` call that builds its client, following module imports, constant keys and local classes. Some operations keep more than one candidate key, and some stay unresolved.

- resolved: the operation has at least one endpoint key.
- handled: the router sends the sample path to a service and a service answers with something other than a catch-all. a response with the same status and body as a nonsense sibling path under the same first segment is a catch-all, unless it is a 404 carrying a specific errorName or a 404 on an operation that a test saw succeed with real work. a 426 or the s3 proxy 403 never counts. operations without an endpoint key are probed against every base, and their handled endpoint is the one a test exercised, or else the first that answered. for these a specific errorName is not enough, because some services send one for any path.
- tested: a file in `server/test` or `server/services/*.test.ts` contains the operation's path, either with the endpoint base or as a quoted path. paths with a single segment only match with their base.
- live: a traced call to the operation succeeded and did real work. it read or wrote postgres or sqlite, started a subprocess or worker, made an outbound request, read or changed in-process memory that other calls also change, or returned output that changed with its input beyond echoing it. memory owned by infrastructure modules such as rate limits, sessions, authz and audit does not count. traces come from `scripts/operations/trace-preload.ts`, loaded into the test suite and the probe through `FOSSANTIR_OP_TRACE`.
- verified: live, and a call from the test suite returned a 2xx.
- canned: handled but never seen doing real work. a handler that answers with the same body whatever it is sent counts as canned, and canned operations score zero.
- status per endpoint: stub when no operation is handled, untested when a handled operation has no test path, tested when every handled operation has one.

## totals

- operations: 7232 unique (service, method, path) rows
- resolved to an endpoint key: 6598
- handled: 7170
- handled and tested: 6867
- live: 6442
- verified: 6286
- canned: 728
- endpoints: 194, of which tested 101, untested 29, stub 64

A tested row means a test mentions the path. It does not check that the test asserts the response shape.

## contract test files

- [compass.contract.test.ts](../../server/test/compass.contract.test.ts)
- [control-panel.contract.test.ts](../../server/test/control-panel.contract.test.ts)
- [eddie.contract.test.ts](../../server/test/eddie.contract.test.ts)
- [hubble.contract.test.ts](../../server/test/hubble.contract.test.ts)
- [magritte-coordinator.contract.test.ts](../../server/test/magritte-coordinator.contract.test.ts)
- [ontology-metadata.contract.test.ts](../../server/test/ontology-metadata.contract.test.ts)
- [phonograph2.contract.test.ts](../../server/test/phonograph2.contract.test.ts)

## per endpoint

| endpoint | base | operations | handled | tested | status |
| --- | --- | ---: | ---: | ---: | --- |
| `aiFdeApi` | `/ai-fde/api` | 621 | 621 | 621 | tested |
| `marketplaceApi` | `/marketplace/api` | 201 | 201 | 201 | tested |
| `foundryml` | `/foundry-ml/api` | 198 | 198 | 198 | tested |
| `contour` | `/contour/api` | 137 | 137 | 137 | tested |
| `dataHealthApi` | `/data-health/api` | 135 | 135 | 135 | tested |
| `hubbleApi` | `/hubble-server/api` | 113 | 113 | 113 | tested |
| `models` | `/models/api` | 106 | 106 | 106 | tested |
| `mioApi` | `/mio/api` | 105 | 105 | 105 | tested |
| `aipAgentsApi` | `/aip-agents/api` | 77 | 77 | 77 | tested |
| `foundryContainerServiceApi` | `/foundry-container-service/api` | 77 | 77 | 77 | tested |
| `languageModelServiceApi` | `/language-model-service/api` | 77 | 77 | 77 | tested |
| `build2Api` | `/build2/api` | 75 | 75 | 75 | tested |
| `foundryTelemetryServiceApi` | `/foundry-telemetry-service/api` | 74 | 74 | 74 | tested |
| `foundryTemplatesApi` | `/foundry-templates/api` | 68 | 68 | 68 | tested |
| `notepadApi` | `/notepad/api` | 68 | 68 | 68 | tested |
| `rowLevelPolicyServiceApi` | `/row-level-policy-service/api` | 63 | 63 | 63 | tested |
| `usageAggregatorApi` | `/usage-aggregator/api` | 61 | 61 | 61 | tested |
| `interventionsApi` | `/interventions/api` | 60 | 60 | 60 | tested |
| `branchApi` | `/branch-service/api` | 57 | 57 | 57 | tested |
| `foundryCatalogApi` | `/foundry-catalog/api` | 56 | 56 | 56 | tested |
| `foundryMlLiveApi` | `/foundry-ml-live/api` | 56 | 56 | 56 | tested |
| `monocleApi` | `/monocle/api` | 56 | 56 | 56 | tested |
| `schedulerApi` | `/scheduler/api` | 56 | 56 | 56 | tested |
| `chat` | `/chat/api` | 51 | 51 | 51 | tested |
| `issuesApi` | `/issues/api` | 51 | 51 | 51 | tested |
| `stemmaPullRequestApi` | `/stemma-pull-request/api` | 51 | 51 | 51 | tested |
| `codexHubApi` | `/codex-hub/api` | 46 | 46 | 46 | tested |
| `sohoServiceApi` | `/soho-service/api` | 45 | 45 | 45 | tested |
| `workspaceApi` | `/workspace/api` | 44 | 44 | 44 | tested |
| `actionsApi` | `/actions/api` | 43 | 43 | 43 | tested |
| `stemmaApi` | `/stemma/api` | 43 | 43 | 43 | tested |
| `aipAssistApi` | `/aip-assist/api` | 42 | 42 | 42 | tested |
| `timeSeriesCatalogApi` | `/time-series-catalog/api` | 41 | 41 | 41 | tested |
| `deployedAppsApi` | `/contour-backend-multiplexer/api` | 40 | 40 | 40 | tested |
| `inferenceApi` | `/foundry-inference/api` | 38 | 38 | 38 | tested |
| `agentEngineApi` | `/agent-engine/api` | 34 | 34 | 34 | tested |
| `checkpointsApi` | `/checkpoints/api` | 33 | 33 | 33 | tested |
| `approvalsApi` | `/approvals/api` | 32 | 32 | 32 | tested |
| `fusionApi` | `/fusion/api` | 31 | 31 | 31 | tested |
| `workflowBuilderApi` | `/workflow-builder/api` | 31 | 31 | 31 | tested |
| `foundryEvalsApi` | `/foundry-evals/api` | 30 | 30 | 30 | tested |
| `foundryStreamCatalogApi` | `/stream-catalog/api` | 30 | 30 | 30 | tested |
| `codeAssistProxyApi` | `/code-assist-proxy/api` | 29 | 29 | 29 | tested |
| `map-rendering-service` | `/map-rendering-service/api` | 29 | 29 | 29 | tested |
| `widgetRegistryApi` | `/widget-registry/api` | 29 | 29 | 29 | tested |
| `foundryMetadataApi` | `/foundry-metadata/api` | 28 | 28 | 28 | tested |
| `tablesApi` | `/tables/api` | 28 | 28 | 28 | tested |
| `webhooksApi` | `/webhooks/api` | 28 | 28 | 28 | tested |
| `flowApi` | `/flow/api` | 27 | 27 | 27 | tested |
| `peopleApi` | `/people/api` | 27 | 27 | 27 | tested |
| `jemmaApi` | `/jemma/api` | 26 | 26 | 26 | tested |
| `bellasoApi` | `/bellaso/api` | 25 | 25 | 25 | tested |
| `chat-bridge` | `/chat-bridge/api` | 24 | 24 | 24 | tested |
| `clips2ServiceApi` | `/api` | 24 | 24 | 24 | tested |
| `recipesApi` | `/recipes/api` | 24 | 24 | 24 | tested |
| `repositoryBootstrapperApi` | `/repository-bootstrapper/api` | 24 | 24 | 24 | tested |
| `rosettaApi` | `/documentation/api` | 23 | 23 | 23 | tested |
| `backpack-rest` | `/backpack-rest/api` | 21 | 21 | 21 | tested |
| `functionExecutorApi` | `/function-executor/api` | 21 | 21 | 21 | tested |
| `notificationsApi` | `/notifications/api` | 21 | 21 | 21 | tested |
| `videoApi` | `/video-api/api` | 21 | 21 | 21 | tested |
| `fformsApi` | `/fforms-server/api` | 20 | 20 | 20 | tested |
| `emailServiceApi` | `/email-service/api` | 19 | 19 | 19 | tested |
| `linterApi` | `/linter/api` | 19 | 19 | 19 | tested |
| `jobTrackerApi` | `/job-tracker/api` | 17 | 17 | 17 | tested |
| `solutionDesignApi` | `/solution-design/api` | 17 | 17 | 17 | tested |
| `commentsApi` | `/comments/api` | 16 | 16 | 16 | tested |
| `machineryApi` | `/machinery/api` | 16 | 16 | 16 | tested |
| `sparkConfigurationServiceApi` | `/spark-configuration-service/api` | 16 | 16 | 16 | tested |
| `cerberus` | `/cerberus/api` | 14 | 14 | 14 | tested |
| `maverick` | `/maverick/api` | 14 | 14 | 14 | tested |
| `objectsWritebackApi` | `/objects-writeback/api` | 14 | 14 | 14 | tested |
| `cosmos` | `/cosmos/api` | 13 | 13 | 13 | tested |
| `foundryStatsApi` | `/foundry-stats/api` | 13 | 13 | 13 | tested |
| `blobsterApi` | `/blobster/api` | 12 | 12 | 12 | tested |
| `foundryStreamProxyApi` | `/stream-proxy/api` | 12 | 12 | 12 | tested |
| `taurusApi` | `/taurus/api` | 12 | 12 | 12 | tested |
| `hyperautoApi` | `/hyperauto/api` | 11 | 11 | 11 | tested |
| `resourceRendererApi` | `/resource-renderer/api` | 11 | 11 | 11 | tested |
| `aipAnalystApi` | `/aip-analyst/api` | 10 | 10 | 10 | tested |
| `channelServiceApi` | `/channel-service/api` | 10 | 10 | 10 | tested |
| `deletionCoordinatorApi` | `/deletion-coordinator/api` | 10 | 10 | 10 | tested |
| `editsApi` | `/edits/api` | 10 | 10 | 10 | tested |
| `slate-api` | `/slate/api` | 10 | 10 | 10 | tested |
| `syncServiceApi` | `/foundry-sync/api` | 10 | 10 | 10 | tested |
| `codeEnvironmentExecutorApi` | `/code-environment-executor/api` | 9 | 9 | 9 | tested |
| `eddieLogicExecutorApi` | `/eddie-logic-executor/api` | 8 | 8 | 8 | tested |
| `foundryStreamWorkerApi` | `/stream-worker/api` | 8 | 8 | 8 | tested |
| `mapRenderingApi` | `/map-rendering-service/api` | 7 | 7 | 7 | tested |
| `oauth2ClientsApi` | `/oauth2-clients/api` | 7 | 7 | 7 | tested |
| `orchestratorApi` | `/orchestrator/api` | 7 | 7 | 7 | tested |
| `foundryDependencyServiceApi` | `/foundry-dependency-service/api` | 6 | 6 | 6 | tested |
| `fusionFileConversionApi` | `/fusion-file-conversion/api` | 6 | 6 | 6 | tested |
| `jigsawApi` | `/jigsaw/api` | 5 | 5 | 5 | tested |
| `transformsWorkerApi` | `/transforms-worker/api` | 5 | 5 | 5 | tested |
| `advancedSearchAroundApi` | `/advanced-search-around-service/api` | 4 | 4 | 4 | tested |
| `phonograph2ExportApi` | `/phonograph2-export/api` | 4 | 4 | 4 | tested |
| `slateApi` | `/slate/api` | 4 | 4 | 4 | tested |
| `foundryFileConversionApi` | `/foundry-file-conversion/api` | 3 | 3 | 3 | tested |
| `flinkProfilesApi` | `/flink-cluster-manager/api` | 2 | 2 | 2 | tested |
| `objectSetWatcherApi` | `/object-set-watcher/api` | 2 | 2 | 2 | tested |
| `eddieApi` | `/eddie/api` | 294 | 294 | 278 | untested |
| `controlPanelApi` | `/control-panel/api` | 273 | 273 | 270 | untested |
| `compassApi` | `/compass/api` | 239 | 239 | 233 | untested |
| `magritteCoordinatorApi` | `/magritte-coordinator/api` | 237 | 237 | 232 | untested |
| `ontologyMetadataApi` | `/ontology-metadata/api` | 226 | 226 | 201 | untested |
| `multipassApi` | `/multipass/api` | 207 | 207 | 200 | untested |
| `vectorApi` | `/vector/api` | 159 | 159 | 149 | untested |
| `opusServerApi` | `/opus-server/api` | 146 | 146 | 143 | untested |
| `carbonApi` | `/carbon-server/api` | 104 | 104 | 100 | untested |
| `artifactsApi` | `/artifacts/api` | 99 | 99 | 75 | untested |
| `gfisApi` | `/gfis/api` | 96 | 96 | 54 | untested |
| `objectSentinelApi` | `/object-sentinel/api` | 86 | 86 | 67 | untested |
| `resourcePolicyManagerApi` | `/resource-policy-manager/api` | 83 | 83 | 72 | untested |
| `quiverApi` | `/quiver/api` | 80 | 80 | 72 | untested |
| `gaia` | `/gaia/api` | 79 | 79 | 33 | untested |
| `phonograph2Api` | `/phonograph2/api` | 68 | 68 | 67 | untested |
| `functionRegistryApi` | `/function-registry/api` | 59 | 59 | 40 | untested |
| `sparkReporterApi` | `/spark-reporter/api` | 58 | 58 | 54 | untested |
| `foundrySqlServerApi` | `/foundry-sql-server/api` | 55 | 55 | 52 | untested |
| `objectSetServiceApi` | `/object-set-service/api` | 44 | 44 | 43 | untested |
| `reportApi` | `/foundry-report/api` | 43 | 43 | 40 | untested |
| `monocleSearchApi` | `/foundry-search/api` | 40 | 40 | 39 | untested |
| `tiles2Api` | `/tiles2/api` | 35 | 35 | 22 | untested |
| `objectsDataFunnelApi` | `/objects-data-funnel/api` | 34 | 34 | 31 | untested |
| `connectivityConfigApi` | `/connectivity-config/api` | 31 | 31 | 30 | untested |
| `authoringApi` | `/code/api` | 27 | 27 | 20 | untested |
| `polis` | `/polis/api` | 19 | 19 | 3 | untested |
| `transformsAgentsServiceApi` | `/transforms-agents-service/api` | 3 | 3 | 2 | untested |
| `thirdPartyApplicationsApi` | `/third-party-application-service/api` | 1 | 1 | 0 | untested |
| `activityApi` | `/activity/api` | 0 | 0 | 0 | stub |
| `allowDenyProxyV2Api` | `/allow-deny-proxy-v2/api` | 0 | 0 | 0 | stub |
| `apiGateway` | `/api` | 0 | 0 | 0 | stub |
| `appsPromotionApi` | `/apps-promotion-server/api` | 0 | 0 | 0 | stub |
| `arthurNaturalConverterWebsocket` | `wss://foundry.example.com/eddie/ws` | 0 | 0 | 0 | stub |
| `assetServer` | `/assets` | 0 | 0 | 0 | stub |
| `auditExportApi` | `/audit-export/api` | 0 | 0 | 0 | stub |
| `clips2ServiceApiDispatchless` | `/api` | 0 | 0 | 0 | stub |
| `codeAssistProxyWsApi` | `wss://foundry.example.com/code-assist-proxy/ws/api` | 0 | 0 | 0 | stub |
| `commentsWebsocket` | `wss://foundry.example.com/comments/ws` | 0 | 0 | 0 | stub |
| `containerVulnScannerApi` | `/container-vuln-scanner/api` | 0 | 0 | 0 | stub |
| `contourDispatchApp` | `/contour` | 0 | 0 | 0 | stub |
| `eddieLogicExecutorWebsocketApi` | `wss://foundry.example.com/eddie-logic-executor/ws` | 0 | 0 | 0 | stub |
| `eulamanagerApi` | `/multipass-eula-user-manager/api/auth` | 0 | 0 | 0 | stub |
| `foundryDataProxyApi` | `/foundry-data-proxy/api` | 0 | 0 | 0 | stub |
| `foundrySchemaInferenceApi` | `/foundry-schema-inference/api` | 0 | 0 | 0 | stub |
| `foundryStreamProxyWebsocket` | `wss://foundry.example.com/stream-proxy/ws` | 0 | 0 | 0 | stub |
| `foundrySyncLimeApi` | `/foundry-sync-lime/api` | 0 | 0 | 0 | stub |
| `fusionFileConversionWebsocket` | `wss://foundry.example.com/fusion-file-conversion/ws` | 0 | 0 | 0 | stub |
| `fusionWebsocket` | `wss://foundry.example.com/fusion/ws` | 0 | 0 | 0 | stub |
| `gatekeeperApi` | `/multipass/api/authz` | 0 | 0 | 0 | stub |
| `granularPermissionsApi` | `/row-level-policy-service/api` | 0 | 0 | 0 | stub |
| `graphqlGatewayApi` | `/graphql-gateway/api` | 0 | 0 | 0 | stub |
| `graphqlGatewayWebsocket` | `wss://foundry.example.com/graphql-gateway/ws` | 0 | 0 | 0 | stub |
| `highburyCoordinatorApi` | `/hb-coordinator/api` | 0 | 0 | 0 | stub |
| `highburySearchNodeMasterApi` | `/hb-search-node-master/api` | 0 | 0 | 0 | stub |
| `icebergApi` | `/iceberg/api` | 0 | 0 | 0 | stub |
| `inboundMessageListenerApi` | `/inbound-message-listener/api` | 0 | 0 | 0 | stub |
| `judyApi` | `/judy/api` | 0 | 0 | 0 | stub |
| `languageModelServiceWebsocket` | `wss://foundry.example.com/language-model-service/ws` | 0 | 0 | 0 | stub |
| `lime2Api` | `/lime2/api` | 0 | 0 | 0 | stub |
| `logReceiverApi` | `/log-receiver/api` | 0 | 0 | 0 | stub |
| `map-rendering-service-ws` | `wss://foundry.example.com/map-rendering-service/ws` | 0 | 0 | 0 | stub |
| `mcpServiceApi` | `/mcp/api` | 0 | 0 | 0 | stub |
| `mioTilingApi` | `/mio-tiling/api` | 0 | 0 | 0 | stub |
| `monocleWebsocket` | `wss://foundry.example.com/monocle/ws` | 0 | 0 | 0 | stub |
| `notepadWebsocket` | `wss://foundry.example.com/notepad/ws` | 0 | 0 | 0 | stub |
| `notificationsWebsocket` | `wss://foundry.example.com/notifications/ws` | 0 | 0 | 0 | stub |
| `objectSetWatcherWebsocket` | `wss://foundry.example.com/object-set-watcher/ws` | 0 | 0 | 0 | stub |
| `onPremProxyWebsocket` | `wss://foundry.example.com/on-prem-proxy/ws/tunnel` | 0 | 0 | 0 | stub |
| `palantirCommunicationsApi` | `/palantir-communications/api` | 0 | 0 | 0 | stub |
| `passApi` | `/pass/api` | 0 | 0 | 0 | stub |
| `people` | `/people/api` | 0 | 0 | 0 | stub |
| `phonograph2ObjectsApi` | `/phonograph2/api/objects` | 0 | 0 | 0 | stub |
| `provenanceApi` | `/provenance/api` | 0 | 0 | 0 | stub |
| `rosetta` | `/documentation/api` | 0 | 0 | 0 | stub |
| `s3ProxyApi` | `/io/s3/api` | 0 | 0 | 0 | stub |
| `secureDevelopmentSpaceManagerApi` | `/secure-development-space-manager/api` | 0 | 0 | 0 | stub |
| `shareLinkServiceApi` | `/shares/api` | 0 | 0 | 0 | stub |
| `shareLinkServiceApp` | `/shares` | 0 | 0 | 0 | stub |
| `shrinkwrapServiceApi` | `/shrinkwrap-service/api` | 0 | 0 | 0 | stub |
| `sitesServiceApi` | `/sites-service/api` | 0 | 0 | 0 | stub |
| `slate` | `/slate` | 0 | 0 | 0 | stub |
| `solutionDesignWebsocket` | `wss://foundry.example.com/solution-design/ws` | 0 | 0 | 0 | stub |
| `sparkModuleManagerApi` | `/spark-module-manager/api` | 0 | 0 | 0 | stub |
| `sparkUi` | `/spark-ui` | 0 | 0 | 0 | stub |
| `stargateApi` | `/stargate/api` | 0 | 0 | 0 | stub |
| `stemmaGit` | `/stemma/git` | 0 | 0 | 0 | stub |
| `stemmaWorkStateApi` | `/stemma-work-state/api` | 0 | 0 | 0 | stub |
| `supportManagerApi` | `/support-manager/api` | 0 | 0 | 0 | stub |
| `tiles2` | `/gotham/api/tiles2` | 0 | 0 | 0 | stub |
| `twofamanagerApi` | `/twofamanager/api` | 0 | 0 | 0 | stub |
| `userActivityMetricsApi` | `/user-activity-metrics-service2/api` | 0 | 0 | 0 | stub |
| `vectorWebsocket` | `wss://foundry.example.com/vector/ws` | 0 | 0 | 0 | stub |
