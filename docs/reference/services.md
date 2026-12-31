# backend services

Inventory of the 178 entries in the `endpoints` map of [endpoints.json](endpoints.json), derived from the service modules in `server/services/`. It records what exists, not whether a screen works. [screen-coverage.md](screen-coverage.md) holds the per-app results.

The router in `server/router.ts` loads every `.ts` file in `server/services/` that does not start with `_` and is not a test, and sends a request to the longest prefix that equals the path or is a parent of it. A module may serve one key, several keys that share a prefix, or sub-paths of another key's prefix. `server/index.ts` runs services first, then captured bodies from `server/captured/`, then returns `{}` and logs `[stub]`. see [architecture.md](../guides/architecture.md).

## status values

| Service | Prefix | Status |
| --- | --- | --- |
| `actionsApi` | `/actions/api` | todo |
| `activityApi` | `/activity/api` | todo |
| `advancedSearchAroundApi` | `/advanced-search-around-service/api` | todo |
| `agentEngineApi` | `/agent-engine/api` | todo |
| `aiFdeApi` | `/ai-fde/api` | partial, see `docs/services/ai-fde.md` |
| `aipAgentsApi` | `/aip-agents/api` | todo |
| `aipAnalystApi` | `/aip-analyst/api` | todo |
| `aipAssistApi` | `/aip-assist/api` | todo |
| `allowDenyProxyV2Api` | `/allow-deny-proxy-v2/api` | todo |
| `apiGateway` | `/api` | todo |
| `approvalsApi` | `/approvals/api` | partial |
| `appsPromotionApi` | `/apps-promotion-server/api` | todo |
| `arthurNaturalConverterWebsocket` | `/eddie/ws` | todo |
| `artifactsApi` | `/artifacts/api` | todo |
| `assetServer` | `/assets` | todo |
| `auditExportApi` | `/audit-export/api` | todo |
| `authoringApi` | `/code/api` | todo |
| `bellasoApi` | `/bellaso/api` | partial |
| `blobsterApi` | `/blobster/api` | todo |
| `branchApi` | `/branch-service/api` | todo |
| `build2Api` | `/build2/api` | todo |
| `carbonApi` | `/carbon-server/api` | todo |
| `channelServiceApi` | `/channel-service/api` | todo |
| `checkpointsApi` | `/checkpoints/api` | todo |
| `codeAssistProxyApi` | `/code-assist-proxy/api` | partial, see `docs/services/code-assist-proxy.md` |
| `codeAssistProxyWsApi` | `/code-assist-proxy/ws/api` | inert shim, see `docs/services/websocket-shims.md` |
| `codexHubApi` | `/codex-hub/api` | todo |
| `commentsApi` | `/comments/api` | todo |
| `commentsWebsocket` | `/comments/ws` | todo |
| `compassApi` | `/compass/api` | in progress (wave 1) |
| `connectivityConfigApi` | `/connectivity-config/api` | todo |
| `containerVulnScannerApi` | `/container-vuln-scanner/api` | todo |
| `contour` | `/contour/api` | todo |
| `contourDispatchApp` | `/contour` | todo |
| `controlPanelApi` | `/control-panel/api` | todo |
| `dataHealthApi` | `/data-health/api` | todo |
| `deletionCoordinatorApi` | `/deletion-coordinator/api` | todo |
| `deployedAppsApi` | `/contour-backend-multiplexer/api` | todo |
| `eddieApi` | `/eddie/api` | todo |
| `eddieLogicExecutorApi` | `/eddie-logic-executor/api` | todo |
| `eddieLogicExecutorWebsocketApi` | `/eddie-logic-executor/ws` | todo |
| `editsApi` | `/edits/api` | todo |
| `emailServiceApi` | `/email-service/api` | todo |
| `eulamanagerApi` | `/multipass-eula-user-manager/api/auth` | todo |
| `fformsApi` | `/fforms-server/api` | todo |
| `flinkProfilesApi` | `/flink-cluster-manager/api` | todo |
| `flowApi` | `/flow/api` | todo |
| `foundryCatalogApi` | `/foundry-catalog/api` | in progress (wave 1) |
| `foundryContainerServiceApi` | `/foundry-container-service/api` | todo |
| `foundryDataProxyApi` | `/foundry-data-proxy/api` | in progress (wave 1) |
| `foundryDependencyServiceApi` | `/foundry-dependency-service/api` | todo |
| `foundryEvalsApi` | `/foundry-evals/api` | todo |
| `foundryFileConversionApi` | `/foundry-file-conversion/api` | todo |
| `foundryMetadataApi` | `/foundry-metadata/api` | in progress (wave 1) |
| `foundryMlLiveApi` | `/foundry-ml-live/api` | todo |
| `foundrySchemaInferenceApi` | `/foundry-schema-inference/api` | in progress (wave 1) |
| `foundrySqlServerApi` | `/foundry-sql-server/api` | in progress (wave 1) |
| `foundryStatsApi` | `/foundry-stats/api` | todo |
| `foundryStreamCatalogApi` | `/stream-catalog/api` | todo |
| `foundryStreamProxyApi` | `/stream-proxy/api` | todo |
| `foundryStreamProxyWebsocket` | `/stream-proxy/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `foundryStreamWorkerApi` | `/stream-worker/api` | todo |
| `foundrySyncLimeApi` | `/foundry-sync-lime/api` | todo |
| `foundryTelemetryServiceApi` | `/foundry-telemetry-service/api` | todo |
| `foundryTemplatesApi` | `/foundry-templates/api` | partial, see `docs/services/foundry-templates.md` |
| `foundryml` | `/foundry-ml/api` | todo |
| `functionExecutorApi` | `/function-executor/api` | todo |
| `functionRegistryApi` | `/function-registry/api` | todo |
| `fusionApi` | `/fusion/api` | todo |
| `fusionFileConversionApi` | `/fusion-file-conversion/api` | todo |
| `fusionFileConversionWebsocket` | `/fusion-file-conversion/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `fusionWebsocket` | `/fusion/ws` | todo |
| `gatekeeperApi` | `/multipass/api/authz` | in progress (wave 1) |
| `granularPermissionsApi` | `/row-level-policy-service/api` | todo |
| `graphqlGatewayApi` | `/graphql-gateway/api` | todo |
| `graphqlGatewayWebsocket` | `/graphql-gateway/ws` | todo |
| `highburyCoordinatorApi` | `/hb-coordinator/api` | todo |
| `highburySearchNodeMasterApi` | `/hb-search-node-master/api` | todo |
| `hubbleApi` | `/hubble-server/api` | todo |
| `hyperautoApi` | `/hyperauto/api` | todo |
| `icebergApi` | `/iceberg/api` | todo |
| `inboundMessageListenerApi` | `/inbound-message-listener/api` | todo |
| `inferenceApi` | `/foundry-inference/api` | todo |
| `interventionsApi` | `/interventions/api` | todo |
| `issuesApi` | `/issues/api` | todo |
| `jemmaApi` | `/jemma/api` | todo |
| `jigsawApi` | `/jigsaw/api` | todo |
| `jobTrackerApi` | `/job-tracker/api` | todo |
| `judyApi` | `/judy/api` | todo |
| `languageModelServiceApi` | `/language-model-service/api` | todo |
| `languageModelServiceWebsocket` | `/language-model-service/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `lime2Api` | `/lime2/api` | todo |
| `linterApi` | `/linter/api` | todo |
| `logReceiverApi` | `/log-receiver/api` | todo |
| `machineryApi` | `/machinery/api` | todo |
| `magritteCoordinatorApi` | `/magritte-coordinator/api` | todo |
| `map-rendering-service` | `/map-rendering-service/api` | todo |
| `map-rendering-service-ws` | `/map-rendering-service/ws` | todo |
| `mapRenderingApi` | `/map-rendering-service/api` | todo |
| `marketplaceApi` | `/marketplace/api` | todo |
| `mcpServiceApi` | `/mcp/api` | todo |
| `mioApi` | `/mio/api` | todo |
| `mioTilingApi` | `/mio-tiling/api` | todo |
| `models` | `/models/api` | todo |
| `monocleApi` | `/monocle/api` | todo |
| `monocleSearchApi` | `/foundry-search/api` | todo |
| `monocleWebsocket` | `/monocle/ws` | todo |
| `multipassApi` | `/multipass/api` | in progress (wave 1) |
| `notepadApi` | `/notepad/api` | todo |
| `notepadWebsocket` | `/notepad/ws` | todo |
| `notificationsApi` | `/notifications/api` | todo |
| `notificationsWebsocket` | `/notifications/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `oauth2ClientsApi` | `/oauth2-clients/api` | done |
| `objectSentinelApi` | `/object-sentinel/api` | todo |
| `objectSetServiceApi` | `/object-set-service/api` | todo |
| `objectSetWatcherApi` | `/object-set-watcher/api` | todo |
| `objectSetWatcherWebsocket` | `/object-set-watcher/ws` | implemented, see `docs/services/object-set-watcher.md` |
| `objectsDataFunnelApi` | `/objects-data-funnel/api` | todo |
| `objectsWritebackApi` | `/objects-writeback/api` | todo |
| `onPremProxyWebsocket` | `/on-prem-proxy/ws/tunnel` | done |
| `ontologyMetadataApi` | `/ontology-metadata/api` | todo |
| `opusServerApi` | `/opus-server/api` | todo |
| `orchestratorApi` | `/orchestrator/api` | todo |
| `palantirCommunicationsApi` | `/palantir-communications/api` | todo |
| `passApi` | `/pass/api` | no client caller, see `docs/services/pass.md` |
| `people` | `/people/api` | in progress (wave 1) |
| `peopleApi` | `/people/api` | in progress (wave 1) |
| `phonograph2Api` | `/phonograph2/api` | todo |
| `phonograph2ExportApi` | `/phonograph2-export/api` | partial, see `docs/services/phonograph2-export.md` |
| `phonograph2ObjectsApi` | `/phonograph2/api/objects` | todo |
| `provenanceApi` | `/provenance/api` | todo |
| `quiverApi` | `/quiver/api` | todo |
| `reportApi` | `/foundry-report/api` | todo |
| `repositoryBootstrapperApi` | `/repository-bootstrapper/api` | todo |
| `resourcePolicyManagerApi` | `/resource-policy-manager/api` | todo |
| `resourceRendererApi` | `/resource-renderer/api` | todo |
| `rosetta` | `/documentation/api` | todo |
| `rosettaApi` | `/documentation/api` | todo |
| `rowLevelPolicyServiceApi` | `/row-level-policy-service/api` | todo |
| `s3ProxyApi` | `/io/s3/api` | todo |
| `schedulerApi` | `/scheduler/api` | todo |
| `secureDevelopmentSpaceManagerApi` | `/secure-development-space-manager/api` | todo |
| `shareLinkServiceApi` | `/shares/api` | todo |
| `shareLinkServiceApp` | `/shares` | todo |
| `sitesServiceApi` | `/sites-service/api` | todo |
| `slate` | `/slate` | todo |
| `slate-api` | `/slate/api` | todo |
| `slateApi` | `/slate/api` | todo |
| `sohoServiceApi` | `/soho-service/api` | todo |
| `solutionDesignApi` | `/solution-design/api` | todo |
| `solutionDesignWebsocket` | `/solution-design/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `sparkConfigurationServiceApi` | `/spark-configuration-service/api` | todo |
| `sparkModuleManagerApi` | `/spark-module-manager/api` | todo |
| `sparkReporterApi` | `/spark-reporter/api` | todo |
| `sparkUi` | `/spark-ui` | todo |
| `stargateApi` | `/stargate/api` | inferred, backed by accounts |
| `stemmaApi` | `/stemma/api` | todo |
| `stemmaGit` | `/stemma/git` | todo |
| `stemmaPullRequestApi` | `/stemma-pull-request/api` | todo |
| `stemmaWorkStateApi` | `/stemma-work-state/api` | todo |
| `supportManagerApi` | `/support-manager/api` | todo |
| `syncServiceApi` | `/foundry-sync/api` | todo |
| `tablesApi` | `/tables/api` | todo |
| `taurusApi` | `/taurus/api` | todo |
| `thirdPartyApplicationsApi` | `/third-party-application-service/api` | todo |
| `tiles2` | `/gotham/api/tiles2` | todo |
| `tiles2Api` | `/tiles2/api` | todo |
| `timeSeriesCatalogApi` | `/time-series-catalog/api` | todo |
| `transformsWorkerApi` | `/transforms-worker/api` | todo |
| `twofamanagerApi` | `/twofamanager/api` | todo |
| `usageAggregatorApi` | `/usage-aggregator/api` | todo |
| `userActivityMetricsApi` | `/user-activity-metrics-service2/api` | todo |
| `vectorApi` | `/vector/api` | todo |
| `vectorWebsocket` | `/vector/ws` | inert shim, see `docs/services/websocket-shims.md` |
| `webhooksApi` | `/webhooks/api` | todo |
| `widgetRegistryApi` | `/widget-registry/api` | todo |
| `workflowBuilderApi` | `/workflow-builder/api` | todo |
| `workspaceApi` | `/workspace/api` | in progress (wave 1) |
