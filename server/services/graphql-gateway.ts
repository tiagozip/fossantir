import { applicationRoutes } from "../../docs/reference/endpoints.json";
import { avatarUrl } from "../lib/avatars";
import {
	branchByChangeProposalTaskRid,
	branchOf,
	canonicalObjectTypeId,
	isObjectTypeDeleted,
} from "../lib/ontology-changes";
import {
	createGlobalBranch,
	createGlobalProposal,
	getGlobalBranch,
	type GlobalProposal,
	listGlobalBranches,
	listGlobalProposals,
	setMainGlobalBranchProtected,
} from "./branches";
import aipAnalystQueries from "../data/aip-analyst-queries.json";
import agentStudioQueries from "../data/agent-studio-queries.json";
import aipQueries from "../data/aip-queries.json";
import { foundryRulesQueries } from "../data/foundry-rules-queries";
import builderQueries from "../data/builder-queries.json";
import insightQueries from "../data/insight-queries.json";
import jobTrackerQueries from "../data/job-tracker-queries.json";
import resourceManagementQueries from "../data/resource-management-queries.json";
import moduleQueries from "../data/module-queries.json";
import notepadQueries from "../data/notepad-queries.json";
import notificationsQueries from "../data/notifications-queries.json";
import objectSentinelQueries from "../data/object-sentinel-queries.json";
import schedulerQueries from "../data/scheduler-queries.json";
import portedVertexQueries from "../data/vertex-queries.json";
import symbolsManagementQueries from "../data/symbols-management-queries.json";
import agentManagerQueries from "../data/agent-manager-queries.json";
import { kvGet, kvWriter } from "../db";
import { experimentNode, modelStudioChild } from "./model-studio-graphql";
import { modelVersionsOf, trainedVersionOf } from "./models";
import { grantsOf } from "./compass-extras";
import { effectiveGrants, projectMetadata } from "./compass-hierarchy";
import { compassBuiltInRoles } from "./roles2";
import { registryModel, registryVersion, versionsOf } from "./models-registry";
import { latestStream, liveRecords, partitionIds } from "../lib/streams";
import { aipEnabled } from "../lib/aip-settings";
import { gothamPromoted } from "../lib/gotham-apps";
import { productTraits } from "../lib/product-flavor";
import {
	branchList,
	log as codeLog,
	commitOf,
	defaultBranchOf,
	EMPTY_HASH,
	resolve as resolveRef,
	shortRef,
	tagList,
	templateConfigOf,
} from "../lib/code-repo";
import {
	state as compassState,
	saveState as saveCompassState,
	type Tag,
	tagsOf,
	userFavorites,
} from "../lib/compass-state";
import { requireWriteOn } from "../lib/access";
import { catalog } from "../lib/llm-providers";
import { currentUser } from "../lib/current-user";
import { developerModePermitted } from "../lib/developer-mode";
import { canCreateSources } from "../lib/source-creation-settings";
import { parseCsv } from "../lib/csv";
import { schemaName } from "../lib/media-schema";
import {
	countRecords,
	findRecord,
	pageRecords,
	recordsNow,
} from "../lib/dataset-records";
import { cachedRowCount, isVirtual } from "../lib/dataset-rows";
import {
	createLinterSchedule,
	deleteLinterSchedule,
	getLinterSchedule,
	linterAutomationConfig,
	linterHomeNamespaceRid,
	linterRulesByPreset,
	linterReadable,
	listLinterSchedules,
	searchLinterRecommendations,
	setLinterAutomationEnabled,
	setLinterScheduleEnabled,
	triggerLinterSchedule,
	updateLinterSchedule,
	type LinterResourceScope,
	type LinterRuleScope,
	type LinterSweep,
	type LinterSweepSchedule,
} from "../lib/linter-store";
import { sendMail } from "../lib/mailer";
import {
	customInterfaceTypes,
	customSharedPropertyTypes,
	customTypeGroups,
	objectTypesByInterface,
} from "../lib/ontology-changes";
import { objectSetViewModuleRid } from "../lib/object-view-module";
import { byHash, manifest, pickVariant } from "../lib/persisted-queries";
import { canExplainExperiment, modelExperimentNode, modelExperimentNodes } from "./models-experiments";
import {
	branchesOf,
	byRid,
	datasetSources,
	filesOf,
	linkTypeDefs,
	me,
	objectTypeDefs,
	org,
	principals,
	type Resource,
	resources,
	schemaOf,
	titleFieldOf,
	txnsOf,
} from "../lib/store";
import {
	getUserWalkthroughMetric,
	getWalkthroughDefinition,
	listWalkthroughMetrics,
	updateUserWalkthroughMetric,
	type WalkthroughUserMetricEntry,
	walkthroughRidsForApplication,
	walkthroughRidsForResource,
} from "../lib/walkthrough-store";
import type { Service } from "../router";
import { type InferenceScanData, readableScanData } from "./foundry-inference";
import { logicSplashQuery } from "./_logic-contracts";
import { branchRidsOf } from "./workshop";
import { aiFdeResolvers, contextItemsPage } from "./ai-fde";
import {
	analysisVersionsPage,
	analysisVersionView,
	ENROLLMENT_RID,
	EVERYONE_GROUP_ID,
} from "./aip-analyst";
import {
	agentGraphql,
	agentSessionTimeToLive,
	updateAgentSessionTimeToLive,
	agentResourceDeployments,
	agentVersionsPage,
	agentVersionView,
} from "./aip-agents";
import { approvalResolvers } from "./approvals";
import {
	dataLifetimeRetentionPoliciesView,
	retentionPoliciesView,
	retentionResolvers,
} from "../lib/retention";
import {
	artifactPackage,
	artifactPage,
	downloadCounts,
	packageNames,
	repositoryInfo,
} from "./artifacts";
import { hasJobSpecOn } from "./build2";
import { restrictedViewInfo } from "./row-level-policy-service-api";
import { codeWorkspaceQueries } from "./code-workspace-queries";
import {
	containers,
	type Deployment,
	deployments,
	versions,
} from "./code-workspaces";
import {
	codeAssistDatasetMetadata,
	codeAssistWorkspaceGraphql,
} from "./code-assist-proxy";
import { isTrashed, operationsFor, trashedRids } from "./compass";
import { controlPanelResolvers } from "./control-panel";
import {
	deleteHealthCheck,
	healthCheck,
	healthChecksForSchedule,
	monitoringViewGraphql,
	monitorRulesForDatasets,
	monitorRuleView,
	snoozeHealthChecks,
	unsnoozeHealthChecks,
	updateHealthCheck,
} from "./data-health";
import { datasetMetadata } from "./dataset-metadata";
import datasetQueries from "./dataset-queries.json";
import {
	deployedAppGraphql,
	deployedAppHistory,
	deployedAppModule,
	deployedAppResolvers,
	renameDeployedApp,
} from "./deployed-apps";
import { builderPipeline } from "./eddie";
import { listPublishedFunctions, publishedFunction } from "./function-registry";
import { getInsightWorkbook } from "./insight";
import {
	issueEnrollment,
	issueSupportTypes,
	issuesResolvers,
	openIssuesPage,
} from "./issues-gateway";
import { readableScanView } from "./foundry-inference";
import {
	interventionResolvers,
	resolveInterventionChild,
} from "./interventions";
import { jobTrackerResolvers } from "./job-tracker";
import {
	languageModelsV2,
	languageModelsV4,
	languageModelV2,
	languageModelV4,
} from "./language-model-service";
import {
	allMarketplaceProducts,
	marketplaceResolvers,
	marketplaceStore,
	remoteMarketplaceStore,
} from "./marketplace-data";
import {
	allInstallations,
	allJobDrafts,
	type Installation,
	installationByRid,
	installationsOf,
	removeJobDraft,
} from "./marketplace-install";
import {
	notepadGraphql,
	notepadTemplateGraphql,
	setNotepadLocked,
} from "./notepad";
import { inboundClientGraphView, localInboundClients } from "./multipass-clients";
import { notificationResolvers, subscribeNotifications } from "./notifications";
import {
	cdataSourceFieldsFor,
	oauth2Resolvers,
	outboundApplicationsUserAuthStatesFor,
} from "./oauth2-clients";
import {
	loadObjectRows,
	objectSetObjectRids,
	objectSetObjectTypeRids,
} from "./object-set-service";
import { allActionTypes } from "./objects-writeback";
import {
	objectTypeDisplay,
	objectTypeIcon,
	objectTypeVisibility,
} from "./ontology-metadata";
import { viewedResources } from "./people";
import {
	rowsOf,
	objectTypes as seededObjectTypes,
	toObject,
} from "./phonograph2-objects";
import { refreshQuiverAnalysisSession, renameQuiverAnalysis } from "./quiver";
import { scheduleDatasetRids, searchSchedules } from "./scheduler";
import { getSqlWorksheet, resolveSqlStudio } from "./sql-studio";
import { usageResolvers } from "./usage-aggregator";
import { valueTypeChild, valueTypeResolvers } from "../lib/value-types";
import { renameVertexGraph } from "./vertex";
import { vertexQueries } from "./vertex-queries";
import {
	buildThirdPartyApplicationNode,
	ensureMcpCompassResources,
	mcpHubResolvers,
	mcpThirdPartyApps,
} from "./mcp-hub";
import { buildsForRef } from "./jemma";
import { mcpHubQueries } from "./mcp-hub-queries";
import {
	osdkNestedTypenames,
	osdkRepositoryFields,
	osdkSdkResolvers,
} from "./osdk-sdk-graphql";
import { osdkSdkQueries } from "./osdk-sdk-queries";
import { mediaItems, mediaSets } from "./mio";

Object.assign(manifest, {
	GetArtifactImages:
		"query GetArtifactImages($rid: RID!) {\n  artifactsRepository(repositoryRid: $rid) {\n    _id\n    packagesByName(layout: DOCKER) {\n      _id\n      ... on DockerPackage {\n        name\n        artifactsV2(namespace: \"RELEASE\", pageSize: 50) {\n          values {\n            tag\n            os\n            architecture\n            _id\n          }\n        }\n        ...DockerImage\n      }\n    }\n  }\n}\n\nfragment DockerImage on DockerPackage {\n  name\n  artifactsV2(namespace: \"RELEASE\", pageSize: 50) {\n    values {\n      createdAt\n      tag\n      os\n      architecture\n      _id\n    }\n  }\n  _id\n}",
	TimeSeriesObjectTypeCount:
		'query TimeSeriesObjectTypeCount {\n  objectTypesV2(\n    filter: {type: AND, clauses: [{type: OR, propertyTypeClass: {kindEquals: "timeseries", nameEquals: "object_root"}, propertyTypes: [TIME_DEPENDENT], hasTimeSeriesMetadata: true}]}\n    pageSize: 1\n  ) {\n    totalNumberOfResults\n  }\n}',
	RecentsPopoverQuery:
		"query RecentsPopoverQuery {\n  recents(limit: 20) @optional {\n    ...Recent\n  }\n}\nfragment Recent on RecentWithTimestamp {\n  recent {\n    ... on Object @optional {\n      ...ObjectMenuItemObject\n      rid\n      _id\n    }\n    ... on ObjectType @optional {\n      ...ObjectTypeMenuItemObjectType\n      rid\n      _id\n    }\n    ... on ResourceMetadata @optional {\n      ...ResourceMenuItemResource\n      resource {\n        _id\n        ... on ActionType @optional {\n          ...ActionTypeMenuItemActionType\n        }\n      }\n      rid\n      _id\n    }\n    ... on ProjectPortfolio @optional {\n      ...ProjectPortfolioMenuItemProjectPortfolio\n      _id\n    }\n  }\n}\nfragment ObjectMenuItemObject on Object {\n  ...Favorite\n  favorited\n  rid\n  title\n  branch {\n    ...ObjectIconObjectBranch\n    _id\n  }\n  _id\n}\nfragment ObjectTypeMenuItemObjectType on ObjectType {\n  ...Favorite\n  ...ObjectTypeIconObjectType\n  favorited\n  id\n  rid\n  latest {\n    displayName\n    _id\n  }\n  _id\n}\nfragment ResourceMenuItemResource on ResourceMetadata {\n  ...Favorite\n  ...ResourceIconResource\n  ...ResourceNameResource\n  favorited\n  openUrl\n  _id\n}\nfragment ActionTypeMenuItemActionType on ActionType {\n  ...ActionIconActionType\n  latestVersion {\n    displayName\n    _id\n  }\n  rid\n  _id\n}\nfragment ProjectPortfolioMenuItemProjectPortfolio on ProjectPortfolio {\n  ...Favorite\n  name\n  favorited\n  iconColor\n  thumbnail\n  rid\n  _id\n}\nfragment Favorite on Favorite {\n  ... on Object @optional {\n    rid\n    _id\n  }\n  ... on ObjectType @optional {\n    rid\n    _id\n  }\n  ... on ObjectTypeGroup @optional {\n    rid\n    _id\n  }\n  ... on ProjectPortfolio @optional {\n    rid\n    _id\n  }\n  ... on PromotedApplication @optional {\n    rid\n    _id\n  }\n  ... on ResourceMetadata @optional {\n    rid\n    _id\n  }\n  ... on UseCase @optional {\n    rid\n    _id\n  }\n  ... on WorkspaceApplication @optional {\n    rid\n    _id\n  }\n}\nfragment ObjectIconObjectBranch on ObjectBranch {\n  rid\n  type {\n    latest {\n      ...ObjectIconObjectTypeVersion\n      ...ObjectIconPropertyMetadataFragment\n      _id\n    }\n    _id\n  }\n  _id\n}\nfragment ObjectTypeIconObjectType on ObjectType {\n  latest {\n    ...ObjectTypeIconObjectTypeVersion\n    _id\n  }\n  _id\n}\nfragment ResourceIconResource on ResourceMetadata {\n  rid\n  statusInfo {\n    __typename\n  }\n  trashedStatus\n  type {\n    iconName\n  }\n  _id\n}\nfragment ResourceNameResource on ResourceMetadata {\n  alias\n  name\n  openUrl\n  permissions {\n    canOpenLink\n    _id\n  }\n  rid\n  _id\n}\nfragment ActionIconActionType on ActionType {\n  actionTypeLatestVersion: latestVersion {\n    ...ActionTypeIconFragment\n    _id\n  }\n  _id\n}\nfragment ObjectIconObjectTypeVersion on ObjectTypeVersion {\n  iconV2 {\n    color\n    locator\n  }\n  _id\n}\nfragment ObjectIconPropertyMetadataFragment on ObjectTypeVersion {\n  propertiesV2 {\n    objectTypeProperty {\n      rid\n      _id\n    }\n    typeClasses {\n      kind\n      name\n    }\n    _id\n  }\n  _id\n}\nfragment ObjectTypeIconObjectTypeVersion on ObjectTypeVersion {\n  iconV2 {\n    color\n    locator\n  }\n  status {\n    __typename\n  }\n  _id\n}\nfragment ActionTypeIconFragment on ActionTypeVersion {\n  logic {\n    rules {\n      ...ActionTypeTitle_RuleFragment\n    }\n  }\n  iconV2 {\n    ...ActionTypeBlueprintIconFragment\n  }\n  displayName\n  _id\n}\nfragment ActionTypeTitle_RuleFragment on ActionTypeRule {\n  __typename\n}\nfragment ActionTypeBlueprintIconFragment on BlueprintIcon {\n  locator\n  color\n}",
	GetResourceRelationshipsQuery:
		'query GetResourceRelationshipsQuery($rid: RID!, $targetLocationRid: RID!, $functionsLimit: Int!, $schedulesLimit: Int!) {\n  resourceMetadata(rid: $rid) {\n    ...WarningsResourceMetadata\n    _id\n  }\n  functionsV2(\n    pageSize: $functionsLimit\n    filter: {clauses: [{artifactRepository: $rid}]}\n  ) {\n    ...WarningsFunctionsPage\n  }\n  targetLocation: resourceMetadata(rid: $targetLocationRid) {\n    ...LocationMetadata\n    _id\n  }\n  schedules(\n    filter: {buildDatasets: [{datasetRid: $rid, branchName: "master"}]}\n    pageSize: $schedulesLimit\n  ) {\n    ...WarningsSchedulesPage\n  }\n}\nfragment WarningsResourceMetadata on ResourceMetadata {\n  ...MoveResourceWarningResourceMetadata\n  name\n  project {\n    ...ProjectResource\n    _id\n  }\n  downstreamResourcesV2(pageSize: 1) {\n    totalNumberOfResults\n  }\n  inputResources {\n    ...MoveResourceWarningResourceMetadata\n    _id\n  }\n  outputResourcesV2(pageSize: 1) {\n    totalNumberOfResults\n  }\n  _id\n}\nfragment MoveResourceWarningResourceMetadata on ResourceMetadata {\n  ...MoveWarningCardResourceMetadata\n  _id\n}\nfragment MoveWarningCardResourceMetadata on ResourceMetadata {\n  rid\n  ...ResourceListResourceMetadata\n  ...InlineResourceResourceMetadata\n  ...InlineProjectResourceMetadata\n  _id\n}\nfragment ResourceListResourceMetadata on ResourceMetadata {\n  rid\n  ...InlineResourceResourceMetadata\n  _id\n}\nfragment InlineResourceResourceMetadata on ResourceMetadata {\n  ...InlineResource\n  _id\n}\nfragment InlineResource on ResourceMetadata {\n  ...ResourceIconResource\n  ...ResourceNameResource\n  _id\n}\nfragment ResourceIconResource on ResourceMetadata {\n  rid\n  statusInfo {\n    __typename\n  }\n  trashedStatus\n  type {\n    iconName\n  }\n  _id\n}\nfragment ResourceNameResource on ResourceMetadata {\n  alias\n  name\n  openUrl\n  _id\n}\nfragment InlineProjectResourceMetadata on ResourceMetadata {\n  ...InlineResourceResourceMetadata\n  _id\n}\nfragment ProjectResource on Project {\n  rid\n  metadata {\n    name\n    ...MoveResourceWarningResourceMetadata\n    ...PermissionsDiffProjectMetadata\n    _id\n  }\n  _id\n}\nfragment PermissionsDiffProjectMetadata on ResourceMetadata {\n  ...RolesDiffProjectMetadata\n  ...ClassificationsDiffProjectMetadata\n  ...OrganizationsDiffProjectMetadata\n  ...MarkingsDiffProjectMetadata\n  ...DefaultRolesDiffProjectMetadata\n  ...ProjectDiffProjectMetadata\n  _id\n}\nfragment RolesDiffProjectMetadata on ResourceMetadata {\n  effectiveRoleGrants {\n    ...RoleDiffRoleGrant\n    _id\n  }\n  _id\n}\nfragment RoleDiffRoleGrant on ResourceRoleGrant {\n  principal {\n    id\n    displayName\n    _id\n    ...RoleDiffPrincipal\n  }\n  roles {\n    id\n    ...PrincipalRolesSelectorRole\n    _id\n  }\n  _id\n}\nfragment RoleDiffPrincipal on Principal {\n  id\n  displayName\n  ...PrincipalRolesSelectorPrincipal\n  _id\n}\nfragment PrincipalRolesSelectorPrincipal on Principal {\n  ...DiffUtilPrincipal\n  ...PrincipalRowPrincipal\n  _id\n}\nfragment DiffUtilPrincipal on Principal {\n  id\n  _id\n}\nfragment PrincipalRowPrincipal on Principal {\n  ...PrincipalItemPrincipal\n  ... on Group {\n    name\n  }\n  ... on User {\n    username\n  }\n  _id\n}\nfragment PrincipalItemPrincipal on Principal {\n  ...PrincipalAnchorPrincipal\n  ... on Group {\n    name\n    permissions {\n      currentUserMembership {\n        expiration\n      }\n      _id\n    }\n  }\n  ... on User {\n    permissions {\n      isCurrentUser\n    }\n  }\n  _id\n}\nfragment PrincipalAnchorPrincipal on Principal {\n  id\n  ... on Group {\n    name\n  }\n  ... on User {\n    fullName\n    username\n  }\n  _id\n}\nfragment PrincipalRolesSelectorRole on Role {\n  ...PrincipalRowRole\n  operations {\n    id\n  }\n  _id\n}\nfragment PrincipalRowRole on Role {\n  ...RolesSelectRole\n  id\n  _id\n}\nfragment RolesSelectRole on Role {\n  description\n  id\n  name\n  operationCount\n  _id\n}\nfragment ClassificationsDiffProjectMetadata on ResourceMetadata {\n  project {\n    classificationConstraint {\n      banner {\n        portionString\n        _id\n      }\n    }\n    _id\n  }\n  _id\n}\nfragment OrganizationsDiffProjectMetadata on ResourceMetadata {\n  ...ResourceAndBranchMarkingsResource\n  markings {\n    marking {\n      _id\n      ... on OrganizationMarking {\n        ...MarkingsDiffViewMarking\n        organization {\n          name\n          rid\n          _id\n        }\n      }\n    }\n  }\n  _id\n}\nfragment ResourceAndBranchMarkingsResource on ResourceMetadata {\n  markings {\n    disjunctiveInheritedConjunctively\n    isDirectlyApplied\n    marking {\n      id\n      _id\n      ...ResourceAndBranchMarkingsMarking\n    }\n  }\n  _id\n}\nfragment ResourceAndBranchMarkingsMarking on MandatoryControl {\n  id\n  _id\n}\nfragment MarkingsDiffViewMarking on MandatoryControl {\n  ...MarkingListMarking\n  _id\n}\nfragment MarkingListMarking on MandatoryControl {\n  ...MarkingListItemMarking\n  _id\n}\nfragment MarkingListItemMarking on MandatoryControl {\n  id\n  ... on Marking {\n    ...Marking\n  }\n  ... on OrganizationMarking {\n    ...OrganizationMarking\n  }\n  _id\n}\nfragment Marking on Marking {\n  id\n  _id\n}\nfragment OrganizationMarking on OrganizationMarking {\n  description\n  id\n  name\n  permissions {\n    isMember\n  }\n  _id\n}\nfragment MarkingsDiffProjectMetadata on ResourceMetadata {\n  ...ResourceAndBranchMarkingsResource\n  markings {\n    marking {\n      id\n      _id\n      name\n      ...MarkingsDiffViewMarking\n    }\n  }\n  _id\n}\nfragment DefaultRolesDiffProjectMetadata on ResourceMetadata {\n  everyoneRoles {\n    ...RoleWithOverflowRole\n    roleSet {\n      id\n      ...RoleSetComponentRoleSet\n      _id\n    }\n    _id\n  }\n  _id\n}\nfragment RoleWithOverflowRole on Role {\n  description\n  id\n  name\n  operationCount\n  _id\n}\nfragment RoleSetComponentRoleSet on RoleSet {\n  name\n  description\n  organization {\n    ...Organization\n    _id\n  }\n  _id\n}\nfragment Organization on Organization {\n  marking {\n    ...OrganizationMarking\n    _id\n  }\n  _id\n}\nfragment ProjectDiffProjectMetadata on ResourceMetadata {\n  ...Resource\n  _id\n}\nfragment Resource on ResourceMetadata {\n  ...ResourceIconResource\n  ...ResourceNameResource\n  ...ResourcePathResource\n  ...EssentialAnnotationsResource\n  _id\n}\nfragment ResourcePathResource on ResourceMetadata {\n  ...PathSegmentResource\n  ancestors {\n    name\n    rid\n    _id\n    ... on ResourceMetadata {\n      ...PathSegmentResource\n    }\n  }\n  path\n  _id\n}\nfragment PathSegmentResource on ResourceMetadata {\n  name\n  openUrl\n  permissions {\n    canOpenLink\n    _id\n  }\n  rid\n  _id\n}\nfragment EssentialAnnotationsResource on ResourceMetadata {\n  ...TrashedOrDeprecatedTagResource\n  autosaved\n  _id\n}\nfragment TrashedOrDeprecatedTagResource on ResourceMetadata {\n  ...DeprecationStatusInfo\n  rid\n  trashedStatus\n  _id\n}\nfragment DeprecationStatusInfo on ResourceMetadata {\n  statusInfo {\n    ... on DeprecatedResourceStatus {\n      deprecateBy\n      description\n      alternativeResources {\n        resource {\n          ...ResourceNameResource\n          ...ResourceIconResource\n          _id\n        }\n      }\n      contact {\n        id\n        _id\n        ...PrincipalAnchorPrincipal\n      }\n    }\n  }\n  _id\n}\nfragment WarningsFunctionsPage on FunctionSearchPage {\n  values {\n    ...MoveResourceWarningFunctionMetadata\n    _id\n  }\n  totalNumberOfResults\n}\nfragment MoveResourceWarningFunctionMetadata on Function {\n  ...MoveWarningCardFunctionMetadata\n  _id\n}\nfragment MoveWarningCardFunctionMetadata on Function {\n  rid\n  ...ResourceListFunction\n  ...InlineResourceFunction\n  _id\n}\nfragment ResourceListFunction on Function {\n  rid\n  ...InlineResourceFunction\n  _id\n}\nfragment InlineResourceFunction on Function {\n  displayName\n  repositoryMetadata {\n    ...ResourceIconResource\n    _id\n  }\n  _id\n}\nfragment LocationMetadata on ResourceMetadata {\n  ...MoveResourceRoleSetResourceMetadata\n  ...WarningLocationMetadata\n  _id\n}\nfragment MoveResourceRoleSetResourceMetadata on ResourceMetadata {\n  rid\n  project {\n    rid\n    metadata {\n      ...MoveResourceRoleSetMapperProjectMetadata\n      projectSettings {\n        resourceLevelRoleGrantsAllowed\n        roleSets {\n          ...MoveResourceRoleSet\n          _id\n        }\n        _id\n      }\n      _id\n    }\n    _id\n  }\n  roleGrants {\n    roles {\n      roleSet {\n        id\n        ...MoveResourceRoleSet\n        _id\n      }\n      _id\n    }\n    _id\n  }\n  _id\n}\nfragment MoveResourceRoleSetMapperProjectMetadata on ResourceMetadata {\n  ...InlineResource\n  rid\n  projectSettings {\n    resourceLevelRoleGrantsAllowed\n    _id\n  }\n  _id\n}\nfragment MoveResourceRoleSet on RoleSet {\n  ...MoveResourceRoleSetMapperRoleSet\n  _id\n}\nfragment MoveResourceRoleSetMapperRoleSet on RoleSet {\n  ...RoleSetMapperRoleSet\n  _id\n}\nfragment RoleSetMapperRoleSet on RoleSet {\n  roles {\n    ...RoleSetMapperRole\n    _id\n  }\n  ...RoleMappingRowRoleSet\n  ...RoleSetSelectorRoleSet\n  ...RoleSetComponentRoleSet\n  organization {\n    ...RoleSetSelectorOrganization\n    _id\n  }\n  _id\n}\nfragment RoleSetMapperRole on Role {\n  _id\n}\nfragment RoleMappingRowRoleSet on RoleSet {\n  roles {\n    name\n    description\n    ...RolesSelectRole\n    _id\n  }\n  _id\n}\nfragment RoleSetSelectorRoleSet on RoleSet {\n  ...RoleSetItemRoleSet\n  organization {\n    rid\n    _id\n  }\n  _id\n}\nfragment RoleSetItemRoleSet on RoleSet {\n  id\n  name\n  description\n  context\n  _id\n}\nfragment RoleSetSelectorOrganization on Organization {\n  ...RoleSetItemOrganization\n  rid\n  _id\n}\nfragment RoleSetItemOrganization on Organization {\n  ...Organization\n  _id\n}\nfragment WarningLocationMetadata on ResourceMetadata {\n  project {\n    ...ProjectResource\n    _id\n  }\n  _id\n}\nfragment WarningsSchedulesPage on ScheduleSearchPage {\n  values {\n    ...MoveResourceWarningScheduleMetadata\n    _id\n  }\n  totalNumberOfResultsV2\n}\nfragment MoveResourceWarningScheduleMetadata on Schedule {\n  ...MoveWarningCardScheduleMetadata\n  latestVersion {\n    projectRids\n    tokenMode\n    _id\n  }\n  _id\n}\nfragment MoveWarningCardScheduleMetadata on Schedule {\n  rid\n  ...ResourceListSchedule\n  ...InlineResourceSchedule\n  _id\n}\nfragment ResourceListSchedule on Schedule {\n  rid\n  ...InlineResourceSchedule\n  _id\n}\nfragment InlineResourceSchedule on Schedule {\n  rid\n  name\n  _id\n}',
	SearchProjectMarketplaceInstallations:
		'query SearchProjectMarketplaceInstallations($projectRid: RID!, $pageSize: Int!) {\n  searchResources(\n    filter: {indexFields: [FILE], inProjects: [$projectRid], servicesAndTypes: {service: "marketplace", type: "block-set-installation"}}\n    pageSize: $pageSize\n  ) {\n    results {\n      resource {\n        marketplaceInstallation {\n          ...ProjectMarketplaceInstallationDetails\n          _id\n        }\n        _id\n      }\n    }\n  }\n}',
});

const queryVariants: Record<string, string> = {
	"77efe7aaa3bb9b371e1f739e663be4ed05b9eacc21ec71cabb9c5c6ce3389cb9:ModelAssetBranchSelectDeploymentStatus":
		'query ModelAssetBranchSelectDeploymentStatus($modelRid: RID!) { model(modelRid: $modelRid) { branches { name directDeployment @optional { deployedApplicationV2 { branch(name: "master") { status { __typename } _id } _id } _id } _id } _id } }',
	"a31d839f059e5c46c20354894cba644d7973f9cc44b0b5ea70c7ab39fdcd8679:ModelBranchSelectionData":
		"query ModelBranchSelectionData($modelRid: RID!, $modelVersionRid: RID!) { model(modelRid: $modelRid) { defaultBranch { name versions(pageSize: 1) { values { rid modelLineage { __typename ... on FoundryProducedModel { trainingCode { __typename ... on FoundryModelTrainingCode_StemmaRepository { stemmaFile { repository { rid _id } _id } } ... on FoundryModelTrainingCode_ModelStudio { configVersionV2 @optional { modelStudio { rid _id } _id } } } } } _id } } _id } branches { name versions(pageSize: 1) { values { rid _id } } _id } selectedVersionInfo: version(versionRid: $modelVersionRid) { branch { name _id } modelLineage { __typename ... on FoundryProducedModel { trainingCode { __typename } } } _id } _id } }",
	"6e6e2e1a95911b735929d789fbca3f457598c57332de2b9c6bb8d41550749279:ModelAssetViewAppQuery":
		"query ModelAssetViewAppQuery($modelRid: RID!, $branch: String!) { model(modelRid: $modelRid) { metadata { name _id } defaultBranch { name versions(pageSize: 1) { values { rid _id } } _id } selectedBranchInfo: branch(name: $branch) { jobSpec { permissions { canRun _id } _id } versions(pageSize: 1) { values { modelLineage { __typename } _id } } _id } branches { name _id } rid creationSource { __typename } _id } globalPermissions { canViewModelApp _id } }",
	"6e6e2e1a95911b735929d789fbca3f457598c57332de2b9c6bb8d41550749279:ModelAssetDeploymentStatusQuery":
		"query ModelAssetDeploymentStatusQuery($modelRid: RID!, $branch: String!) { model(modelRid: $modelRid) { selectedBranchInfo: branch(name: $branch) { directDeployment @optional { rid _id } _id } _id } }",
	"fdeff60abd71c55d63c6d264ffd8740666b2b3ab5e72d633dd7f3b0a9e51a440:ModelVersionQuery":
		"query ModelVersionQuery($modelRid: RID!, $modelVersionRid: RID!, $branchName: String!) {\n  model(modelRid: $modelRid) {\n    branch(name: $branchName) {\n      directDeployment @optional {\n        rid\n        _id\n      }\n      _id\n    }\n    version(versionRid: $modelVersionRid) {\n      ...DeploymentQueryPanelModelVersion\n      ...ModelUsageCardVersion\n      lmsRegistrationEligibility @optional {\n        canRegister\n      }\n      modelAdapter {\n        ... on ModelAdapter_PythonConda {\n          ...PythonCondaModelAdapter\n        }\n        ... on ModelAdapter_Java {\n          locator {\n            ... on ModelJavaLocator_ServiceInterface {\n              javaClassName\n            }\n          }\n          environment {\n            runtimeDependencies {\n              name\n            }\n          }\n        }\n      }\n      publishStatus {\n        ...VersionPublishStatus\n      }\n      versionNotes\n      modelAdapterConfig {\n        key\n        value\n      }\n      modelApi {\n        ...ModelApi\n      }\n      modelJsonApi {\n        ...ModelJsonApiFragment\n      }\n      modelLineage {\n        ... on ImportedContainerizedModelLineage {\n          containers {\n            ...Container\n          }\n        }\n      }\n      modelMiceBuildStatus {\n        ...MiceBuildStatus\n      }\n      ...SourceModelVersion\n      ...ObjectivesCardModelVersion\n      environment {\n        ...ModelEnvironment\n        ... on ModelSolvedCondaPipEnvironment {\n          pipPackages {\n            name\n            version\n          }\n          condaPackages {\n            name\n            version\n          }\n        }\n      }\n      ...ModelStateFilesVersion\n      ...ActionsMenuModelVersion\n      _id\n    }\n    _id\n  }\n}\n\nfragment DeploymentQueryPanelModelVersion on ModelVersion {\n  rid\n  modelLineage {\n    ... on FoundryProducedModel {\n      trainingCode {\n        __typename\n      }\n    }\n  }\n  modelApi {\n    ...ModelApiFragment\n  }\n  ...ModelVersionSubmissionDialogInfo\n  ...IncompatibleReasonFragment\n  _id\n}\n\nfragment ModelApiFragment on ModelApi {\n  inputs {\n    ...InputModelApi\n  }\n  outputs {\n    ...OutputModelApi\n  }\n}\n\nfragment InputModelApi on ModelApiInput {\n  name\n  required\n  type {\n    ... on ModelApiType_Parameter {\n      typeJson\n    }\n    ... on ModelApiType_Tabular {\n      ...TabularFields\n    }\n    ... on ModelApiType_Object {\n      objectType {\n        id\n        ontology {\n          rid\n          _id\n        }\n        latest {\n          apiName\n          _id\n        }\n        _id\n      }\n    }\n    ... on ModelApiType_ObjectSet {\n      objectType {\n        id\n        ontology {\n          rid\n          _id\n        }\n        latest {\n          apiName\n          _id\n        }\n        _id\n      }\n    }\n  }\n}\n\nfragment TabularFields on ModelApiType_Tabular {\n  columns {\n    name\n    required\n    typeJson\n  }\n  format\n}\n\nfragment OutputModelApi on ModelApiOutput {\n  name\n  required\n  type {\n    ... on ModelApiType_Tabular {\n      ...TabularFields\n    }\n    ... on ModelApiType_Parameter {\n      typeJson\n    }\n  }\n}\n\nfragment ModelVersionSubmissionDialogInfo on ModelVersion {\n  rid\n  model {\n    rid\n    metadata {\n      name\n      project {\n        rid\n        _id\n      }\n      _id\n    }\n    _id\n  }\n  created {\n    time\n  }\n  _id\n}\n\nfragment IncompatibleReasonFragment on ModelVersion {\n  modelLineage {\n    ... on FoundryProducedModel {\n      trainingCode {\n        __typename\n      }\n    }\n  }\n  modelMiceBuildStatus {\n    ...UnsupportedCause\n  }\n  _id\n}\n\nfragment UnsupportedCause on ModelMiceBuildStatus_Unsupported {\n  cause\n}\n\nfragment ModelUsageCardVersion on ModelVersion {\n  rid\n  model {\n    metadata {\n      project {\n        usageAccountEnrollment {\n          rid\n          _id\n        }\n        _id\n      }\n      _id\n    }\n    _id\n  }\n  isMiceCompatible\n  lmsRegistrationEligibility @optional {\n    canRegister\n  }\n  modelApi {\n    ...ModelApiFragment\n  }\n  ...BatchContentModelVersionFragment\n  _id\n}\n\nfragment BatchContentModelVersionFragment on ModelVersion {\n  rid\n  isMiceCompatible\n  modelApi {\n    ...ModelApiFragment\n  }\n  model {\n    metadata {\n      parent {\n        resource {\n          _id\n          ... on Folder {\n            rid\n          }\n        }\n        _id\n      }\n      project {\n        rid\n        _id\n      }\n      _id\n    }\n    _id\n  }\n  _id\n}\n\nfragment PythonCondaModelAdapter on ModelAdapter_PythonConda {\n  environment {\n    condaPackageDependencies {\n      repository {\n        rid\n        _id\n      }\n      version {\n        ... on ModelCondaPackageDependencyVersion_Exact {\n          version\n          buildString\n        }\n        ... on ModelCondaPackageDependencyVersion_Range {\n          maxVersion\n          minVersion\n        }\n      }\n      packageName\n    }\n  }\n  locator {\n    module\n    name\n  }\n}\n\nfragment VersionPublishStatus on ModelVersionPublishStatus {\n  ... on ModelVersionPublishStatus_Failed {\n    message\n  }\n}\n\nfragment ModelApi on ModelApi {\n  ...ModelApiFragment\n}\n\nfragment ModelJsonApiFragment on ModelJsonApi {\n  inputs {\n    ...ModelJsonApiField\n  }\n  outputs {\n    ...ModelJsonApiField\n  }\n}\n\nfragment ModelJsonApiField on ModelJsonApiField {\n  name\n  type\n}\n\nfragment Container on ImportedModelContainer {\n  name\n  arguments\n  ports\n  image {\n    name\n    referenceType\n    referenceValue\n  }\n  compute {\n    cpu\n    gpu {\n      count\n      type\n    }\n    memoryInByte\n  }\n  commands\n  env {\n    name\n    value\n  }\n  telemetryEnabled\n}\n\nfragment MiceBuildStatus on ModelMiceBuildStatus {\n  ... on ModelMiceBuildStatus_Unsupported {\n    ...UnsupportedModelMiceBuildStatus\n  }\n}\n\nfragment UnsupportedModelMiceBuildStatus on ModelMiceBuildStatus_Unsupported {\n  cause\n}\n\nfragment SourceModelVersion on ModelVersion {\n  rid\n  modelLineage {\n    ... on ExternalModel {\n      baseUrl\n      connectionConfiguration {\n        key\n        value\n      }\n      credentialEgressConfig {\n        credential {\n          secretNames\n          rid\n          _id\n        }\n        egressPolicy {\n          rid\n          address {\n            port\n            portRangeEnd\n            address\n          }\n          _id\n        }\n      }\n      id\n      modelType\n    }\n    ... on FoundryProducedModel {\n      catalogDatasetInputs {\n        rid\n        _id\n      }\n      executionMetadata {\n        ... on BuildExecutionMetadata {\n          run {\n            jobReport {\n              build {\n                rid\n                _id\n              }\n              _id\n            }\n            _id\n          }\n        }\n      }\n      modelVersionInputs {\n        rid\n        model {\n          rid\n          _id\n        }\n        created {\n          time\n        }\n        branch {\n          name\n          _id\n        }\n        _id\n      }\n      trainingCode {\n        ... on FoundryModelTrainingCode_CodeWorkspace {\n          workspace {\n            rid\n            _id\n          }\n        }\n        ... on FoundryModelTrainingCode_StemmaRepository {\n          stemmaFile {\n            path\n            commit {\n              hash\n              _id\n            }\n            repository {\n              rid\n              _id\n            }\n            _id\n          }\n        }\n        ... on FoundryModelTrainingCode_ModelStudio {\n          configVersion {\n            modelStudio {\n              rid\n              _id\n            }\n            _id\n          }\n        }\n      }\n    }\n    ... on ImportedContainerizedModelLineage {\n      containers {\n        name\n        arguments\n        ports\n        image {\n          name\n          referenceType\n          referenceValue\n        }\n      }\n    }\n    ... on ImportedOpenSourceModel {\n      name\n      sourceUrl\n    }\n    ... on PromotedModelVersionLineage {\n      sourceModelVersion {\n        rid\n        model {\n          metadata {\n            rid\n            _id\n          }\n          _id\n        }\n        _id\n      }\n    }\n  }\n  _id\n}\n\nfragment ObjectivesCardModelVersion on ModelVersion {\n  ...ModelVersionSubmissionDialogInfo\n  submissions {\n    ...Submission\n    _id\n  }\n  _id\n}\n\nfragment Submission on ModelingObjectiveSubmission {\n  rid\n  name\n  created {\n    time\n    user {\n      id\n      _id\n    }\n  }\n  objective {\n    rid\n    _id\n  }\n  _id\n}\n\nfragment ModelEnvironment on ModelEnvironment {\n  ... on ModelSolvedCondaPipEnvironment {\n    adapterLibrary {\n      repositoryRid\n      version\n      name\n    }\n  }\n}\n\nfragment ModelStateFilesVersion on ModelVersion {\n  rid\n  modelStateFilesMetadata {\n    path\n    size\n  }\n  modelMiceDockerWeightsLayerLocators {\n    digest\n  }\n  model {\n    rid\n    _id\n  }\n  _id\n}\n\nfragment ActionsMenuModelVersion on ModelVersion {\n  modelLineage {\n    ... on FoundryProducedModel {\n      trainingCode {\n        __typename\n      }\n    }\n  }\n  environment {\n    ... on ModelSolvedCondaPipEnvironment {\n      adapterLibrary {\n        version\n      }\n      ...SolvedModelEnvironment\n    }\n  }\n  latestRegisteredModelAdapter {\n    version\n    _id\n  }\n  ...AdapterUpdateModelVersion\n  _id\n}\n\nfragment SolvedModelEnvironment on ModelSolvedCondaPipEnvironment {\n  condaConstraints {\n    name\n  }\n  condaPackages {\n    name\n    version\n    buildString\n  }\n  pipConstraints {\n    name\n  }\n  pipPackages {\n    name\n    version\n  }\n}\n\nfragment AdapterUpdateModelVersion on ModelVersion {\n  rid\n  created {\n    time\n  }\n  model {\n    rid\n    _id\n  }\n  versionNotes\n  modelAdapterConfig {\n    key\n    value\n  }\n  latestRegisteredModelAdapter {\n    displayName\n    version\n    branchName\n    baseAdapter {\n      ... on ModelAdapter_PythonConda {\n        locator {\n          module\n          name\n        }\n        environment {\n          condaPackageDependencies {\n            packageName\n            version {\n              ...CondaVersion\n            }\n            repository {\n              rid\n              _id\n            }\n          }\n        }\n      }\n    }\n    _id\n  }\n  environment {\n    ... on ModelSolvedCondaPipEnvironment {\n      adapterLibrary {\n        repositoryRid\n        version\n      }\n    }\n  }\n  _id\n}\n\nfragment CondaVersion on ModelCondaPackageDependencyVersion {\n  ... on ModelCondaPackageDependencyVersion_Exact {\n    buildString\n    version\n  }\n  ... on ModelCondaPackageDependencyVersion_Range {\n    minVersion\n    maxVersion\n  }\n  ... on ModelCondaPackageDependencyVersion_Automatic {\n    __typename\n  }\n}",
	"625ee359009a1ce8712a2a120e3376b8d9293affe3f5544700f3b35960496eef:GetArtifactImages":
		"query GetArtifactImages($rid: RID!) {\n  artifactsRepository(repositoryRid: $rid) {\n    _id\n    packagesByName(layout: DOCKER) {\n      _id\n      ... on DockerPackage {\n        name\n        artifactsV2(namespace: \"RELEASE\", pageSize: 50) {\n          values {\n            tag\n            os\n            architecture\n            _id\n          }\n        }\n        ...DockerImage\n      }\n    }\n  }\n}\nfragment DockerImage on DockerPackage {\n  name\n  artifactsV2(namespace: \"RELEASE\", pageSize: 50) {\n    values {\n      createdAt\n      tag\n      os\n      architecture\n      _id\n    }\n  }\n  _id\n}",
	"0a3d199728721ccf32780d23392b074d8e49e3571ae9a21c06fbc26a5a93deae:ModelSelectorQuery":
		"query ModelSelectorQuery($analysisRid: RID!) { languageModels(filter: {status: USABLE}) @optional { rid apiName inputSpec { __typename } isImported(intoProjectOfResource: $analysisRid) _id } }",
	...aipQueries,
	...agentStudioQueries,
	...aipAnalystQueries,
	...mcpHubQueries,
	...foundryRulesQueries,
	"37f43a057e05dc2cf0477680cf2a9783b99011a2a8f405de682e83ca06204a30:UseModelQuery":
		manifest.UseModelQuery,
	...notepadQueries,
	...insightQueries,
	"c60caa0fa2c19bdea1e5129e630df82074761d574ea70aebe4bb69126ff050ec:SearchProjectMarketplaceInstallations":
		'query SearchProjectMarketplaceInstallations($projectRid: RID!, $pageSize: Int!) {\n  searchResources(\n    filter: {indexFields: [FILE], inProjects: [$projectRid], servicesAndTypes: {service: "marketplace", type: "block-set-installation"}}\n    pageSize: $pageSize\n  ) {\n    results {\n      resource {\n        marketplaceInstallation {\n          ...ProjectMarketplaceInstallationDetails\n          _id\n        }\n        _id\n      }\n    }\n  }\n}',
	"74c4aa237ad577fe846c469403c52fd0c15921e1a61b5584ee5cf91b448aa043:JobStatusQuery":
		"query JobStatusQuery($installationJobRid: RID!) {\n  marketplaceInstallationJob(installJobRid: $installationJobRid) {\n    statusV2 {\n      ...AsyncJobStatusFragment\n      ...JobUtilStatusFragment\n    }\n    _id\n  }\n}",
	"08fd50b9e712a93c05ecdc52e3be097f512faeeb5cd64dff9c7fbbf34294506f:SplashTableQuery":
		logicSplashQuery,
	"a525346f16dc763166a693a32e0e5447e6fe6545f385838c6bc9793bf39a65a7:ObjectTypeIconQuery":
		"query ObjectTypeIconQuery($objectTypeId: String!, $branchIdentifier: GlobalBranchIdentifierInput!) {\n  defaultOrGlobalBranch(identifier: $branchIdentifier) {\n    _id\n    objectType(identifier: {id: $objectTypeId}) {\n      latest {\n        ...ObjectSetIconObjectTypeVersion\n        _id\n      }\n      _id\n    }\n  }\n}",
	"397c0a316dba9231cf64b16541dac7f9e6babe19eef3933836917a233baadd16:ObjectSetObjectsQuery":
		manifest.ObjectSetObjectsQuery.replace(
			"...ObjectPageFragment",
			"nextPageToken totalNumberOfResults values { ...ObjectCard_ObjectFragment properties(selection: $selectedObjectProperties) { propertyV2 { latest { objectTypeProperty { rid _id } _id } _id } value { ...ObjectPropertyValueFragment } ...ObjectPropertyWithTitle_ObjectPropertyFragment } _id }",
		),
	"d755a9fd5b120b8c72be91db01e12acd2a7f0c7aa2e65b1287760fa32c9aee19:BranchSelectTotalNumberOfOntologyBranchesQuery":
		'query BranchSelectTotalNumberOfOntologyBranchesQuery($ontologyRid: RID!) {\n  approvalRequests(\n    filter: {status: [DRAFT, PENDING_APPROVAL, APPROVED, INITIALIZING], taskTypes: ["ontology-metadata:approvals"], ontologyRids: [$ontologyRid]}\n    pageSize: 1\n  ) {\n    totalNumberOfResults\n  }\n}',
	"b739e6b0daf5914dfa1bfcbf9205439a02766f114e323a1030db140b7331a6e1:RecentlyModifiedObjectTypesQueryOnDefault":
		"query RecentlyModifiedObjectTypesQueryOnDefault($ontologyRid: RID!, $pageSize: Int!) {\n  ontology(rid: $ontologyRid) {\n    defaultBranch {\n      ...OntologyBranch\n      _id\n    }\n    _id\n  }\n}\nfragment OntologyBranch on OntologyBranch {\n  history(pageSize: $pageSize) {\n    values {\n      summary {\n        affectedObjectTypes {\n          createdObjectTypes {\n            ...ObjectTypeVersion\n            _id\n          }\n          updatedObjectTypes {\n            ...ObjectTypeVersion\n            _id\n          }\n        }\n      }\n      _id\n    }\n  }\n  _id\n}\nfragment ObjectTypeVersion on ObjectTypeVersion {\n  objectType {\n    rid\n    _id\n  }\n  _id\n}",
	"c5c8eead94b2ba52999b63c83610ff18155ef4e2382454de56b81b4a08f7f9d2:SearchAllFunctionsQuery":
		"query SearchAllFunctionsQuery($filter: FunctionSearchFilterV2!) {\n  functionsV2(pageSize: 1, filter: $filter) {\n    totalNumberOfResults\n  }\n}",
	"53825ee20e17bb54b7281874df5264b466b06b516546e4210502e607d0f66220:ResourceMainBranchProtectionQuery":
		"query ResourceMainBranchProtectionQuery($rid: RID!) {\n  resourceMetadata(rid: $rid) {\n    isProtected\n    _id\n  }\n}",
	"d1f95a9bc4159800bfa6800679b71b448176c107219aa4613b50e551f024428d:DataConnectionSourceQuery":
		"query DataConnectionSourceQuery($pipelineRid: RID!) { resourceMetadata(rid: $pipelineRid) { projectRid _id } }",
	"0c993082b2cc0a91d9ad94e15db421d2d5e748e402be9b026da7b1481a6d592c:GetObjectTypeDependents":
		"query GetObjectTypeDependents($rid: RID!) {\n  objectTypeV2(identifier: {rid: $rid}) {\n    dependents(dependentTypes: [WORKSHOP]) {\n      values {\n        ...WorkshopModuleResourceMetadata\n        _id\n      }\n    }\n    _id\n  }\n}",
	"12ffbe57b15d2e228946f1f0cdbebae4c098773dc626638e533719551214612a:GetObjectTypeDependents":
		"query GetObjectTypeDependents($rid: RID!) {\n  objectTypeV2(identifier: {rid: $rid}) {\n    dependents(dependentTypes: [WORKSHOP]) {\n      values {\n        ...InlineResource\n        ...WorkshopModuleResourceMetadata\n        _id\n      }\n    }\n    _id\n  }\n}",
	"03e0cbaf8a8fdb061d4fe72fe402cfe2c87fbadd6fdd3ce7ccd09f9e0dd3ecd1:UseCompassSearchQuery":
		"query UseCompassSearchQuery($query: String, $indexFields: [CompassIndexField!]!, $types: [ResourceType!], $notTypes: [ResourceType!], $isEndorsed: Boolean, $servicesAndTypes: [ServiceAndTypeInput!], $createdByUserIds: [String!], $tags: [[RID!]!], $inPaths: [String!], $notInPaths: [String!], $inProjects: [RID!], $inCollections: [String!], $inSpaces: [RID!], $columnNames: [String!], $createdAt: [ResourceSearchDateTimeRange!], $lastModifiedAt: [ResourceSearchDateTimeRange!], $trashedStatus: [TrashedStatus!] = [NOT_TRASHED], $pageSize: Int!, $pageToken: String, $sort: ResourceSearchSort) {\n  searchResources(\n    filter: {types: $types, notTypes: $notTypes, text: $query, indexFields: $indexFields, isEndorsed: $isEndorsed, trashedStatus: $trashedStatus, servicesAndTypes: $servicesAndTypes, createdByUserIds: $createdByUserIds, taggedWith: $tags, inPaths: $inPaths, notInPaths: $notInPaths, inProjects: $inProjects, inCollections: $inCollections, inNamespaces: $inSpaces, columnNames: $columnNames, createdAt: $createdAt, lastModifiedAt: $lastModifiedAt}\n    sort: $sort\n    pageSize: $pageSize\n    pageToken: $pageToken\n  ) {\n    results {\n      ...UseCompassSearchResult\n    }\n    nextPageToken\n  }\n}",
	"479d08e577c1a94c38e1d5061064268f21aec8531d1c21358bb00d3c82e850a0:SelectedObjectQuery":
		"query SelectedObjectQuery($objectRid: RID!, $branchIdentifier: GlobalBranchIdentifierInput!) {\n  defaultOrGlobalBranch(identifier: $branchIdentifier) {\n    _id\n    object(rid: $objectRid) {\n      ...ObjectSearchResultFragment\n      _id\n    }\n  }\n}",
	"1ee587302e3037d488d910445cfeaf2791dcc73c7a6de71d0328d4784d9dfde4:ObjectsQuery":
		"query ObjectsQuery($objectTypeIdentifier: ObjectTypeIdentifier!, $globalBranchIdentifier: GlobalBranchIdentifierInput!, $pageToken: String, $pageSize: Int!, $owningRid: RID!, $searchTerm: String) {\n  defaultOrGlobalBranch(identifier: $globalBranchIdentifier) {\n    _id\n    objectType(identifier: $objectTypeIdentifier) {\n      ...ObjectsPageFragment\n      _id\n    }\n  }\n}",
	"d2147c614e4ecacc8d6926ed382e90e3c685ac28fe9fc396088392a048fc4ae1:ObjectTypesQuery":
		"query ObjectTypesQuery($pageSize: Int!, $ontologyRids: [RID!], $filter: ObjectTypeFilter, $fuzzy: Boolean!, $ordering: ObjectTypeResultOrdering, $pageToken: String) {\n  objectTypesV2(\n    pageSize: $pageSize\n    ontologyRids: $ontologyRids\n    ordering: $ordering\n    pageToken: $pageToken\n    filter: $filter\n    fuzzy: $fuzzy\n  ) {\n    values {\n      ...ObjectTypesRow\n      _id\n    }\n    totalNumberOfResults\n    nextPageToken\n  }\n}",
	"c9369faff680556b7e04916f8921c13468ffcc6efb8373c8d7b1d8e7279a7b4f:SourceInformationQuery":
		"query SourceInformationQuery($sourceRid: RID!) {\n  source(rid: $sourceRid) {\n    rid\n    name\n    type\n    metadata {\n      parent {\n        path\n        rid\n        _id\n      }\n      _id\n    }\n    sourceConfig\n    _id\n  }\n}",
	"6b27d2709d1bcab4f77d7ac48c2f625f9faf1e08cbb9b49c5839b08f338f2b9e:SplashTableQuery":
		"query SplashTableQuery($filter: ResourceSearchFilterV2!) {\n  recents(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH]}, limit: 30) {\n    ...LastViewedRecentWithTimestamp\n    recent {\n      ...CreatorColumnResourceMetadadata\n      ...LastEditedByColumnResourceMetadadata\n      ...LastModifiedColumnResourceMetadata\n      ...ResourceColumnResourceMetadata\n      resource {\n        _id\n        ... on AipAssistWalkthrough {\n          ...WalkthroughCardFragment\n          userMetric {\n            ...WalkthroughMetricFragment\n            _id\n          }\n          permissions {\n            canEdit\n          }\n          published\n        }\n      }\n      openUrl\n      _id\n    }\n  }\n  favorites(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH], types: [RESOURCE]}) {\n    ...CreatorColumnResourceMetadadata\n    ...LastEditedByColumnResourceMetadadata\n    ...LastModifiedColumnResourceMetadata\n    ...ResourceColumnResourceMetadata\n    resource {\n      _id\n      ... on AipAssistWalkthrough {\n        ...WalkthroughCardFragment\n        userMetric {\n          ...WalkthroughMetricFragment\n          _id\n        }\n        permissions {\n          canEdit\n        }\n        published\n      }\n    }\n    openUrl\n    _id\n  }\n  searchResourcesV2(\n    filter: $filter\n    pageSize: 30\n    sort: {direction: DESCENDING, field: LAST_MODIFIED}\n  ) {\n    results {\n      resource {\n        ...CreatorColumnResourceMetadadata\n        ...LastEditedByColumnResourceMetadadata\n        ...LastModifiedColumnResourceMetadata\n        ...ResourceColumnResourceMetadata\n        resource {\n          _id\n          ... on AipAssistWalkthrough {\n            ...WalkthroughCardFragment\n            userMetric {\n              ...WalkthroughMetricFragment\n              _id\n            }\n            permissions {\n              canEdit\n            }\n            published\n          }\n        }\n        openUrl\n        _id\n      }\n    }\n  }\n}",
	"b71a2a639bd3243c63b2a9f37251dc5c2c24042f65ce91929ac8cb7a72d96936:SelectWalkthroughsQuery":
		"query SelectWalkthroughsQuery($filter: ResourceSearchFilterV2!) {\n  favorites(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH], types: [RESOURCE]}) {\n    ... on ResourceMetadata {\n      ...ResourceColumnResourceMetadata\n      resource {\n        _id\n        ... on AipAssistWalkthrough {\n          ...WalkthroughCardFragment\n          userMetric {\n            ...WalkthroughMetricFragment\n            _id\n          }\n        }\n      }\n      _id\n    }\n  }\n  recents(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH]}) {\n    recent {\n      ... on ResourceMetadata {\n        ...ResourceColumnResourceMetadata\n        resource {\n          _id\n          ... on AipAssistWalkthrough {\n            ...WalkthroughCardFragment\n            userMetric {\n              ...WalkthroughMetricFragment\n              _id\n            }\n          }\n        }\n        _id\n      }\n    }\n  }\n  searchResourcesV2(\n    filter: $filter\n    pageSize: 30\n    sort: {direction: DESCENDING, field: LAST_MODIFIED}\n  ) {\n    results {\n      resource {\n        ...ResourceColumnResourceMetadata\n        resource {\n          _id\n          ... on AipAssistWalkthrough {\n            ...WalkthroughCardFragment\n            userMetric {\n              ...WalkthroughMetricFragment\n              _id\n            }\n          }\n        }\n        _id\n      }\n    }\n  }\n}",
	"b71a2a639bd3243c63b2a9f37251dc5c2c24042f65ce91929ac8cb7a72d96936:SelectWalkthroughsForAppQuery":
		"query SelectWalkthroughsForAppQuery($appRid: RID!) {\n  workspaceApplication(rid: $appRid) {\n    aipAssistWalkthroughs @optional {\n      ...WalkthroughCardFragment\n      userMetric {\n        ...WalkthroughMetricFragment\n        _id\n      }\n      _id\n    }\n    _id\n  }\n}",
	"b71a2a639bd3243c63b2a9f37251dc5c2c24042f65ce91929ac8cb7a72d96936:SelectWalkthroughsForResourceQuery":
		"query SelectWalkthroughsForResourceQuery($resourceRid: RID!) {\n  resourceMetadata(rid: $resourceRid) {\n    ...ResourceColumnResourceMetadata\n    aipAssistWalkthroughs @optional {\n      ...WalkthroughCardFragment\n      userMetric {\n        ...WalkthroughMetricFragment\n        _id\n      }\n      _id\n    }\n    _id\n  }\n}",
	"b7f613a5be1e25a4d22da751570029161c65173e4edab2a9ff128b46941269b5:SearchQuery":
		'query SearchQuery($filter: ThirdPartyApplicationFilter, $pageToken: String, $sort: ThirdPartyApplicationSearchSort, $branch: GlobalBranchIdentifier!) {\n  searchThirdPartyApplications(\n    pageSize: 10\n    pageToken: $pageToken\n    filter: $filter\n    sort: $sort\n  ) {\n    values {\n      metadata {\n        created {\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        modified {\n          time\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        ...ResourceColumnResourceMetadata\n        ...ResourceMarkingBadgesResource\n        namespace {\n          metadata {\n            ...Resource\n            _id\n          }\n          _id\n        }\n        openUrl\n        marketplaceInstallation {\n          rid\n          _id\n        }\n        description\n        project {\n          type\n          _id\n        }\n        _id\n      }\n      latestVersionV3(branchIdentifier: $branch) {\n        created {\n          time\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        logoUri\n        _id\n      }\n      firstVersion: versionV2(\n        version: {version: 1, branch: {type: "default", default: {}}}\n      ) {\n        created {\n          time\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        _id\n      }\n      _id\n    }\n    nextPageToken\n    totalNumberOfResults\n  }\n}',
	"b7f613a5be1e25a4d22da751570029161c65173e4edab2a9ff128b46941269b5:RecentsAndFavoritesQuery":
		'query RecentsAndFavoritesQuery($branch: GlobalBranchIdentifier!) {\n  recents(\n    filter: {resourceTypes: [THIRD_PARTY_APPLICATION], types: [RESOURCE]}\n    limit: 10\n  ) {\n    viewedAt\n    recent {\n      ... on ResourceMetadata {\n        created {\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        modified {\n          time\n          user {\n            id\n            username\n            fullName\n            displayName\n            _id\n          }\n        }\n        ...ResourceColumnResourceMetadata\n        ...ResourceMarkingBadgesResource\n        namespace {\n          metadata {\n            ...Resource\n            _id\n          }\n          _id\n        }\n        openUrl\n        marketplaceInstallation {\n          rid\n          _id\n        }\n        description\n        resource {\n          _id\n          ... on ThirdPartyApplication {\n            latestVersionV3(branchIdentifier: $branch) {\n              created {\n                time\n                user {\n                  id\n                  username\n                  fullName\n                  displayName\n                  _id\n                }\n              }\n              logoUri\n              _id\n            }\n            firstVersion: versionV2(\n              version: {version: 1, branch: {type: "default", default: {}}}\n            ) {\n              created {\n                time\n                user {\n                  id\n                  username\n                  fullName\n                  displayName\n                  _id\n                }\n              }\n              _id\n            }\n            metadata {\n              project {\n                type\n                _id\n              }\n              _id\n            }\n            _id\n          }\n        }\n        _id\n      }\n    }\n  }\n  favorites(filter: {resourceTypes: [THIRD_PARTY_APPLICATION], types: [RESOURCE]}) {\n    ... on ResourceMetadata {\n      created {\n        user {\n          id\n          username\n          fullName\n          displayName\n          _id\n        }\n      }\n      modified {\n        time\n        user {\n          id\n          username\n          fullName\n          displayName\n          _id\n        }\n      }\n      ...ResourceColumnResourceMetadata\n      ...ResourceMarkingBadgesResource\n      namespace {\n        metadata {\n          ...Resource\n          _id\n        }\n        _id\n      }\n      openUrl\n      marketplaceInstallation {\n        rid\n        _id\n      }\n      description\n      resource {\n        _id\n        ... on ThirdPartyApplication {\n          latestVersionV3(branchIdentifier: $branch) {\n            created {\n              time\n              user {\n                id\n                username\n                fullName\n                displayName\n                _id\n              }\n            }\n            logoUri\n            _id\n          }\n          firstVersion: versionV2(\n            version: {version: 1, branch: {type: "default", default: {}}}\n          ) {\n            created {\n              time\n              user {\n                id\n                username\n                fullName\n                displayName\n                _id\n              }\n            }\n            _id\n          }\n          metadata {\n            project {\n              type\n              _id\n            }\n            _id\n          }\n          _id\n        }\n      }\n      _id\n    }\n  }\n}',
};

import {
	monitorResourceMetadata,
	objectSetMonitorEntity,
	objectSetMonitorLatestEvents,
} from "../lib/automate-graphql";
import {
	completeField,
	explicitNull,
	type Field,
	fieldArguments,
	fieldIncluded,
	operationFields,
	operationVariables,
	scopeSynthIds,
	selectionFields,
	skipSynthesizedField,
	synthesizeField,
} from "../lib/gql-synth";
import { lazyFields } from "../lib/lazy-fields";
import { userSnapshot } from "../lib/accounts";

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

const resolveDeep = (value: unknown): unknown => {
	if (value instanceof Promise) return value.then(resolveDeep);
	if (Array.isArray(value)) {
		const items = value.map(resolveDeep);
		return items.some((item) => item instanceof Promise)
			? Promise.all(items)
			: items;
	}
	if (!isPlainObject(value)) return value;
	const out: Record<string, unknown> = {};
	const pending: Promise<void>[] = [];
	for (const [key, child] of Object.entries(value)) {
		const resolved = resolveDeep(child);
		out[key] = resolved;
		if (resolved instanceof Promise)
			pending.push(
				resolved.then((settled) => {
					out[key] = settled;
				}),
			);
	}
	return pending.length ? Promise.all(pending).then(() => out) : out;
};

const prefix = "/graphql-gateway/api";

const saveTrash = kvWriter("compass", "trash", () => [...trashedRids]);

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

const user = () => {
	const current = currentUser();
	const node = {
		attributes: [],
		__typename: "User",
		id: current.id,
		firstName: current.displayName,
		fullName: current.displayName,
		displayName: current.displayName,
		email: current.email,
		realm: {
			__typename: "PrincipalRealm",
			id: "fossantir",
			name: org.name,
			_id: cid("PrincipalRealm:fossantir"),
		},
		groupsIncludingTransitive: [
			{
				__typename: "Group",
				id: EVERYONE_GROUP_ID,
				name: "Everyone",
				_id: cid(`Group:${EVERYONE_GROUP_ID}`),
			},
		],
		username: current.username,
		imageUrl: avatarUrl(current.id),
		initials: current.displayName.slice(0, 1).toUpperCase(),
		isAipEnabled: aipEnabled(),
		enabledModelFamilies: ["ANTHROPIC", "OPENAI", "GOOGLE"],
		permissions: {
			__typename: "UserPermissions",
			isCurrentUser: true,
		},
		guestOrganizations: [],
		_id: cid(`User:${current.id}`),
	};
	return lazyFields(node, { organization: () => organization() });
};

const globalBranchListItem = (branch: { rid: string; name: string }) => ({
	__typename: "GlobalBranch",
	rid: branch.rid,
	name: branch.name,
	status: "OPEN",
	datasetBranchName: branch.name,
	ontologyBranchV2: {
		__typename: "OntologyBranch",
		rid: ontology().defaultBranch.rid,
		datasourceBranchName: branch.name,
		ontology: ontology(),
		_id: cid(`OntologyBranch:${ontology().defaultBranch.rid}`),
	},
	_id: cid(`GlobalBranch:${branch.rid}`),
});

const organizationMarking = (nested: boolean): Record<string, unknown> => ({
	__typename: "OrganizationMarking",
	description: "",
	id: org.rid.split(".").pop() ?? org.rid,
	name: org.name,
	organization: {
		__typename: "Organization",
		rid: org.rid,
		name: org.name,
		_id: cid(`Organization:${org.rid}`),
		...(nested ? { marking: organizationMarking(false) } : {}),
	},
	permissions: {
		__typename: "MandatoryControlPermissions",
		isMember: true,
		canUse: true,
		canDeclassify: true,
		_id: cid(`mcp:${org.rid}`),
	},
	_id: cid(`OrganizationMarking:${org.rid}`),
});

const organization = () => ({
	__typename: "Organization",
	rid: org.rid,
	name: org.name,
	availableClients: localInboundClients().map((client) => ({
		...inboundClientGraphView(client),
		organization: { __typename: "Organization", _id: cid(`Organization:${org.rid}`), marking: organizationMarking(true) },
	})),
	frontDoorDomains: [
		{
			__typename: "EnrollmentFrontDoorDomain",
			domain: "localhost",
			subdomainCapability: {
				__typename: "EnrollmentSubdomainCapability_Supported",
				managedByControlPanel: true,
			},
			_id: cid("EnrollmentFrontDoorDomain:localhost"),
		},
	],
	aipAnalystRuntimeConfig: {
		__typename: "AipAnalystOrganizationRuntimeConfig",
		defaultSettings: {
			__typename: "AipAnalystOrganizationDefaultSettings",
			modelSettings: {
				__typename: "AipAnalystOrganizationModelSettings",
				defaultModelCategory: "BALANCED",
				modelCreatorPreferences: ["ANTHROPIC", "OPEN_SOURCE"],
			},
			objectTypeGroups: [],
			objectTypeStatuses: null,
			objectTypeVisibilities: null,
			ontology: null,
			projects: [],
		},
		requiredSettings: {
			__typename: "AipAnalystOrganizationRequiredSettings",
			watermarkOptions: null,
			watermarkOptionsV2: null,
		},
	},
	marking: organizationMarking(true),
	enrollment: {
		administratorCommunicationControls: { disallowedCommunicationChannels: [] },
		__typename: "Enrollment",
		rid: ENROLLMENT_RID,
		name: org.name,
		aipAnalystRuntimeConfig: {
			__typename: "AipAnalystEnrollmentRuntimeConfig",
			actionExecutionDisabled: false,
			actionExecutionAllowedGroupIds: [],
			fileUploadDisabled: false,
			analysisSettings: {
				__typename: "AipAnalystAnalysisSettings",
				analysisSavingDisabled: false,
			},
			exportSettingsV2: {
				__typename: "AipAnalystExportSettingsV2",
				foundryExports: {
					__typename: "AipAnalystFoundryExportSettings",
					disableFoundryExports: false,
				},
			},
		},
		customerDataStatus: { __typename: "EnrollmentCustomerDataStatus_Allowed" },
		privacySettings: {
			__typename: "EnrollmentPrivacySettings",
			generalUserFeedback: "ENABLED",
			_id: cid(`eps:${org.rid}`),
		},
		statusPageUrl: null,
		environmentDomains: [
			{
				__typename: "EnrollmentEnvironmentDomain",
				domain: "localhost",
				_id: cid("EnrollmentEnvironmentDomain:localhost"),
			},
		],
		...issueEnrollment(issuesContext),
		_id: cid(`Enrollment:${org.rid}`),
	},
	supportTypes: issueSupportTypes(issuesContext),
	permissions: {
		__typename: "OrganizationPermissions",
		canCreateOutboundApplication: true,
		canCreateThirdPartyApplications: true,
		canCreateClients: true,
		canCreateThirdPartyApplicationClient: true,
		canAllowClientCredentials: true,
		_id: cid(`OrganizationPermissions:${org.rid}`),
	},
	_id: cid(`Organization:${org.rid}`),
});

const issuesContext = {
	user: () => user() as Record<string, unknown>,
	organization: () => organization() as Record<string, unknown>,
	principal: (id: string) => principalById({ id }),
	metadata: (rid: string) => {
		const resource = byRid(rid);
		return resource ? resourceMetadata(resource) : null;
	},
	cid,
};

const emptyPage = (typename: string, listKey = "values") => ({
	__typename: typename,
	[listKey]: [],
	nextPageToken: null,
});

const mediaSetSchema = (schema: Record<string, unknown> | undefined) => {
	if (!schema) return null;
	const typename = schemaName(schema) ?? "MediaSetSchema_Untyped";
	const format = isPlainObject(schema[schema.type as string])
		? (schema[schema.type as string] as Record<string, unknown>).format
		: undefined;
	return {
		__typename: typename,
		audioFormat: format,
		documentFormat: format,
		imageFormat: format,
		spreadsheetFormat: format,
		videoFormat: format,
		emailFormat: format,
		model3dFormat: format,
		cadFormat: format,
		tiledFormat: format,
		constraints: { dicomMediaTypesToInclude: [] },
	};
};

const mediaItemNode = (item: {
	mediaItemRid: string;
	path: string;
	mimeType: string;
	createdAt: string;
	bytes: ArrayBuffer;
}) => ({
	__typename: "MediaItem",
	rid: item.mediaItemRid,
	path: item.path,
	mimeType: item.mimeType,
	logicalTimestamp: item.createdAt,
	metadata: {
		__typename: item.mimeType.startsWith("image/")
			? "MediaItemMetadata_Image"
			: item.mimeType === "message/rfc822"
				? "MediaItemMetadata_Email"
				: item.mimeType.startsWith("audio/")
					? "MediaItemMetadata_Audio"
					: item.mimeType.startsWith("video/")
						? "MediaItemMetadata_Video"
						: "MediaItemMetadata_Document",
		bytes: item.bytes.byteLength,
	},
	permissions: { __typename: "MediaItemPermissions", canDownload: true },
	_id: cid(`MediaItem:${item.mediaItemRid}`),
});

const mediaSetNode = (resource: Resource) => {
	const set = mediaSets.get(resource.rid);
	const collection = () => [...(mediaItems.get(resource.rid)?.values() ?? [])];
	const page = (args: Record<string, unknown>) => {
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(500, Math.max(1, Number(args.pageSize) || 50));
		const values = collection();
		return {
			__typename: "MediaItemPage",
			values: values.slice(offset, offset + size).map(mediaItemNode),
			nextPageToken:
				offset + size < values.length ? String(offset + size) : null,
			maybeMoreRecordsAtTimeOfResponse: offset + size < values.length,
			itemsCounted: values.length,
		};
	};
	return {
		__typename: "MediaSet",
		rid: resource.rid,
		name: resource.name,
		path: resourcePath(resource),
		defaultBranchName: set?.defaultBranchName ?? "master",
		pathPolicy: set?.pathPolicy ?? { type: "pathRequired", pathRequired: {} },
		mediaStoreConfig: { __typename: "MediaStoreConfig_Native" },
		schema: mediaSetSchema(set?.mediaSchema),
		branch: (args: Record<string, unknown>) => ({
			__typename: "MediaSetBranch",
			rid: `ri.mio.main.media-set-branch.${Buffer.from(`${resource.rid}:${args.name ?? "master"}`).toString("base64url")}`,
			name: String(args.name ?? set?.defaultBranchName ?? "master"),
			jobSpec: null,
			mediaView: {
				__typename: "MediaView",
				mediaItemPage: page,
				visiblePathsCount: collection().length,
				_id: cid(`MediaView:${resource.rid}`),
			},
			_id: cid(`MediaSetBranch:${resource.rid}:${args.name ?? "master"}`),
		}),
		mediaItem: (args: Record<string, unknown>) => {
			const item = mediaItems.get(resource.rid)?.get(String(args.rid));
			return item ? mediaItemNode(item) : null;
		},
		_id: cid(`MediaSet:${resource.rid}`),
	};
};

const gqlDataType = (dataType: Record<string, any> | undefined): unknown => {
	if (!dataType) return { __typename: "FunctionDataType_String" };
	if (dataType.type === "list")
		return {
			__typename: "FunctionDataType_List",
			elementType: gqlDataType(dataType.list?.elementsType),
		};
	const name = String(dataType.type ?? "string");
	return {
		__typename: `FunctionDataType_${name.charAt(0).toUpperCase()}${name.slice(1)}`,
	};
};

type PublishedFunction = NonNullable<ReturnType<typeof publishedFunction>>;

const versionNumbers = (version: string) =>
	version
		.split("-")[0]
		.split(".")
		.map((part) => Number(part) || 0);

const compareVersions = (a: string, b: string) => {
	const left = versionNumbers(a);
	const right = versionNumbers(b);
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const delta = (left[i] ?? 0) - (right[i] ?? 0);
		if (delta) return delta;
	}
	return Number(!a.includes("-")) - Number(!b.includes("-"));
};

const satisfiesRange = (version: string, range: string) => {
	if (!range || range === "*") return true;
	const pinned = range.replace(/^[=v]+/, "");
	if (!/[<>^~ ]/.test(pinned)) return pinned === version;
	const bounds = [...pinned.matchAll(/(>=|<=|>|<)\s*([0-9][^\s]*)/g)];
	if (!bounds.length) return true;
	return bounds.every(([, op, bound]) => {
		const delta = compareVersions(version, bound.replace(/-0$/, ""));
		if (op === ">=") return delta >= 0;
		if (op === ">") return delta > 0;
		if (op === "<=") return delta <= 0;
		return delta < 0 || (delta === 0 && version.includes("-"));
	});
};

const functionVersionView = (
	found: PublishedFunction,
	entry: PublishedFunction["versions"][number],
) => {
	const inputs = entry.rawInputs.length
		? entry.rawInputs
		: entry.inputs.map((input) => ({ ...input, dataType: undefined }));
	return {
		__typename: "FunctionVersion",
		_id: cid(`FunctionVersion:${found.rid}:${entry.version}`),
		type: found.logicRid ? "LOGIC" : "TYPESCRIPT",
		version: entry.version,
		registeredAt: entry.registeredAt,
		documentation: null,
		usageHistory: (found.usageHistory ?? [])
			.filter((item) => item.version === entry.version)
			.map((item, index) => ({
				__typename: "FunctionVersionUsage",
				_id: cid(`FunctionVersionUsage:${found.rid}:${entry.version}:${index}`),
				usedAt: item.usedAt,
				usedBy: item.usedBy
					? {
						__typename: "ResourceMetadata",
						rid: item.usedBy.rid,
						name: item.usedBy.title,
						primaryActionConfig: null,
						type: { __typename: "ResourceType", apiName: item.usedBy.type },
						openUrl: `/${item.usedBy.rid}`,
						permissions: {
							__typename: "ResourcePermissions",
							_id: cid(`ResourcePermissions:${item.usedBy.rid}`),
							canOpenLink: true,
						},
					}
					: null,
			})),
		customTypes: [],
		logicalTypes: [],
		branch: { __typename: "FunctionBranch", rid: null },
		inputs: inputs.map((input) => ({
			__typename: "FunctionInput",
			name: input.name,
			required: input.required,
			rawType: input.dataType ?? null,
			type: gqlDataType(input.dataType),
			objectTypes: [],
		})),
		output: { __typename: "FunctionDataType_Double" },
		outputV2: {
			__typename: "FunctionOutput",
			rawType: { type: "double", double: {} },
			objectTypes: [],
		},
		locatorV2: found.logicRid
			? {
					__typename: "FunctionLocator_Logic",
					logic: {
						__typename: "Logic",
						rid: found.logicRid,
						metadata: { __typename: "ResourceMetadata", rid: found.logicRid },
					},
				}
			: {
					__typename: "FunctionLocator_External",
					service: "typescript-osdk",
					id: found.rid,
				},
		outboundApplicationsUserAuthStates: outboundApplicationsUserAuthStatesFor(
			found.rid,
		),
	};
};

const functionVersionRange = (found: PublishedFunction, range: string) => {
	const matching = [...found.versions, ...found.prereleaseVersions]
		.filter((entry) => satisfiesRange(entry.version, range))
		.sort((a, b) => compareVersions(b.version, a.version));
	const maximum = (includePrerelease: boolean) => {
		const entry = matching.find(
			(candidate) => includePrerelease || !candidate.version.includes("-"),
		);
		return entry ? functionVersionView(found, entry) : null;
	};
	return {
		__typename: "FunctionVersionRange",
		_id: cid(`FunctionVersionRange:${found.rid}:${range}`),
		maximumVersion: (args: Record<string, unknown>) =>
			maximum(args.alwaysIncludePrerelease !== false),
		versions: (args: Record<string, unknown>) => {
			const includePrerelease = args.alwaysIncludePrerelease !== false;
			const values = matching
				.filter((entry) => includePrerelease || !entry.version.includes("-"))
				.map((entry) => functionVersionView(found, entry));
			return { __typename: "FunctionVersionPage", values, nextPageToken: null };
		},
	};
};

const functionView = (rid: string) => {
	const found = publishedFunction(rid);
	if (!found && !rid.startsWith("ri.function-registry.")) return null;
	const resolvedRid = found?.rid ?? rid;
	const defaultVersion = found?.versions[0]?.version ?? "0.1.0";
	return {
		__typename: "Function",
		_id: cid(`Function:${resolvedRid}`),
		rid: resolvedRid,
		displayName: found?.displayName ?? resolvedRid,
		apiName: found?.apiName ?? null,
		status: "ACTIVE",
		visibility: found?.visibility ?? "ORGANIZATION",
		ontologyBindings: found?.apiName
			? [{ __typename: "OntologyBinding", apiName: found.apiName }]
			: [],
		version: (versionArgs: Record<string, unknown>) => {
			const version = String(versionArgs.version ?? defaultVersion);
			const entry = found
				? [...found.versions, ...found.prereleaseVersions].find(
						(item) => item.version === version,
					)
				: undefined;
			if (found && entry) return functionVersionView(found, entry);
			return {
				__typename: "FunctionVersion",
				_id: cid(`FunctionVersion:${resolvedRid}:${version}`),
				version,
				outboundApplicationsUserAuthStates:
					outboundApplicationsUserAuthStatesFor(resolvedRid),
			};
		},
		branch: {
			__typename: "FunctionBranch",
			_id: cid(`FunctionBranch:${resolvedRid}`),
			latestVersion: {
				__typename: "FunctionVersion",
				version: defaultVersion,
				outboundApplicationsUserAuthStates:
					outboundApplicationsUserAuthStatesFor(resolvedRid),
			},
			versionRangeV2: found
				? (args: Record<string, unknown>) =>
						functionVersionRange(found, String(args.versionRange ?? "*"))
				: undefined,
		},
	};
};

const functionSearchTerm = (filter: unknown) => {
	if (!isPlainObject(filter) || !Array.isArray(filter.clauses)) return undefined;
	for (const clause of filter.clauses) {
		if (!isPlainObject(clause)) continue;
		for (const key of ["stringField", "searchTerm", "displayName", "apiName", "text"]) {
			const value = clause[key];
			if (typeof value === "string" && value) return value;
		}
	}
	return undefined;
};

const functionSearchPage = (args: Record<string, unknown>) => {
	const matched = listPublishedFunctions(functionSearchTerm(args.filter));
	const size = Math.min(500, Math.max(1, Number(args.pageSize) || 20));
	const offset = Math.max(0, Number(args.pageToken) || 0);
	return {
		__typename: "FunctionSearchPage",
		values: matched
			.slice(offset, offset + size)
			.map((found) => functionView(found.rid)),
		totalNumberOfResults: matched.length,
		nextPageToken:
			offset + size < matched.length ? String(offset + size) : null,
	};
};

const resourceKind = (resource: Resource) => {
	const kinds = {
		"vertex-graph": ["VERTEX_GRAPH", "opus", "graph", "graph", "VertexGraph"],
		"vertex-graph-template": [
			"VERTEX_GRAPH_TEMPLATE",
			"opus",
			"graph-template",
			"graph",
			"VertexGraphTemplate",
		],
		"sql-worksheet": [
			"SQL_WORKSHEET",
			"foundry-sql-server",
			"worksheet",
			"sql-file",
			"SqlWorksheet",
		],
		"slate-document": [
			"SLATE_DOCUMENT",
			"slate",
			"document",
			"application",
			"SlateDocument",
		],
		container: [
			"CONTAINER",
			"foundry-container-service",
			"container",
			"code",
			"Container",
		],
		logic: ["LOGIC", "eddie", "logic", "function", "Logic"],
		"evaluation-suite": [
			"FUNCTION_EVALUATION_SUITE",
			"foundry-evals",
			"evaluation-suite",
			"function",
			"Resource",
		],
		workflow: [
			"WORKFLOW",
			"workflow-builder",
			"edit",
			"data-lineage",
			"WorkflowBuilderWorkflow",
		],
		"taurus-workflow": [
			"TAURUS_WORKFLOW",
			"taurus",
			"workflow",
			"function",
			"TaurusWorkflow",
		],
		"eddie-pipeline": [
			"EDDIE_PIPELINE",
			"eddie",
			"pipeline",
			"data-lineage",
			"EddiePipeline",
		],
		dataset: ["DATASET", "foundry", "dataset", "database", "CatalogDataset"],
		"restricted-view": [
			"RESTRICTED_VIEW",
			"gps",
			"restricted-view",
			"database",
			"Resource",
		],
		"compass-project": ["PROJECT", "compass", "project", "projects", "Project"],
		"compass-folder": ["FOLDER", "compass", "folder", "folder-close", "Folder"],
		"code-repository": [
			"CODE_REPOSITORY",
			"stemma",
			"repository",
			"code",
			"StemmaRepository",
		],
		"insight-workbook": [
			"INSIGHT_WORKBOOK",
			"hubble",
			"workbook",
			"document",
			"InsightWorkbook",
		],
		module: [
			"WORKSHOP_MODULE",
			"workshop",
			"module",
			"application",
			"WorkshopModule",
		],
		notepad: ["NOTEPAD", "notepad", "notepad", "document", "Notepad"],
		"notepad-template": [
			"NOTEPAD_TEMPLATE",
			"notepad",
			"notepad-template",
			"notepad-template",
			"NotepadTemplate",
		],
		autopilot: [
			"AIP_AUTOPILOT_PROCESS",
			"machinery",
			"autopilot",
			"document",
			"AutopilotWorkbench",
		],
		template: ["TEMPLATE", "foundry-templates", "template", "template", "Template"],
		"artifacts-repository": [
			"ARTIFACTS_REPOSITORY",
			"artifacts",
			"repository",
			"artifact-repository",
			"ArtifactsRepository",
		],
		"deployed-app": [
			"DEPLOYED_APPLICATION",
			"deployed-apps",
			"app",
			"code",
			"DeployedApplication",
		],
		"opus-map": ["MAP", "opus", "map", "map", "Resource"],
		"media-set": ["MEDIA_SET", "mio", "media-set", "media", "MediaSet"],
		"map-template": [
			"MAP_TEMPLATE",
			"opus",
			"map-template",
			"map",
			"MapTemplate",
		],
		"foundry-form": ["FOUNDRY_FORM", "fforms", "form", "document", "FoundryForm"],
		"vector-workbook": [
			"CODE_WORKBOOK",
			"vector",
			"workbook",
			"code",
			"CodeWorkbook",
		],
		"solution-design-diagram": [
			"SOLUTION_DESIGN_DIAGRAM",
			"solution-design",
			"diagram",
			"diagram-tree",
			"SolutionDesignDiagram",
		],
		"blobster-file": ["FILE", "blobster", "file", "document", "Resource"],
		"blacksmith-document": [
			"BLACKSMITH_DOCUMENT",
			"blacksmith",
			"preparation",
			"preparation",
			"Resource",
		],
		"fforms-form": ["FORM", "fforms", "form", "form", "Resource"],
		"fforms-attachment": ["BLOB", "blobster", "blob", "document", "Resource"],
		"opus-map-layer": [
			"MAP_LAYER",
			"opus",
			"map-layer",
			"vortex-map-layer",
			"Resource",
		],
		"machinery-process": [
			"MACHINERY_PROCESS",
			"machinery",
			"process",
			"document",
			"MachineryProcess",
		],
		"opus-map-template": [
			"MAP_TEMPLATE",
			"opus",
			"map-template",
			"map",
			"Resource",
		],
		"aip-analyst-analysis": [
			"AIP_ANALYST_ANALYSIS",
			"aip-analyst",
			"analysis",
			"aip-analyst-analysis",
			"AipAnalystAnalysis",
		],
		"aip-agent": [
			"AIP_AGENT",
			"aip-agents",
			"agent",
			"chat",
			"AipAgent",
		],
		"aip-skill": [
			"AIP_SKILL",
			"aip-agents",
			"skill",
			"aip-skills",
			"Resource",
		],
		"time-series-sync": [
			"TIME_SERIES_SYNC",
			"time-series-catalog",
			"sync",
			"timeline-line-chart",
			"Resource",
		],
		"monitoring-view": [
			"MONITORING_VIEW",
			"data-health",
			"monitoring-view",
			"pulse",
			"MonitoringView",
		],
		"cipher-channel": [
			"CIPHER_CHANNEL",
			"bellaso",
			"cipher-channel",
			"key",
			"CipherChannel",
		],
		"cipher-license": [
			"CIPHER_LICENSE",
			"bellaso",
			"cipher-license",
			"id-number",
			"CipherLicense",
		],
		model: ["MODEL", "models", "model", "model", "Model"],
		"model-studio": [
			"MODEL_STUDIO",
			"models",
			"model-studio",
			"model",
			"ModelStudio",
		],
		"widget-set": [
			"WIDGET_SET",
			"widget-registry",
			"widget-set",
			"widget",
			"WidgetSet",
		],
		"aip-assist-walkthrough": [
			"AIP_ASSIST_WALKTHROUGH",
			"aip-assist",
			"walkthrough",
			"learning",
			"AipAssistWalkthrough",
		],
		"third-party-application": [
			"THIRD_PARTY_APPLICATION",
			"third-party-applications",
			"application",
			"application",
			"ThirdPartyApplication",
		],
		"ontology-mcp": [
			"ONTOLOGY_MCP",
			"mcp",
			"ontology-mcp",
			"ontology",
			"McpServer",
		],
	};
	if (resource.rid.startsWith("ri.taurus.")) return kinds["taurus-workflow"];
	return (
		kinds[resource.type] ?? [
			String(resource.type).toUpperCase().replaceAll("-", "_"),
			resource.rid.split(".")[1] ?? "compass",
			resource.rid.split(".")[3] ?? String(resource.type),
			"document",
			"Resource",
		]
	);
};

const resourceTypeNames = (resource: Resource) => {
	const type = resourceKind(resource)[0];
	if (type === "CODE_REPOSITORY") return [type, "STEMMA_REPOSITORY"];
	return type === "DATASET" ? [type, "CATALOG_DATASET"] : [type];
};

const ancestry = (resource: Resource) => {
	const parents: Resource[] = [];
	const seen = new Set([resource.rid]);
	let parent = resource.parent ? byRid(resource.parent) : undefined;
	while (parent && !seen.has(parent.rid)) {
		seen.add(parent.rid);
		parents.unshift(parent);
		parent = parent.parent ? byRid(parent.parent) : undefined;
	}
	return parents;
};

const resourcePath = (resource: Resource) =>
	`/${[...ancestry(resource), resource]
		.filter((item) => item.parent !== null)
		.map((item) => item.name)
		.join("/")}`;

const datasetStats = (resource: Resource) => {
	const live = liveRecords(resource.rid, "master");
	if (live)
		return {
			fileCount: live.length ? 1 : 0,
			sizeInBytes: live.reduce(
				(total, record) => total + Buffer.byteLength(JSON.stringify(record.value)),
				0,
			),
			rowCount: live.length,
		};
	const files = filesOf(resource.rid);
	return {
		fileCount: files.length,
		sizeInBytes: files.reduce(
			(total, file) => total + Buffer.byteLength(file.content),
			0,
		),
		rowCount: isVirtual(resource.rid)
			? cachedRowCount(resource.rid)
			: files
					.filter((file) => file.path.endsWith(".csv"))
					.reduce(
						(total, file) =>
							total + Math.max(0, parseCsv(file.content).length - 1),
						0,
					),
	};
};

const catalogView = (resource: Resource, ref = "master") => {
	const transaction = txnsOf(resource.rid)
		.filter(
			(item) =>
				item.status === "COMMITTED" &&
				(item.branchId === ref || item.rid === ref),
		)
		.sort((a, b) =>
			(b.closedAt ?? b.startedAt).localeCompare(a.closedAt ?? a.startedAt),
		)[0];
	const stream = transaction ? undefined : latestStream(resource.rid, ref);
	if (stream)
		return {
			__typename: "CatalogDatasetView",
			datasetRid: resource.rid,
			branchName: stream.branch,
			_id: cid(`CatalogDatasetView:${resource.rid}:${stream.viewRid}`),
			transactionCount: 0,
			startTransaction: null,
			endTransaction: null,
		};
	if (!transaction) return undefined;
	const committed = txnsOf(resource.rid).filter(
		(item) =>
			item.branchId === transaction.branchId && item.status === "COMMITTED",
	);
	const endIndex = committed.findIndex((item) => item.rid === transaction.rid);
	const selected = committed.slice(0, endIndex + 1);
	const snapshot = selected.findLastIndex((item) => item.type === "SNAPSHOT");
	const visible = selected.slice(Math.max(0, snapshot));
	const start = visible[0];
	return {
		transactionCount: visible.length,
		startTransaction: start
			? {
					__typename: "CatalogTransaction",
					rid: start.rid,
					status: start.status,
					type: start.type,
					closedAt: start.closedAt,
					created: {
						__typename: "Attribution",
						time: start.startedAt,
						user: user(),
					},
					_id: cid(`CatalogTransaction:${start.rid}`),
				}
			: null,
		__typename: "CatalogDatasetView",
		datasetRid: resource.rid,
		branchName: transaction.branchId,
		_id: cid(`CatalogDatasetView:${resource.rid}:${transaction.rid}`),
		endTransaction: {
			__typename: "CatalogTransaction",
			rid: transaction.rid,
			status: transaction.status,
			type: transaction.type,
			closedAt: transaction.closedAt,
			created: {
				__typename: "Attribution",
				time: transaction.startedAt,
				user: user(),
			},
			_id: cid(`CatalogTransaction:${transaction.rid}`),
		},
	};
};

const catalogStream = (datasetRid: string, branch: string) => {
	const stream = latestStream(datasetRid, branch);
	if (!stream) return null;
	return {
		__typename: "CatalogStream",
		_id: cid(`CatalogStream:${datasetRid}:${branch}`),
		backsObjectTypes: [],
		backsLinkTypes: [],
		latestView: {
			__typename: "CatalogStreamView",
			_id: cid(`CatalogStreamView:${stream.viewRid}`),
			rid: stream.viewRid,
			isRaw: stream.isRaw ?? false,
			types: stream.settings.streamTypes ?? [],
			latencyTrackingSamplingRate: stream.settings.latencyTrackingSamplingRate ?? null,
			numberOfPartitions: partitionIds(stream.viewRid).length,
		},
	};
};

const catalogBranch = (resource: Resource, name: string) => {
	const branch = branchesOf(resource.rid).find((item) => item.id === name);
	if (!branch) return undefined;
	const stats = datasetStats(resource);
	const columns = (schemaOf(resource.rid, name)?.fields ?? []).map((field) => {
		const typename = `${field.type[0]}${field.type.slice(1).toLowerCase()}`;
		const rootType = {
			__typename: `DatasetColumnTypeDefinition_${typename}`,
			id: `${field.name}:root`,
		};
		return {
			__typename: "DatasetColumnV2",
			name: field.name,
			nullable: field.nullable,
			rootType,
			allTypes: [rootType],
		};
	});
	const jobSpec = hasJobSpecOn(resource.rid, name)
		? {
				__typename: "JobSpec",
				_id: cid(`JobSpec:${resource.rid}:${name}`),
				rid: `${resource.rid}:${name}:spec`,
				permissions: {
					__typename: "JobSpecPermissions",
					_id: cid(`JobSpecPermissions:${resource.rid}:${name}`),
					canRun: true,
				},
			}
		: null;
	return {
		__typename: "CatalogBranch",
		synchronizations: [],
		rid: branch.rid,
		id: name,
		name,
		datasetRid: resource.rid,
		_id: cid(`CatalogBranch:${branch.rid}`),
		jobSpecForBranchOrAncestors: jobSpec,
		jobSpec: jobSpec ? { ...jobSpec, workerType: "build2" } : null,
		latestCommittedView: catalogView(resource, name),
		stream: catalogStream(resource.rid, name),
		versionedSchema: {
			__typename: "VersionedSchema",
			_id: cid(`VersionedSchema:${branch.rid}`),
			statsV1: {
				__typename: "SchemaStatsV1",
				status: "SUCCEEDED",
				result: {
					__typename: "SucceededStatsV1Result",
					stats: {
						rowCount: {
							__typename: "StatsV1ExactValue",
							value: stats.rowCount,
						},
						sizeInBytes: {
							__typename: "StatsV1ExactValue",
							value: stats.sizeInBytes,
						},
						stats: Object.entries(stats.columnStats ?? {}).map(
							([columnName, col]) => {
								const base = { columnName };
								if (col.type === "numericColumnStats") {
									return {
										...base,
										columnStats: {
											__typename: "NumericColumnStatsV1",
											type: col.type,
											nullCount: {
												__typename: "StatsV1ExactValue",
												value: col.numericColumnStats.nullCount,
											},
											uniqueCount: {
												__typename: "StatsV1ExactValue",
												value: col.numericColumnStats.uniqueCount,
											},
											min: {
												__typename: "StatsV1ExactValue",
												value: col.numericColumnStats.min,
											},
											max: {
												__typename: "StatsV1ExactValue",
												value: col.numericColumnStats.max,
											},
											mean: {
												__typename: "StatsV1ExactValue",
												value: col.numericColumnStats.mean,
											},
											totalLength: {
												__typename: "StatsV1ExactValue",
												value: 0,
											},
											maxLength: { __typename: "StatsV1ExactValue", value: 0 },
										},
									};
								}
								if (col.type === "stringColumnStats") {
									return {
										...base,
										columnStats: {
											__typename: "StringColumnStatsV1",
											type: col.type,
											nullCount: {
												__typename: "StatsV1ExactValue",
												value: col.stringColumnStats.nullCount,
											},
											uniqueCount: {
												__typename: "StatsV1ExactValue",
												value: col.stringColumnStats.uniqueCount,
											},
											totalLength: {
												__typename: "StatsV1ExactValue",
												value: 0,
											},
											maxLength: { __typename: "StatsV1ExactValue", value: 0 },
										},
									};
								}
								if (col.type === "booleanColumnStats") {
									return {
										...base,
										columnStats: {
											__typename: "BooleanColumnStatsV1",
											type: col.type,
											nullCount: {
												__typename: "StatsV1ExactValue",
												value: col.booleanColumnStats.nullCount,
											},
											trueCount: {
												__typename: "StatsV1ExactValue",
												value: col.booleanColumnStats.trueCount,
											},
											falseCount: {
												__typename: "StatsV1ExactValue",
												value: col.booleanColumnStats.falseCount,
											},
											totalLength: {
												__typename: "StatsV1ExactValue",
												value: 0,
											},
											maxLength: { __typename: "StatsV1ExactValue", value: 0 },
										},
									};
								}
								return {
									...base,
									columnStats: {
										__typename: "BaseColumnStatsV1",
										type: col.type,
										nullCount: {
											__typename: "StatsV1ExactValue",
											value: col[col.type]?.nullCount ?? 0,
										},
										totalLength: { __typename: "StatsV1ExactValue", value: 0 },
										maxLength: { __typename: "StatsV1ExactValue", value: 0 },
									},
								};
							},
						),
					},
				},
			},
			statsV2: {
				__typename: "SchemaStatsV2",
				rowCount2: stats.rowCount,
				sizeInBytes: stats.sizeInBytes,
				columnStats: Object.entries(stats.columnStats ?? {}).map(
					([columnName, col]) => {
						const base = { columnName };
						if (col.type === "numericColumnStats") {
							return {
								...base,
								columnStats: {
									__typename: "NumericColumnStatsV2",
									nullCount: col.numericColumnStats.nullCount,
									uniqueCount: col.numericColumnStats.uniqueCount,
									min: col.numericColumnStats.min,
									max: col.numericColumnStats.max,
									mean: col.numericColumnStats.mean,
									avgLength: 0,
									maxLength: 0,
									equiHeightHistogram: col.numericColumnStats
										.equiHeightHistogram
										? {
												__typename: "EquiHeightHistogram",
												height:
													col.numericColumnStats.equiHeightHistogram.height,
												bins: col.numericColumnStats.equiHeightHistogram.bins.map(
													(b: any) => ({
														__typename: "EquiHeightHistogramBin",
														...b,
													}),
												),
											}
										: null,
								},
							};
						}
						if (col.type === "stringColumnStats") {
							return {
								...base,
								columnStats: {
									__typename: "StringColumnStatsV2",
									nullCount: col.stringColumnStats.nullCount,
									uniqueCount: col.stringColumnStats.uniqueCount,
									avgLength: 0,
									maxLength: 0,
								},
							};
						}
						if (col.type === "booleanColumnStats") {
							return {
								...base,
								columnStats: {
									__typename: "BooleanColumnStatsV2",
									nullCount: col.booleanColumnStats.nullCount,
									trueCount: col.booleanColumnStats.trueCount,
									falseCount: col.booleanColumnStats.falseCount,
									uniqueCount: 2,
									avgLength: 0,
									maxLength: 0,
								},
							};
						}
						return {
							...base,
							columnStats: {
								__typename: "BaseColumnStatsV2",
								nullCount: col[col.type]?.nullCount ?? 0,
								avgLength: 0,
								maxLength: 0,
							},
						};
					},
				),
			},
			schema: {
				__typename: "Schema",
				columns,
				columnsV2: columns.map((column) => ({
					...column,
					__typename: "DatasetColumn",
					metadata: { description: "" },
				})),
				_id: cid(`Schema:${branch.rid}`),
			},
		},
	};
};

const restrictedViewBranch = (resource: Resource, name: string) => {
	const info = restrictedViewInfo(resource.rid);
	if (!info) return undefined;
	const transaction = info.latestCommittedRestrictedViewTransaction;
	return {
		__typename: "RestrictedViewBranch",
		_id: cid(`RestrictedViewBranch:${resource.rid}:${name}`),
		schema: schemaOf(info.datasetRid, info.branchId)
			? { __typename: "Schema", _id: cid(`Schema:${resource.rid}:${name}`) }
			: null,
		latestTransaction: transaction
			? {
					__typename: "RestrictedViewTransaction",
					rid: transaction,
					_id: cid(`RestrictedViewTransaction:${transaction}`),
				}
			: null,
		hasTransaction: Boolean(transaction),
		backingDatasetFallbackBranches: [],
		backingDataset: resolvers.catalogDataset({ rid: info.datasetRid }),
		name,
		version: transaction ?? "0",
		isSevered: Boolean(info.isSevered),
		assumedMarkings: (Array.isArray(info.assumedMarkings) ? info.assumedMarkings : []).map(
			(id: string) => ({ __typename: "Marking", id, _id: cid(`Marking:${id}`) }),
		),
		globalBranch:
			name === "master"
				? null
				: { __typename: "GlobalBranch", name, _id: cid(`GlobalBranch:name:${name}`) },
	};
};

const resourceBranch = (resource: Resource, name: string) => {
	const catalog =
		resource.type === "dataset"
			? catalogBranch(resource, name)
			: resource.type === "restricted-view"
				? restrictedViewBranch(resource, name)
				: undefined;
	if (
		["dataset", "restricted-view"].includes(resource.type)
			? !catalog
			: name !== "master"
	)
		return undefined;
	const rid = `ri.branch-service.main.branch.${resource.rid.replaceAll(".", "-")}-${name}`;
	return {
		__typename: "BranchMetadata",
		rid,
		name,
		maybeDatasetIdAsName: name,
		resourceRid: resource.rid,
		isDefault: name === "master",
		isDefaultBranch: name === "master",
		_id: cid(`BranchMetadata:${rid}`),
		openUrl: `/workspace/compass/view/${resource.rid}?branch=${encodeURIComponent(name)}`,
		branch: catalog,
		resourceType: {
			__typename: "ResourceTypeMetadata",
			iconName: resourceKind(resource)[3],
		},
		markingsInfo: {
			__typename: "MarkingsInfo",
			markings: [],
			classificationBanner: {
				__typename: "ClassificationBanner",
				_id: cid(`ClassificationBanner:${rid}`),
				markingIds: [],
				markings: [],
			},
		},
	};
};

const favoriteRids = {
	get: (rid: string): string | undefined => userFavorites()[rid],
	keys: () => Object.keys(userFavorites()),
	set: (rid: string, time: string) => {
		userFavorites()[rid] = time;
	},
	delete: (rid: string) => {
		delete userFavorites()[rid];
	},
};
const saveFavorites = saveCompassState;

const tagNode = (tag: Tag) => {
	const category = compassState.categories.find(
		(item) => item.rid === tag.category,
	);
	return {
		__typename: "Tag",
		rid: tag.rid,
		name: tag.name,
		description: tag.shortDescription,
		categoryV2: category
			? {
					__typename: "TagCategory",
					rid: category.rid,
					name: category.name,
					_id: cid(`TagCategory:${category.rid}`),
				}
			: null,
		permissions: { __typename: "TagPermissions", canUse: true },
		_id: cid(`Tag:${tag.rid}`),
	};
};

const statusInfoOf = (rid: string, nested: boolean) => {
	const status = compassState.statuses[rid];
	if (status === "PROMOTED") return { __typename: "PromotedResourceStatus" };
	if (status !== "DEPRECATED") return null;
	const { alternativeResources, contact, deprecateBy, description } =
		compassState.deprecations[rid];
	return {
		__typename: "DeprecatedResourceStatus",
		deprecateBy: deprecateBy ?? null,
		description: description ?? null,
		contact: contact ? (principalById({ id: contact.principalId }) ?? null) : null,
		alternativeResources: nested
			? Object.entries(alternativeResources).flatMap(([id, alternative]) => {
					const resource = byRid(id);
					return resource
						? [
								{
									__typename: "AlternativeResource",
									description: alternative.description ?? null,
									resource: resourceMetadata(resource, false),
								},
							]
						: [];
				})
			: [],
	};
};

const resourceMetadata = (
	resource: Resource,
	nested = true,
): Record<string, unknown> => {
	const [type, service, kind, iconName, typename] = resourceKind(resource);
	const parents = ancestry(resource);
	const project =
		resource.type === "compass-project"
			? resource
			: parents.find((item) => item.type === "compass-project");
	const typeLabels: Record<string, string> = {
		DATASET: "Dataset",
		PROJECT: "Project",
		FOLDER: "Folder",
		CODE_REPOSITORY: "Code repository",
		NOTEPAD: "Notepad document",
		NOTEPAD_TEMPLATE: "Notepad template",
		AIP_AUTOPILOT_PROCESS: "Autopilot workbench",
		AIP_ANALYST_ANALYSIS: "AIP Analyst analysis",
		AIP_ASSIST_WALKTHROUGH: "Walkthrough",
		WIDGET_SET: "Widget set",
		AIP_SKILL: "AIP Skill",
		AIP_AGENT: "AIP Chatbot",
		FUNCTION_EVALUATION_SUITE: "Evaluation suite",
		DEPLOYED_APPLICATION: "Compute module",
		FUSION_SHEET: "Fusion sheet",
		MEDIA_SET: "Media set",
		MAP_TEMPLATE: "Map template",
		CODE_WORKBOOK: "Code workbook",
		SLATE_DOCUMENT: "Slate document",
		SOLUTION_DESIGN_DIAGRAM: "Solution design diagram",
		FOUNDRY_FORM: "Form",
		THIRD_PARTY_APPLICATION: "Third-party application",
		ONTOLOGY_MCP: "Ontology MCP",
	};

	const applicationPaths: Partial<Record<Resource["type"], string>> = {
		"third-party-application": `/workspace/developer-console/app/${resource.rid}`,
		"ontology-mcp": `/workspace/mcp-hub-app/ontology-mcp/${resource.rid}`,
		"monitoring-view": `/workspace/data-health/monitoring-view/${resource.rid}/manage-monitors`,
		"vertex-graph": `/workspace/vertex/graph/${resource.rid}`,
		"vertex-graph-template": `/workspace/vertex/template/${resource.rid}`,
		"sql-worksheet": `/workspace/sql-studio/${resource.rid}`,
		"slate-document": `/workspace/slate/edit/app/${resource.rid.split(".").at(-1)}/home`,
		"insight-workbook": `/workspace/insight/workbook/${resource.rid}`,
		container: `/workspace/code-workspaces/${resource.rid}`,
		logic: `/workspace/logic-app/${resource.rid}`,
		"evaluation-suite": `/workspace/evals/suite/${resource.rid}/view`,
		"eddie-pipeline": `/workspace/builder/${resource.rid}`,
		workflow: `/workspace/workflow-edit/${resource.rid}`,
		"taurus-workflow": `/workspace/foundry-rules/workflow/${resource.rid}`,
		dataset: `/workspace/dataset/preview/${resource.rid}/master`,
		"restricted-view": `/workspace/restricted-view/preview/${resource.rid}`,
		notepad: `/workspace/notepad/view/${resource.rid}`,
		"notepad-template": `/workspace/notepad/view-template/${resource.rid}`,
		"aip-analyst-analysis": `/workspace/aip-analyst/analysis/${resource.rid}/latest`,
		"aip-assist-walkthrough": `/workspace/walkthroughs/edit/${resource.rid}`,
		"widget-set": `/workspace/custom-widgets/widget-set/${resource.rid}`,
		"aip-skill": `/workspace/ai-fde/skills/view/${resource.rid}`,
		"aip-agent": `/workspace/agent-studio-app/view/latest/${resource.rid}`,
		"deployed-app": `/workspace/compute-module/${resource.rid}/overview`,
		model: `/workspace/model/info/${resource.rid}`,
		"model-studio": `/workspace/model-studio/${resource.rid}`,
		"opus-map": `/workspace/map/view/${resource.rid}`,
		"cipher-channel": `/workspace/cipher-app/cipher-channel/${resource.rid}`,
		"cipher-license": `/workspace/cipher-app/cipher-license/${resource.rid}`,
		"opus-map-template": `/workspace/map/template/${resource.rid}`,
		"media-set": `/workspace/dataset/preview/${resource.rid}/master`,
		"map-template": `/workspace/map/template/${resource.rid}`,
		"foundry-form": `/workspace/fforms/edit-form/${resource.rid}`,
		"vector-workbook": `/workspace/vector/view/${resource.rid}?branch=master`,
		"solution-design-diagram": `/workspace/solution-design/${resource.rid}`,
		"opus-map-layer": `/workspace/map-layer-app/${resource.rid}`,
		"blacksmith-document": `/workspace/blacksmith-app/${resource.rid}`,
		"blobster-file": `/workspace/preview-app/${resource.rid}`,
		"fforms-form": `/workspace/fforms/edit-form/${resource.rid}`,
		"artifacts-repository": `/workspace/artifacts/${resource.rid}`,
		template: `/workspace/templates/view/${resource.rid}`,
		module: `/workspace/module/view/latest/${encodeURIComponent(resource.rid)}`,
		autopilot: `/workspace/aip-autopilot/workbench/${resource.rid}`,
		"machinery-process": `/workspace/machinery-app/process/view/${resource.rid}`,
		"code-repository": `/workspace/code/repos/${resource.rid}/contents/refs%252Fheads%252Fmaster?isDefaultOpenRepoAction=true`,
	};

	const path = resourcePath(resource);
	const metadata: Record<string, unknown> = {
		__typename: "ResourceMetadata",
		retentionPolicies: { __typename: "RetentionPolicies", policies: [] },
		_id: cid(`ResourceMetadata:${resource.rid}`),
		rid: resource.rid,
		name: resource.name,
		alias: "",
		description: resource.description ?? "",
		path,
		autosaved: false,
		urlVariables: ["compass-project", "compass-folder"].includes(resource.type)
			? [
					{
						key: "compass:isProject",
						value: String(resource.type === "compass-project"),
					},
				]
			: [],
		openUrl: resource.rid.startsWith("ri.fusion.")
			? `/workspace/fusion/spreadsheet/${resource.rid}`
			: (compassState.webLinks[resource.rid] ??
				applicationPaths[resource.type] ??
				`/workspace/compass/view/${resource.rid}`),
		visibility: "NORMAL",
		...(resource.type === "logic" ? { isAipEnabled: aipEnabled() } : {}),
		favorited: favoriteRids.get(resource.rid) ?? null,
		promotion: explicitNull,
		trashedStatus: isTrashed(resource)
			? trashedRids.has(resource.rid)
				? "DIRECTLY_TRASHED"
				: "INDIRECTLY_TRASHED"
			: "NOT_TRASHED",
		isEndorsed: false,
		isProtected: false,
		disableInheritedPermissions: "NONE",
		hasDisableInheritedPermissionsPrincipals: false,
		interventionResources: [],
		type: {
			__typename: "ResourceTypeMetadata",
			service,
			type: kind,
			name: typeLabels[type] ?? String(resource.type),
			iconName,
		},
		lastModifiedAt: resource.updatedAt,
		createdAt: resource.createdAt,
		projectRid: project?.rid,
		markings: [],
		viewCount: viewedResources.has(resource.rid) ? 1 : 0,
	};
	if (resource.type === "code-repository")
		metadata.marketplaceInstallation = null;
	const resourceNode = () => {
		const worksheet =
			resource.type === "sql-worksheet"
				? getSqlWorksheet(resource.rid)
				: undefined;
		if (worksheet) return worksheet;
		const node: Record<string, unknown> = {
			...(resource.type === "media-set" ? mediaSetNode(resource) : {}),
			...(resource.type === "notepad"
				? {
						...notepadGraphql(resource.rid),
						description: resource.description ?? "",
					}
				: {}),
			...(resource.type === "machinery-process"
				? { permissions: { canEdit: true } }
				: {}),
			...(resource.type === "compass-project"
				? {
						permissionsV2: {
							__typename: "ProjectPermissions",
							canAddImports: true,
							canEditSettings: true,
							_id: cid(`ProjectPermissions:${resource.rid}`),
						},
					}
				: {}),
			...(resource.type === "notepad-template"
				? notepadTemplateGraphql(resource.rid)
				: {}),
			...(resource.type === "deployed-app"
				? deployedAppGraphql(resource.rid)
				: {}),
			...(resource.type === "monitoring-view"
				? monitoringViewGraphql(resource.rid)
				: {}),
			...(resource.type === "container"
				? (() => {
						const container = containers.find(
							(entry) => entry.rid === resource.rid,
						);
						const repoResource = container
							? byRid(container.repositoryRid)
							: undefined;
						return {
							imageType: container?.kind ?? "JUPYTER",
							repository: container
								? {
										__typename: "StemmaRepository",
										rid: container.repositoryRid,
										_id: cid(`StemmaRepository:${container.repositoryRid}`),
										metadata: repoResource
											? {
													__typename: "ResourceMetadata",
													rid: repoResource.rid,
													name: repoResource.name,
													trashedStatus: "NOT_TRASHED",
													_id: cid(`ResourceMetadata:${repoResource.rid}`),
												}
											: null,
									}
								: null,
						};
					})()
				: {}),
			...(resource.type === "code-repository"
				? {
						containers: containers
							.filter((entry) => entry.repositoryRid === resource.rid)
							.map((entry) => {
								const containerRes = byRid(entry.rid);
								return {
									__typename: "Container",
									rid: entry.rid,
									_id: cid(`Container:${entry.rid}`),
									imageType: entry.kind,
									metadata: containerRes
										? {
												__typename: "ResourceMetadata",
												rid: containerRes.rid,
												name: containerRes.name,
												trashedStatus: "NOT_TRASHED",
												_id: cid(`ResourceMetadata:${containerRes.rid}`),
											}
										: null,
								};
							}),
					}
				: {}),
			__typename: typename,
			rid: resource.rid,
			name: resource.name,
			datasetMetadata:
				resource.type === "dataset"
					? (datasetMetadata.get(resource.rid) ?? {})
					: undefined,
			path,
			_id:
				resource.type === "notepad"
					? resource.rid
					: cid(`${typename}:${resource.rid}`),
			...(resource.type === "aip-analyst-analysis"
				? { latestVersion: analysisVersionView(resource.rid) }
				: {}),
			...(resource.type === "aip-assist-walkthrough"
				? walkthroughGraphqlNode(resource.rid)
				: {}),
			...(resource.type === "third-party-application"
				? (() => {
						const app =
							mcpThirdPartyApps.get(resource.rid) ??
							[...mcpThirdPartyApps.values()][0];
						return app
							? buildThirdPartyApplicationNode(
									app,
									(r) => ({
										__typename: "ResourceMetadata",
										rid: r.rid,
										name: r.name,
										description: r.description ?? "",
										_id: cid(`ResourceMetadata:${r.rid}`),
									}),
									organization,
								)
							: {};
					})()
				: {}),
			...(typename === "WorkshopModule"
				? {
						branches: branchRidsOf(resource.rid).map((rid) => ({
							__typename: "OntologyBranch",
							rid,
							_id: cid(`OntologyBranch:${rid}`),
						})),
						permissionsV2: { canEdit: true, canPublish: true },
						metadata: {
							permissions: { canEditMetadata: true },
							_id: cid(`ResourceMetadata:${resource.rid}`),
						},
					}
				: {}),
		};
		if (
			resource.type === "monitoring-view" ||
			resource.type === "container" ||
			resource.type === "third-party-application"
		)
			node.metadata = metadata;
		if (resource.type === "insight-workbook") {
			const workbook = getInsightWorkbook(resource.rid);
			node.latestVersion = workbook
				? {
						__typename: "InsightWorkbookVersion",
						_id: cid(
							`InsightWorkbookVersion:${resource.rid}:${workbook.currentVersion}`,
						),
						analysisTabs: workbook.analyses.map((tab) => ({
							name: tab.name,
							objectSet: {
								__typename:
									tab.objectSetRid.type === "versionedObjectSetRid"
										? "VersionedObjectSet"
										: "ObjectSet",
								rid: tab.objectSetRid[tab.objectSetRid.type],
								_id: cid(`ObjectSet:${tab.objectSetRid[tab.objectSetRid.type]}`),
							},
						})),
					}
				: null;
		}
		return node;
	};
	lazyFields(metadata, {
		branches: () =>
			branchesOf(resource.rid).map((branch) =>
				resourceBranch(resource, branch.id),
			),
		statusInfo: () => statusInfoOf(resource.rid, nested),
		created: () => ({ time: resource.createdAt, user: user() }),
		modified: () => ({ time: resource.updatedAt, user: user() }),
		createdBy: () => user(),
		modifiedBy: () => user(),
		projectSettings: () => ({
			__typename: "ProjectSettings",
			_id: cid(`ProjectSettings:${project?.rid ?? resource.rid}`),
			resourceLevelRoleGrantsAllowed: true,
			roleSets: [compassRoleSet()],
			fileSystemId: null,
			contactInformation: {
				__typename: "ContactInformation",
				primaryContact: {
					__typename: "PrimaryContact",
					principal: Object.assign(user(), { contactDetails: null }),
					_id: cid(`PrimaryContact:${project?.rid ?? resource.rid}`),
				},
			},
		}),
		projectPreview: () => projectPreview(resource),
		permissions: () => ({
			_id: cid(`ResourceMetadataPermissions:${resource.rid}`),
			canOpenLink: true,
			canView: true,
			canEdit: true,
			canEditMetadata: true,
			canEditTags: true,
			canShare: true,
			canShareLink: true,
			canTrash: true,
			canRestore: true,
			canMoveBetweenProjects: true,
			canMoveWithinProject: true,
			canCreateIssue: true,
			canDelete: true,
			canCreateChildren: true,
			canEditMarkings: true,
			canEditClassification: true,
			canEditRoles: true,
			canDeprecate: true,
			canPromoteOnResource: true,
			canManagePermissions: true,
			canUpdatePermissions: true,
			canDeletePermanently: true,
			canEditContactInformation: true,
			canEditProjectAccessRequestConfiguration: true,
			canViewLongDescription: true,
			canCreateHyperAutoIntegration: true,
		}),
		userRoles: () => [
			{
				__typename: "Role",
				id: "compass:manage",
				name: "Owner",
				description: "Can edit files and has full control over their security.",
				_id: cid(`Role:compass:manage:${resource.rid}`),
				includes: ["compass:edit", "compass:view", "compass:discover"].map(
					(id) => ({
						__typename: "Role",
						id,
						_id: cid(`Role:${id}`),
					}),
				),
				operations: operationsFor(resource).map((id) => ({
					__typename: "CuratedOperation",
					id,
				})),
			},
		],
		roleGrants: () => resourceRoleGrants(resource.rid),
		effectiveRoleGrants: () => resourceRoleGrants(resource.rid),
		everyoneRoles: () => everyoneRolesOf(resource.rid),
		tags: () => tagsOf(resource.rid).map(tagNode),
		defaultBranch: () => resourceBranch(resource, "master"),
		hasMultipleBranches: () => branchesOf(resource.rid).length > 1,
		project: () => ({
			permissionsV2: {
				canAddImports: true,
				canEditSettings: true,
				_id: cid(`ProjectPermissions:${project?.rid}`),
			},
			containerProfileResourceThresholds: {
				codeWorkspaces: { maxCpu: 1, maxMemoryInGb: 8 },
			},
			containerRecommendedResourceConstraints: {
				nonGpuConstraints: {
					cpuLimitInMillicores: 1000,
					memoryLimitInMiB: 8192,
				},
				gpuConstraints: null,
			},
			__typename: "Project",
			granularUsage: [],
			rid: project?.rid,
			_id: project
				? cid(`Project:${project.rid}`)
				: cid(`Project:unassigned:${resource.rid}`),
			metadata: project
				? {
						__typename: "ResourceMetadata",
						rid: project.rid,
						name: project.name,
						_id: cid(`ResourceMetadata:${project.rid}`),
					}
				: undefined,
			...projectConstraints(project),
			defaultResourceQueueRoutingRulesV2: [],
			priorityBranchResourceQueueRoutingRulesV2: [],
			resourceQueuePriorityBranchName: null,
		}),
		resource: resourceNode,
	});
	if (!nested) return metadata;
	return lazyFields(metadata, {
		ancestors: () => parents.map((item) => resourceMetadata(item, false)),
		parent: () =>
			resource.parent && byRid(resource.parent)
				? resourceMetadata(byRid(resource.parent) as Resource, false)
				: resourceMetadata(resource, false),
	});
};

const matchingResources = (args: Record<string, unknown>) => {
	ensureMcpCompassResources();
	const filter = isPlainObject(args.filter) ? args.filter : {};
	const list = (value: unknown): unknown[] =>
		value == null
			? []
			: Array.isArray(value)
				? value.filter((item) => item != null)
				: [value];
	const nameQuery = String(
		filter.nameContains ?? filter.nameOrDisplayNameContains ?? "",
	).toLowerCase();
	const startsWith = String(filter.nameStartsWith ?? "").toLowerCase();
	const text = String(filter.text ?? "").toLowerCase();
	const matches = resources.filter((resource) => {
		const [, service, kind] = resourceKind(resource);
		if (filter.isEndorsed === true) return false;
		if (
			list(filter.inRids).length &&
			!list(filter.inRids).includes(resource.rid)
		)
			return false;
		if (startsWith && !resource.name.toLowerCase().startsWith(startsWith))
			return false;
		if (nameQuery && !resource.name.toLowerCase().includes(nameQuery))
			return false;
		if (
			text &&
			!`${resource.name} ${resource.description ?? ""}`
				.toLowerCase()
				.includes(text)
		)
			return false;
		const typeNames = resourceTypeNames(resource);
		if (
			list(filter.types).length &&
			!list(filter.types).some((item) => typeNames.includes(String(item)))
		)
			return false;
		if (list(filter.notTypes).some((item) => typeNames.includes(String(item))))
			return false;
		if (
			list(filter.trashedStatus).length &&
			!list(filter.trashedStatus).includes(
				isTrashed(resource)
					? trashedRids.has(resource.rid)
						? "DIRECTLY_TRASHED"
						: "INDIRECTLY_TRASHED"
					: "NOT_TRASHED",
			)
		)
			return false;
		if (
			list(filter.statuses).length &&
			!list(filter.statuses).includes("ACTIVE")
		)
			return false;
		if (
			list(filter.servicesAndTypes).length &&
			!list(filter.servicesAndTypes).some(
				(item) =>
					isPlainObject(item) && item.service === service && item.type === kind,
			)
		)
			return false;
		if (
			list(filter.createdByUserIds).length &&
			!list(filter.createdByUserIds).includes(resource.createdBy)
		)
			return false;
		if (
			list(filter.columnNames).length &&
			!list(filter.columnNames).every((name) =>
				(schemaOf(resource.rid)?.fields ?? []).some(
					(field) => field.name === name,
				),
			)
		)
			return false;
		for (const [filterName, value] of [
			["createdAt", resource.createdAt],
			["lastModifiedAt", resource.updatedAt],
		]) {
			const ranges = list(filter[filterName]);
			if (!ranges.length) continue;
			const timestamp = Date.parse(value);
			if (
				!ranges.some((range) => {
					if (!isPlainObject(range)) return false;
					const after =
						range.after == null ? Number.NEGATIVE_INFINITY : Date.parse(String(range.after));
					const before =
						range.before == null ? Number.POSITIVE_INFINITY : Date.parse(String(range.before));
					return timestamp >= after && timestamp <= before;
				})
			)
				return false;
		}
		const parents = ancestry(resource);
		if (
			list(filter.inNamespaces).length &&
			![...parents, resource].some((item) =>
				list(filter.inNamespaces).includes(item.rid),
			)
		)
			return false;

		if (
			list(filter.inProjects).length &&
			!parents.some((item) => list(filter.inProjects).includes(item.rid)) &&
			!list(filter.inProjects).includes(resource.rid)
		)
			return false;
		const path = resourcePath(resource);
		if (
			list(filter.pathStartsWith).length &&
			!list(filter.pathStartsWith).some(
				(item) =>
					typeof item === "string" &&
					(path === item || path.startsWith(`${item.replace(/\/$/, "")}/`)),
			)
		)
			return false;

		if (
			list(filter.inPaths).length &&
			!list(filter.inPaths).some(
				(item) =>
					typeof item === "string" &&
					(path === item || path.startsWith(`${item.replace(/\/$/, "")}/`)),
			)
		)
			return false;
		if (
			list(filter.notInPaths).some(
				(item) =>
					typeof item === "string" &&
					(path === item || path.startsWith(`${item.replace(/\/$/, "")}/`)),
			)
		)
			return false;
		if (
			list(filter.taggedWith).length ||
			list(filter.inProjectPortfolios).length ||
			list(filter.inCollections).length ||
			list(filter.markingIds).length
		)
			return false;
		return true;
	});
	const sort = isPlainObject(args.sort) ? args.sort : {};
	matches.sort((a, b) => {
		const field =
			sort.field === "LAST_MODIFIED"
				? "updatedAt"
				: sort.field === "CREATED"
					? "createdAt"
					: "name";
		return (
			a[field].localeCompare(b[field]) *
			(sort.direction === "DESCENDING" ? -1 : 1)
		);
	});
	return matches;
};

const searchHistoryByUser = new Map<string, string[]>();
const searchHistoryOf = (userId = currentUser().id) => {
	let list = searchHistoryByUser.get(userId);
	if (!list) {
		list = [];
		searchHistoryByUser.set(userId, list);
	}
	return list;
};

const marketplaceInstallationView = (item: Installation) => {
	const product =
		allMarketplaceProducts.find((entry) => entry.id === item.productId) ??
		allMarketplaceProducts[0];
	const folderResource =
		byRid(item.projectRid) ??
		byRid("ri.compass.main.folder.proj-demo") ??
		resources[0];
	const folderMeta = resourceMetadata(folderResource);
	const displayTitle = item.installSuffix
		? `${product.latestVersion.about.fallbackTitle} (${item.installSuffix})`
		: product.latestVersion.about.fallbackTitle;
	return {
		__typename: "MarketplaceProductInstallation",
		rid: item.rid,
		_id: cid(`MarketplaceProductInstallation:${item.rid}`),
		isInTrash: false,
		installSuffix: item.installSuffix ?? null,
		targetProductVersionId: item.isDraftOnly ? null : item.versionId,
		fulfilledByInstallations: [],
		marketplace: product.marketplace,
		product: {
			...product,
			installationCount: installationsOf(product.id).length,
		},
		productVersion: {
			...product.latestVersion,
			product: {
				...product,
				installationCount: installationsOf(product.id).length,
			},
		},
		folder: {
			...folderMeta,
			projectRid: folderMeta.projectRid ?? folderResource.rid,
			namespace: namespace(),
		},
		ontology: ontology(),
		metadata: {
			...folderMeta,
			rid: item.rid,
			name: displayTitle,
			_id: cid(`ResourceMetadata:${item.rid}`),
		},
		createdBy: user(),
		updated: {
			__typename: "Timestamp",
			time: item.createdAt,
			user: user(),
		},
		latestJob: {
			__typename: "MarketplaceInstallationJob",
			rid: item.jobRid,
			_id: cid(`MarketplaceInstallationJob:${item.jobRid}`),
			updatedAt: item.createdAt,
			statusV2: {
				__typename: "MarketplaceInstallationJobStatus_Success",
			},
		},
	};
};

const filterMarketplaceInstallations = (args: Record<string, unknown>) => {
	const filter = (args.filter ?? {}) as {
		text?: string;
		nameContains?: string;
		nameOrDisplayNameContains?: string;
		nameStartsWith?: string;
		marketplaces?: string[];
		marketplaceProductIds?: string[];
		inProjects?: string[];
		trashedStatus?: string[] | string;
	};
	if (
		filter.trashedStatus &&
		!Array.from(
			Array.isArray(filter.trashedStatus)
				? filter.trashedStatus
				: [filter.trashedStatus],
		).includes("NOT_TRASHED")
	)
		return [];
	const query = String(
		filter.text ??
			filter.nameOrDisplayNameContains ??
			filter.nameContains ??
			"",
	)
		.trim()
		.toLowerCase();
	const startsWith = String(filter.nameStartsWith ?? "")
		.trim()
		.toLowerCase();
	return allInstallations().filter((item) => {
		const product = allMarketplaceProducts.find(
			(entry) => entry.id === item.productId,
		);
		const title = item.installSuffix
			? `${product?.latestVersion.about.fallbackTitle ?? item.productId} (${item.installSuffix})`
			: (product?.latestVersion.about.fallbackTitle ?? item.productId);
		if (
			filter.marketplaces?.length &&
			!filter.marketplaces.includes(item.storeRid)
		)
			return false;
		if (
			filter.marketplaceProductIds?.length &&
			!filter.marketplaceProductIds.includes(item.productId)
		)
			return false;
		if (
			filter.inProjects?.length &&
			!filter.inProjects.includes(item.projectRid)
		)
			return false;
		if (startsWith && !title.toLowerCase().startsWith(startsWith)) return false;
		if (
			query &&
			!`${title} ${byRid(item.projectRid)?.name ?? ""}`
				.toLowerCase()
				.includes(query)
		)
			return false;
		return true;
	});
};

const searchResources = (args: Record<string, unknown>) => {
	const marketplaceFilter = args.filter as
		| {
				types?: string[];
				text?: string;
				nameOrDisplayNameContains?: string;
				trashedStatus?: string[] | string;
		  }
		| undefined;
	if (
		marketplaceFilter?.types?.length === 1 &&
		marketplaceFilter.types[0] === "MARKETPLACE_PRODUCT_INSTALLATION"
	) {
		const matches = filterMarketplaceInstallations(args);
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
		return {
			__typename: "ResourceSearchResultsPage",
			results: matches.slice(offset, offset + size).map((item) => {
				const view = marketplaceInstallationView(item);
				return {
					__typename: "ResourceSearchResult",
					resource: {
						...view.metadata,
						lastModifiedAt: item.createdAt,
						resource: view,
					},
				};
			}),
			nextPageToken:
				offset + size < matches.length ? String(offset + size) : null,
			totalNumberOfResults: matches.length,
		};
	}
	if (
		marketplaceFilter?.types?.length === 1 &&
		marketplaceFilter.types[0] === "NAMESPACE"
	) {
		const query = String(
			(marketplaceFilter as Record<string, unknown>).nameStartsWith ??
				marketplaceFilter.nameOrDisplayNameContains ??
				"",
		).toLowerCase();
		const matches = namespaceRids
			.map((rid) => namespace({ rid }))
			.filter((space) =>
				String(space.metadata.name).toLowerCase().includes(query),
			);
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
		const values = matches.slice(offset, offset + size);
		return {
			__typename: "ResourceSearchResultsPage",
			results: values.map((space) => ({
				__typename: "ResourceSearchResult",
				resource: { ...space.metadata, resource: space },
			})),
			totalNumberOfResults: matches.length,
			nextPageToken:
				offset + size < matches.length ? String(offset + size) : null,
		};
	}
	if (
		marketplaceFilter?.types?.length === 1 &&
		marketplaceFilter.types[0] === "LOCAL_MARKETPLACE"
	) {
		const text =
			marketplaceFilter.text ??
			marketplaceFilter.nameOrDisplayNameContains ??
			"";
		const matches =
			marketplaceStore.metadata.name
				.toLowerCase()
				.includes(text.toLowerCase()) &&
			(!marketplaceFilter.trashedStatus ||
				marketplaceFilter.trashedStatus.includes("NOT_TRASHED"));
		return {
			results:
				matches && !args.pageToken
					? [
							{
								resource: {
									...marketplaceStore.metadata,
									resource: marketplaceStore,
								},
							},
						]
					: [],
			totalNumberOfResults: matches ? 1 : 0,
			nextPageToken: null,
		};
	}
	if (args.saveInHistory === true && isPlainObject(args.filter)) {
		const query =
			typeof args.filter.text === "string" ? args.filter.text.trim() : "";
		if (query) {
			const history = searchHistoryOf();
			const index = history.indexOf(query);
			if (index >= 0) history.splice(index, 1);
			history.unshift(query);
			history.length = Math.min(history.length, 100);
		}
	}
	const matches = matchingResources(args);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
	return {
		__typename: "ResourceSearchResultsPage",
		results: matches.slice(offset, offset + size).map((resource) => ({
			__typename: "ResourceSearchResult",
			resource: resourceMetadata(resource),
		})),
		nextPageToken:
			offset + size < matches.length ? String(offset + size) : null,
		totalNumberOfResults: matches.length,
	};
};

const aggregationBuckets = (args: Record<string, unknown>) => {
	const filter = (args.filter ?? {}) as { types?: string[] };
	if (
		filter.types?.length === 1 &&
		filter.types[0] === "MARKETPLACE_PRODUCT_INSTALLATION"
	) {
		const count = filterMarketplaceInstallations(args).length;
		if (count === 0) return [];
		return [
			{
				__typename: "ResourceTypeAggregationBucket",
				service: "marketplace",
				type: "block-set-installation",
				resourceType: "MARKETPLACE_PRODUCT_INSTALLATION",
				count,
			},
		];
	}
	const buckets = new Map<
		string,
		{
			__typename: string;
			service: string;
			type: string;
			resourceType: string;
			count: number;
		}
	>();
	for (const resource of matchingResources(args)) {
		const [resourceType, service, type] = resourceKind(resource);
		const key = `${service}:${type}`;
		const existing = buckets.get(key);
		if (existing) existing.count++;
		else
			buckets.set(key, {
				__typename: "ResourceTypeAggregationBucket",
				service,
				type,
				resourceType,
				count: 1,
			});
	}
	return [...buckets.values()];
};

type CustomEntity = {
	rid: string;
	apiName?: string;
	displayMetadata?: { displayName?: string };
};

const customPage = (
	items: CustomEntity[],
	args: Record<string, unknown>,
	wrap: (item: CustomEntity) => Record<string, unknown>,
) => {
	const only = Array.isArray(args.filterToOntologyInterfaceRids)
		? args.filterToOntologyInterfaceRids
		: Array.isArray(args.filterToSharedPropertyRids)
			? args.filterToSharedPropertyRids
			: Array.isArray(args.filterToTypeGroupRids)
				? args.filterToTypeGroupRids
				: [];
	const excluded = [
		args.excludeOntologyInterfaceRids,
		args.excludeSharedPropertyRids,
		args.excludeObjectTypeGroupRids,
	].flatMap((list) => (Array.isArray(list) ? list : []));
	const filter = isPlainObject(args.filter) ? args.filter : {};
	const text = String(filter.searchTerm ?? filter.text ?? "").toLowerCase();
	const matches = items.filter(
		(item) =>
			(!only.length || only.includes(item.rid)) &&
			!excluded.includes(item.rid) &&
			(!text ||
				`${item.apiName} ${item.displayMetadata?.displayName}`
					.toLowerCase()
					.includes(text)),
	);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(1000, Math.max(0, Number(args.pageSize ?? 50)));
	return {
		values: matches.slice(offset, offset + size).map(wrap),
		nextPageToken:
			offset + size < matches.length ? String(offset + size) : null,
		totalNumberOfResults: matches.length,
	};
};

const interfaceClauseMatches = (
	item: Record<string, any>,
	clause: Record<string, unknown>,
): boolean => {
	const checks: boolean[] = [];
	const text = (value: unknown, target: unknown) =>
		String(target ?? "")
			.toLowerCase()
			.includes(String(value).toLowerCase());
	if (typeof clause.ontologyInterfaceRid === "string")
		checks.push(item.rid === clause.ontologyInterfaceRid);
	if (typeof clause.extendsInterface === "string")
		checks.push(
			[...(item.extendsInterfaces ?? []), ...(item.allExtendsInterfaces ?? [])].includes(
				clause.extendsInterface,
			),
		);
	if (typeof clause.property === "string")
		checks.push(
			Object.keys(item.allPropertiesV2 ?? {}).includes(clause.property) ||
				Object.keys(item.propertiesV3 ?? {}).includes(clause.property),
		);
	const names = [
		typeof clause.displayNameContains === "string" &&
			text(clause.displayNameContains, item.displayMetadata?.displayName),
		typeof clause.apiNameContains === "string" &&
			text(clause.apiNameContains, item.apiName),
	];
	if (
		typeof clause.displayNameContains === "string" ||
		typeof clause.apiNameContains === "string"
	)
		checks.push(names.some(Boolean));
	if (Array.isArray(clause.nestedClauses))
		checks.push(
			interfaceFilterMatches(item, {
				type: clause.type,
				clauses: clause.nestedClauses,
			}),
		);
	const matched = !checks.length
		? true
		: clause.type === "OR"
			? checks.some(Boolean)
			: checks.every(Boolean);
	return clause.notFilter === true ? !matched : matched;
};

export const interfaceFilterMatches = (
	item: Record<string, any>,
	filter: unknown,
): boolean => {
	if (!isPlainObject(filter)) return true;
	const clauses = Array.isArray(filter.clauses)
		? filter.clauses.filter(isPlainObject)
		: [];
	const own = interfaceClauseMatches(item, { ...filter, clauses: undefined });
	if (!clauses.length) return own;
	const nested = clauses.map((clause) =>
		interfaceClauseMatches(item, clause as Record<string, unknown>),
	);
	const combined =
		filter.type === "AND" ? nested.every(Boolean) : nested.some(Boolean);
	return own && combined;
};

const interfacePage = (args: Record<string, unknown>) =>
	customPage(
		customInterfaceTypes().filter((item) =>
			interfaceFilterMatches(item, args.filter),
		),
		{ ...args, filter: undefined },
		interfaceVersion,
	);

const interfaceVersion = (item: CustomEntity) => ({
	__typename: "OntologyInterfaceVersion",
	displayName: item.displayMetadata?.displayName ?? item.apiName,
	apiName: item.apiName,
	interface: {
		__typename: "OntologyInterface",
		rid: item.rid,
		metadata: { favorited: false },
		_id: cid(`OntologyInterface:${item.rid}`),
	},
	_id: cid(`OntologyInterfaceVersion:${item.rid}`),
});

const sharedPropertyVersion = (item: CustomEntity) => ({
	__typename: "SharedObjectTypePropertyVersion",
	displayName: item.displayMetadata?.displayName ?? item.apiName,
	apiName: item.apiName,
	sharedProperty: {
		__typename: "SharedObjectTypeProperty",
		rid: item.rid,
		_id: cid(`SharedObjectTypeProperty:${item.rid}`),
	},
	_id: cid(`SharedObjectTypePropertyVersion:${item.rid}`),
});

const typeGroupEntity = (item: CustomEntity) => ({
	__typename: "ObjectTypeGroup",
	rid: item.rid,
	latest: {
		__typename: "ObjectTypeGroupVersion",
		displayName: item.displayMetadata?.displayName ?? item.apiName,
		objectTypeGroup: { rid: item.rid },
		_id: cid(`ObjectTypeGroupVersion:${item.rid}`),
	},
	_id: cid(`ObjectTypeGroup:${item.rid}`),
});

const ontology = () => ({
	permissions: {
		canCreateObjectTypes: true,
		canCreateLinkTypes: true,
		canInstallMarketplaceProduct: true,
		_id: cid("OntologyPermissions:fossantir"),
	},
	__typename: "Ontology",
	rid: "ri.ontology.main.ontology.fossantir",
	apiName: "fossantir",
	displayName: org.name,
	description: "Object types derived from local datasets",
	_id: cid("Ontology:fossantir"),
	defaultBranch: {
		__typename: "OntologyBranch",
		rid: "ri.ontology.main.branch.fossantir-master",
		isDefaultBranch: true,
		history: { values: [], nextPageToken: null },
		_id: cid("OntologyBranch:fossantir-master"),
	},
});

const objectSetPanel = (rid: string) => ({
	__typename: "ObjectSetPanel",
	workshopModule: {
		__typename: "WorkshopModule",
		rid: objectSetViewModuleRid,
		_id: cid(`WorkshopModule:${objectSetViewModuleRid}:${rid}`),
	},
	_id: cid(`ObjectSetPanel:${rid}`),
});

const objectType = (resource: Resource): Record<string, unknown> => {
	const seedType = seededObjectTypes().find(
		(type) => type.id === resource.name,
	);
	const seedRow = seedType ? rowsOf(seedType)[0] : undefined;
	const fields = schemaOf(resource.rid)?.fields ?? [];
	const rid = `ri.ontology.main.object-type.${resource.name}`;
	const identity = {
		__typename: "ObjectType",
		id: resource.name,
		rid,
		ontology: ontology(),
		favorited: favoriteRids.get(rid) ?? null,
		_id: cid(`ObjectType:${rid}`),
		objectCount: datasetStats(resource).rowCount,
		permissions: {
			canViewData: true,
			_id: cid(`ObjectTypePermissions:${rid}`),
		},
		objectViewConfiguration: {
			__typename: "ObjectViewConfiguration",
			pinnedObject:
				seedType && seedRow
					? { __typename: "Object", rid: toObject(seedType, seedRow).rid }
					: null,
			rid: `ri.object-view.main.object-view.${resource.name}`,
			latestPublishedVersion: {
				__typename: "ObjectViewConfigurationVersion",
				objectSetPanels: [objectSetPanel(rid)],
				_id: cid(`ObjectViewConfigurationVersion:${rid}:published`),
			},
			latestSavedVersion: {
				__typename: "ObjectViewConfigurationVersion",
				objectSetPanels: [objectSetPanel(rid)],
				_id: cid(`ObjectViewConfigurationVersion:${rid}:saved`),
			},
			_id: cid(`ObjectViewConfiguration:${rid}`),
		},
	};
	const def = objectTypeDefs.find((d) => d.id === resource.name);
	const primaryName = def?.primaryKey ?? fields[0]?.name;
	const titleName = titleFieldOf(fields, primaryName, def?.titleProperty);
	const properties = fields.map((field) => {
		const propertyRid = `ri.ontology.main.property.${resource.name}.${field.name}`;
		const kinds: Record<string, string> = {
			INTEGER: "Integer",
			LONG: "Long",
			DOUBLE: "Double",
			FLOAT: "Float",
			BOOLEAN: "Boolean",
			DATE: "Date",
			TIMESTAMP: "Timestamp",
			STRING: "String",
		};
		return {
			__typename: "ObjectTypeProperty",
			id: field.name,
			rid: propertyRid,
			apiName: field.name,
			displayName: field.name,
			isPrimary: field.name === primaryName,
			isTitle: field.name === titleName,
			_id: cid(`ObjectTypeProperty:${propertyRid}`),
			type: {
				__typename: `ObjectTypePropertyType_${kinds[field.type] ?? "String"}`,
			},
			status: { __typename: "ObjectTypePropertyStatus_Active" },
			visibility: "NORMAL",
			objectTypeProperty: {
				__typename: "ObjectTypeProperty",
				rid: propertyRid,
				id: field.name,
				_id: cid(`ObjectTypeProperty:${propertyRid}`),
			},
		};
	});
	const propertyVersions = properties.map((property) => ({
		...property,
		__typename: "ObjectTypePropertyVersion",
		objectTypeRid: rid,
		_id: cid(`ObjectTypePropertyVersion:${property.rid}`),
	}));
	const display = objectTypeDisplay(resource.name);
	const version = {
		__typename: "ObjectTypeVersion",
		_id: cid(`ObjectTypeVersion:${rid}`),
		objectType: identity,
		displayName: display.displayName,
		pluralDisplayName: display.pluralDisplayName,
		apiName: resource.name,
		description: display.description,
		visibility: objectTypeVisibility(resource.name),
		status: { __typename: "ObjectTypeStatus_Active" },
		settings: {
			__typename: "ObjectTypeSettings",
			editable: !datasetSources.some(
				(source) => source.datasetRid === resource.rid,
			),
			targetStorage: { __typename: "ObjectStorageV2Config" },
		},
		iconV2: {
			__typename: "BlueprintIcon",
			...objectTypeIcon(resource.rid, resource.name),
		},
		objectTypeIcon: {
			__typename: "BlueprintIcon",
			...objectTypeIcon(resource.rid, resource.name),
		},
		properties,
		propertiesV2: propertyVersions,
		primaryKeyProperties: properties.filter((p) => p.isPrimary).slice(0, 1),
		primaryKeyPropertiesV2: propertyVersions
			.filter((p) => p.isPrimary)
			.slice(0, 1),
		titleProperty: properties.find((p) => p.isTitle) ?? properties[0],
		titlePropertyV2:
			propertyVersions.find((p) => p.isTitle) ?? propertyVersions[0],
		dataSources: [
			{
				__typename: "ObjectTypeDataSource_CatalogBranch",
				_id: cid(`ObjectTypeDataSource:${rid}:${resource.rid}`),
				hasSecurityPolicies: false,
				permissions: {
					canViewData: true,
					_id: cid(`ObjectTypeDataSourcePermissions:${rid}`),
				},
				rid: resource.rid,
				datasetRid: resource.rid,
				propertyMapping: properties.map((property) => ({ property })),
				datasetBranch: {
					...catalogBranch(resource, "master"),
					__typename: "CatalogBranch",
					branchId: "master",
					dataset: {
						__typename: "CatalogDataset",
						rid: resource.rid,
						metadata: resourceMetadata(resource),
						_id: cid(`CatalogDataset:${resource.rid}`),
					},
				},
			},
		],
	};
	return {
		...identity,
		latest: version,
		owningBranch: {
			__typename: "ObjectTypeOwningBranch",
			_id: cid(`ObjectTypeOwningBranch:${rid}`),
			ontologyBranch: {
				__typename: "OntologyBranch",
				rid: "ri.ontology.main.branch.fossantir-master",
				isDefaultBranch: true,
				globalBranch: {
					__typename: "GlobalBranch",
					name: "master",
					_id: cid("GlobalBranch:master"),
				},
				ontology: ontology(),
				_id: cid("OntologyBranch:fossantir-master"),
			},
		},
		branch: {
			__typename: "ObjectTypeBranch",
			objectViewConfiguration: ["orders", "customers"].includes(resource.name)
				? {
						objectViewConfiguration: {
							...identity.objectViewConfiguration,
							latestPublishedVersion: {
								id: 1,
								_id: cid(`ObjectViewConfigurationVersion:${rid}:1`),
							},
						},
						_id: cid(`ObjectViewConfigurationBranch:${rid}`),
					}
				: null,
			objectTypeRid: rid,
			objectCount: identity.objectCount,
			_id: cid(`ObjectTypeBranch:${rid}`),
			latest: version,
			ontology: ontology(),
			ontologyBranch: { ...ontology().defaultBranch, ontology: ontology() },
		},
	};
};

const ontologyResources = () =>
	resources
		.filter(
			(resource) =>
				resource.type === "dataset" &&
				schemaOf(resource.rid)?.fields.length &&
				!isObjectTypeDeleted(resource.rid),
		)
		.map((resource) => {
			const registered = objectTypeDefs.find(
				(def) => def.datasetRid === resource.rid,
			);
			return registered ? { ...resource, name: registered.id } : resource;
		});

type LinkSpec = {
	id: string;
	oneType: string;
	oneKey: string;
	manyType: string;
	manyKey: string;
	oneApi: string;
	oneDisplay: string;
	onePlural: string;
	manyApi: string;
	manyDisplay: string;
	manyPlural: string;
};

const linkSpecs = (): LinkSpec[] =>
	linkTypeDefs.map((def) => ({
		id: def.id,
		oneType: def.fromObjectType,
		oneKey: def.fromKey,
		manyType: def.toObjectType,
		manyKey: def.toKey,
		oneApi: def.metadata.manyApiName ?? def.toObjectType,
		oneDisplay:
			def.metadata.manyDisplayName ??
			def.metadata.manyPluralDisplayName ??
			def.toObjectType,
		onePlural: def.metadata.manyPluralDisplayName ?? def.toObjectType,
		manyApi: def.metadata.oneApiName ?? def.fromObjectType,
		manyDisplay: def.metadata.oneDisplayName ?? def.fromObjectType,
		manyPlural: def.metadata.onePluralDisplayName ?? def.fromObjectType,
	}));

const linkTypeRid = (spec: LinkSpec) =>
	`ri.ontology.main.link-type.${spec.id}`;

const buildLink = (spec: LinkSpec) => {
	const one = ontologyResources().find((r) => r.name === spec.oneType);
	const many = ontologyResources().find((r) => r.name === spec.manyType);
	if (
		!one ||
		!many ||
		!schemaOf(one.rid)?.fields.some((field) => field.name === spec.oneKey) ||
		!schemaOf(many.rid)?.fields.some((field) => field.name === spec.manyKey)
	)
		return undefined;
	const rid = linkTypeRid(spec);
	const identity = {
		__typename: "LinkType",
		rid,
		id: spec.id,
		ontology: ontology(),
		_id: cid(`LinkType:${rid}`),
	};
	const sides = [
		{
			resource: one,
			side: "SOURCE",
			cardinality: "ONE",
			apiName: spec.oneApi,
			displayName: spec.oneDisplay,
			pluralDisplayName: spec.onePlural,
		},
		{
			resource: many,
			side: "TARGET",
			cardinality: "MANY",
			apiName: spec.manyApi,
			displayName: spec.manyDisplay,
			pluralDisplayName: spec.manyPlural,
		},
	].map(
		({
			resource,
			side,
			cardinality,
			apiName,
			displayName,
			pluralDisplayName,
		}) => ({
			__typename: "LinkTypeSide",
			_id: cid(`LinkTypeSide:${rid}:${side}`),
			linkTypeRid: rid,
			side,
			cardinality,
			objectTypeRid: `ri.ontology.main.object-type.${resource.name}`,
			objectTypeV2: objectType(resource).latest,
			metadata: {
				apiName,
				displayName,
				pluralDisplayName,
				visibility: "NORMAL",
			},
		}),
	);
	const latest = {
		__typename: "LinkTypeVersion",
		_id: cid(`LinkTypeVersion:${rid}`),
		linkType: identity,
		status: { __typename: "LinkTypeStatus_Active" },
		definition: {
			__typename: "LinkTypeDefinition_OneToMany",
			oneSide: sides[0],
			manySide: sides[1],
			oneSidePrimaryKeyPropertyV2: (
				(sides[0].objectTypeV2 as Record<string, unknown>)
					.propertiesV2 as Record<string, unknown>[]
			).find((property) => property.id === spec.oneKey),
			manySideForeignKeyPropertyV2: (
				(sides[1].objectTypeV2 as Record<string, unknown>)
					.propertiesV2 as Record<string, unknown>[]
			).find((property) => property.id === spec.manyKey),
		},
	};
	return {
		...identity,
		latest,
		branch: {
			__typename: "LinkTypeBranch",
			_id: cid(`LinkTypeBranch:${rid}`),
			latest,
			ontologyBranch: ontology().defaultBranch,
		},
	};
};

const ontologyLinks = () =>
	linkSpecs().flatMap((spec) => {
		const link = buildLink(spec);
		return link ? [link] : [];
	});

const lookupLinkType = (args: Record<string, unknown>) => {
	const identifier = isPlainObject(args.identifier)
		? (args.identifier.rid ?? args.identifier.id)
		: (args.rid ?? args.id);
	for (const spec of linkSpecs()) {
		if (identifier !== spec.id && identifier !== linkTypeRid(spec)) continue;
		const link = buildLink(spec);
		if (link) return link;
	}
	return undefined;
};

const linkMatchesFilter = (
	link: NonNullable<ReturnType<typeof buildLink>>,
	filter: unknown,
): boolean => {
	if (!isPlainObject(filter)) return true;
	const def = link.latest.definition;
	const checks: boolean[] = [];
	if (Array.isArray(filter.clauses))
		checks.push(
			...filter.clauses.map((clause) => linkMatchesFilter(link, clause)),
		);
	const textFields = {
		linkTypeId: link.id,
		sideADisplayName: def.oneSide.metadata.displayName,
		sideBDisplayName: def.manySide.metadata.displayName,
		sideAApiName: def.oneSide.metadata.apiName,
		sideBApiName: def.manySide.metadata.apiName,
	};
	for (const [field, value] of Object.entries(textFields)) {
		const contains = filter[`${field}Contains`];
		const equals = filter[`${field}Equals`];
		if (typeof contains === "string")
			checks.push(value.toLowerCase().includes(contains.toLowerCase()));
		if (typeof equals === "string") checks.push(value === equals);
	}
	const identifiers: Record<string, unknown[]> = {
		linkTypeRid: [link.rid],
		objectTypeRid: [def.oneSide.objectTypeRid, def.manySide.objectTypeRid],
		intermediaryLinkTypeRid: [],
		foreignKeyPropertyTypeRid: [def.manySideForeignKeyPropertyV2?.rid].filter(
			Boolean,
		),
		primaryKeyPropertyTypeRid: [def.oneSidePrimaryKeyPropertyV2?.rid].filter(
			Boolean,
		),
	};
	for (const [field, values] of Object.entries(identifiers)) {
		if (typeof filter[field] === "string")
			checks.push(values.includes(String(filter[field])));
	}
	if (!checks.length) return true;
	return filter.type === "OR" ? checks.some(Boolean) : checks.every(Boolean);
};

const linkSidesForObjectType = (objectTypeRid: unknown) =>
	ontologyLinks().flatMap((link) =>
		[link.latest.definition.oneSide, link.latest.definition.manySide]
			.filter((side) => side.objectTypeRid === objectTypeRid)
			.map((side) => ({ ...side, linkType: link.latest })),
	);

const objectTypeMatches = (resource: Resource, filter: unknown): boolean => {
	if (!isPlainObject(filter)) return true;
	const matches: boolean[] = [];
	const clauses = Array.isArray(filter.clauses)
		? filter.clauses
		: filter.clauses
			? [filter.clauses]
			: [];
	matches.push(...clauses.map((clause) => objectTypeMatches(resource, clause)));
	const textFields: Record<string, string> = {
		objectTypeDisplayName: resource.name,
		objectTypePluralDisplayName: resource.name,
		objectTypeApiName: resource.name,
		objectTypeId: resource.name,
		objectTypeDescription: resource.description ?? "",
		objectTypeAlias: "",
		displayName: resource.name,
		name: resource.name,
	};
	for (const [field, value] of Object.entries(textFields)) {
		const equals = filter[`${field}Equals`];
		const contains = filter[`${field}Contains`];
		if (typeof equals === "string") matches.push(value === equals);
		if (typeof contains === "string")
			matches.push(value.toLowerCase().includes(contains.toLowerCase()));
	}
	for (const field of ["objectTypeRid", "objectTypeRidEquals"]) {
		if (typeof filter[field] === "string")
			matches.push(
				filter[field] === `ri.ontology.main.object-type.${resource.name}`,
			);
	}
	for (const field of ["datasetRid", "datasourceRid"]) {
		if (typeof filter[field] === "string")
			matches.push(filter[field] === resource.rid);
	}
	if (typeof filter.propertyRid === "string")
		matches.push(
			(schemaOf(resource.rid)?.fields ?? []).some(
				(field) =>
					filter.propertyRid ===
					`ri.ontology.main.property.${resource.name}.${field.name}`,
			),
		);
	for (const field of [
		"propertySecurityGroupRid",
		"mediaSourceRid",
		"sharedPropertyTypeRid",
		"structFieldRid",
	]) {
		if (typeof filter[field] === "string") matches.push(false);
	}
	if (
		Array.isArray(filter.objectTypeGroupRids) &&
		filter.objectTypeGroupRids.length
	)
		matches.push(false);
	if (Array.isArray(filter.statuses) && filter.statuses.length)
		matches.push(filter.statuses.includes("ACTIVE"));
	if (Array.isArray(filter.visibilities) && filter.visibilities.length)
		matches.push(filter.visibilities.includes("PROMINENT"));
	if (typeof filter.text === "string")
		matches.push(
			resource.name.toLowerCase().includes(filter.text.toLowerCase()),
		);
	if (!matches.length) return true;
	return filter.type === "OR" ? matches.some(Boolean) : matches.every(Boolean);
};

const objectTypes = (args: Record<string, unknown>) => {
	const ontologies = Array.isArray(args.ontologyRids) ? args.ontologyRids : [];
	const rids = Array.isArray(args.filterToObjectTypeRids)
		? args.filterToObjectTypeRids
		: [];
	const excluded = Array.isArray(args.excludeObjectTypeRids)
		? args.excludeObjectTypeRids
		: [];
	const matches = ontologyResources().filter(
		(resource) =>
			(!ontologies.length || ontologies.includes(ontology().rid)) &&
			(!rids.length ||
				rids.includes(`ri.ontology.main.object-type.${resource.name}`)) &&
			!excluded.includes(`ri.ontology.main.object-type.${resource.name}`) &&
			objectTypeMatches(resource, args.filter),
	);
	const ordering = isPlainObject(args.ordering)
		? args.ordering
		: isPlainObject(args.sort)
			? args.sort
			: {};
	if (ordering.field === "OBJECT_TYPE_DISPLAY_NAME") {
		const direction = ordering.direction === "DESCENDING" ? -1 : 1;
		matches.sort((a, b) => direction * a.name.localeCompare(b.name));
	}
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
	return {
		__typename: "ObjectTypeVersionPage",
		values: matches
			.slice(offset, offset + size)
			.map((resource) => objectType(resource).latest),
		nextPageToken:
			offset + size < matches.length ? String(offset + size) : null,
		totalNumberOfResults: matches.length,
	};
};

type ActionTypeDef = ReturnType<typeof allActionTypes>[number];

const ruleTypename = (type: string) =>
	`ActionTypeRule_${type.charAt(0).toUpperCase()}${type.slice(1).replace(/Rule$/, "")}`;

const actionRule = (rule: Record<string, any>) => {
	const type = String(rule.type);
	const body = isPlainObject(rule[type]) ? rule[type] : {};
	const objectTypeId =
		typeof body.objectTypeId === "string" ? body.objectTypeId : undefined;
	return {
		__typename: ruleTypename(type),
		objectType: objectTypeId
			? objectTypeByIdentifier({ id: objectTypeId })?.latest
			: undefined,
	};
};

const actionStatusTypename = (status: unknown) => {
	const type = isPlainObject(status) ? String(status.type) : "active";
	return `ActionTypeStatus_${type.charAt(0).toUpperCase()}${type.slice(1)}`;
};

const actionTypeVersion = (action: ActionTypeDef) => {
	const metadata = action.metadata as Record<string, any>;
	const display = metadata.displayMetadata ?? {};
	const icon = display.icon?.blueprint;
	const rules = (action.actionTypeLogic?.logic?.rules ?? []) as Record<
		string,
		any
	>[];
	return {
		__typename: "ActionTypeVersion",
		_id: cid(`ActionTypeVersion:${metadata.rid}`),
		actionTypeRid: metadata.rid,
		apiName: metadata.apiName,
		displayName: display.displayName ?? metadata.apiName,
		description: display.description ?? "",
		status: { __typename: actionStatusTypename(metadata.status) },
		iconV2: {
			__typename: "BlueprintIcon",
			locator: icon?.locator ?? null,
			color: icon?.color ?? "#738091",
		},
		logic: { __typename: "Logic", rules: rules.map(actionRule) },
		actionType: { __typename: "ActionType", rid: metadata.rid },
	};
};

const actionTypeMatches = (
	action: ActionTypeDef,
	filter: unknown,
): boolean => {
	if (!isPlainObject(filter)) return true;
	const metadata = action.metadata as Record<string, any>;
	const display = String(metadata.displayMetadata?.displayName ?? "");
	const matches: boolean[] = [];
	const clauses = Array.isArray(filter.clauses) ? filter.clauses : [];
	matches.push(...clauses.map((clause) => actionTypeMatches(action, clause)));
	if (isPlainObject(filter.nestedActionTypeFilter))
		matches.push(actionTypeMatches(action, filter.nestedActionTypeFilter));
	const contains = (value: string, needle: unknown) =>
		typeof needle === "string" &&
		value.toLowerCase().includes(needle.toLowerCase());
	if (typeof filter.displayNameContains === "string")
		matches.push(contains(display, filter.displayNameContains));
	if (typeof filter.apiNameContains === "string")
		matches.push(contains(String(metadata.apiName), filter.apiNameContains));
	if (typeof filter.parameterNameContains === "string")
		matches.push(
			Object.values(metadata.parameters ?? {}).some(
				(parameter) =>
					isPlainObject(parameter) &&
					contains(String(parameter.id), filter.parameterNameContains),
			),
		);
	if (typeof filter.actionTypeRid === "string")
		matches.push(filter.actionTypeRid === metadata.rid);
	if (typeof filter.affectedObjectTypeRid === "string") {
		const rules = (action.actionTypeLogic?.logic?.rules ?? []) as Record<
			string,
			any
		>[];
		matches.push(
			rules.some(
				(rule) =>
					`ri.ontology.main.object-type.${rule[String(rule.type)]?.objectTypeId}` ===
					filter.affectedObjectTypeRid,
			),
		);
	}
	for (const field of [
		"affectedInterfaceTypeRid",
		"affectedLinkTypeRid",
		"functionRid",
		"inputObjectTypeRid",
		"webhookRid",
		"parameterRid",
		"sectionRid",
		"typeGroupRid",
	])
		if (typeof filter[field] === "string") matches.push(false);
	if (!matches.length) return true;
	return filter.type === "OR" ? matches.some(Boolean) : matches.every(Boolean);
};

const actionTypesPage = (args: Record<string, unknown>) => {
	const ontologies = Array.isArray(args.ontologyRids) ? args.ontologyRids : [];
	const rids = Array.isArray(args.filterToActionTypeRids)
		? args.filterToActionTypeRids
		: [];
	const excluded = Array.isArray(args.excludeActionTypeRids)
		? args.excludeActionTypeRids
		: [];
	const matches = allActionTypes()
		.filter(
			(action) =>
				(!ontologies.length || ontologies.includes(ontology().rid)) &&
				(!rids.length || rids.includes(action.metadata.rid)) &&
				!excluded.includes(action.metadata.rid) &&
				actionTypeMatches(action, args.filter),
		)
		.sort((a, b) =>
			String(a.metadata.displayMetadata.displayName).localeCompare(
				String(b.metadata.displayMetadata.displayName),
			),
		);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(1000, Math.max(1, Number(args.pageSize) || 100));
	return {
		__typename: "ActionTypes",
		values: matches
			.slice(offset, offset + size)
			.map((action) => actionTypeVersion(action)),
		nextPageToken:
			offset + size < matches.length ? String(offset + size) : null,
		totalNumberOfResults: matches.length,
	};
};

const objectTypeByIdentifier = (args: Record<string, unknown>) => {
	const identifier = isPlainObject(args.identifier)
		? (args.identifier.rid ?? args.identifier.id)
		: (args.rid ?? args.id);
	const canonical =
		typeof identifier === "string"
			? canonicalObjectTypeId(identifier)
			: identifier;
	const resource = ontologyResources().find(
		(item) =>
			canonical === item.name ||
			canonical === `ri.ontology.main.object-type.${item.name}` ||
			identifier === item.rid,
	);
	return resource ? objectType(resource) : undefined;
};

const objectsFromRows = (
	resource: Resource,
	rows: Record<string, string>[],
) => {
	const fields = schemaOf(resource.rid)?.fields ?? [];
	if (!fields.length) return [];
	const type = objectType(resource);
	const version = type.latest as Record<string, unknown>;
	const propertyVersions = version.propertiesV2 as Record<string, unknown>[];
	const registered = objectTypeDefs.find((d) => d.id === resource.name);
	const primaryName = registered?.primaryKey ?? fields[0].name;
	const titleName = titleFieldOf(
		fields,
		primaryName,
		registered?.titleProperty,
	);
	return rows.map((row) => {
		const primaryKey = row[primaryName];
		const rid = `ri.phonograph2-objects.main.object.${resource.name}.${encodeURIComponent(primaryKey)}`;
		const properties = fields.map((field) => {
			const raw = row[field.name];
			const kinds: Record<string, string> = {
				INTEGER: "Integer",
				LONG: "Long",
				DOUBLE: "Double",
				FLOAT: "Double",
				BOOLEAN: "Boolean",
				DATE: "Date",
				TIMESTAMP: "Timestamp",
				STRING: "String",
			};
			const kind =
				raw === "" || raw == null ? "Null" : (kinds[field.type] ?? "String");
			const value =
				kind === "Null"
					? null
					: ["Integer", "Double"].includes(kind)
						? Number(raw)
						: kind === "Boolean"
							? raw === "true"
							: raw;
			const propertyRid = `ri.ontology.main.property.${resource.name}.${field.name}`;
			const propertyVersion = propertyVersions.find(
				(property) => property.id === field.name,
			);
			return {
				__typename: `ObjectProperty_${kind}`,
				propertyType: field.type,
				_id: cid(`${rid}:${field.name}`),
				property: {
					...propertyVersion,
					__typename: "ObjectTypeProperty",
					id: field.name,
					rid: propertyRid,
					_id: cid(`ObjectTypeProperty:${propertyRid}`),
				},
				propertyV2: {
					__typename: "ObjectTypeProperty",
					rid: propertyRid,
					_id: cid(`ObjectTypeProperty:${propertyRid}`),
					latest: {
						...propertyVersion,
						__typename: "ObjectTypePropertyVersion",
						id: field.name,
						apiName: field.name,
						displayName: field.name,
						objectTypeProperty: {
							rid: propertyRid,
							_id: cid(`ObjectTypeProperty:${propertyRid}`),
						},
					},
				},
				value: {
					__typename: `ObjectPropertyValue_${kind}`,
					value,
					valueV2: value,
					formatted: String(value ?? ""),
					formattedValue: String(value ?? ""),
				},
			};
		});
		return {
			__typename: "ObjectBranch",
			_id: cid(`ObjectBranch:${rid}`),
			rid,
			title: String(row[titleName] || primaryKey),
			type,
			primaryKey: properties[fields.findIndex((f) => f.name === primaryName)],
			properties,
			object: {
				__typename: "Object",
				rid,
				favorited: favoriteRids.get(rid) ?? null,
				title: String(row[titleName] || primaryKey),
				type,
				_id: cid(`Object:${rid}`),
			},
		};
	});
};

const datasetObjects = (resource: Resource) =>
	objectsFromRows(resource, recordsNow(resource.rid));

const objectKeys = (resource: Resource) => {
	const fields = schemaOf(resource.rid)?.fields ?? [];
	const registered = objectTypeDefs.find((d) => d.id === resource.name);
	const primaryName = registered?.primaryKey ?? fields[0]?.name ?? "";
	const titleName = titleFieldOf(
		fields,
		primaryName,
		registered?.titleProperty,
	);
	return { primaryName, titleName };
};

const objectByPrimaryKey = async (resource: Resource, value: string) => {
	const { primaryName } = objectKeys(resource);
	const row = await findRecord(resource.rid, primaryName, value);
	return row ? objectsFromRows(resource, [row])[0] : undefined;
};

const objectPage = async (
	resource: Resource,
	search: string,
	offset: number,
	size: number,
) => {
	const { primaryName, titleName } = objectKeys(resource);
	const query = {
		text: search,
		columns: [...new Set([titleName, primaryName])].filter(Boolean),
	};
	const [total, rows] = await Promise.all([
		countRecords(resource.rid, query),
		pageRecords(resource.rid, {
			offset,
			size,
			search: query,
			key: primaryName,
		}),
	]);
	return {
		__typename: "ObjectPage",
		values: objectsFromRows(resource, rows),
		nextPageToken: offset + size < total ? String(offset + size) : null,
		totalNumberOfResults: total,
	};
};

const maxRememberedObjects = 200;

const prefetchedObjects = new Map<string, Record<string, string>>();

const objectByRid = (args: Record<string, unknown>) => {
	if (typeof args.rid !== "string") return undefined;
	const resource = ontologyResources().find((item) =>
		(args.rid as string).startsWith(
			`ri.phonograph2-objects.main.object.${item.name}.`,
		),
	);
	if (!resource) return undefined;
	const prefetched = prefetchedObjects.get(args.rid);
	if (prefetched) return objectsFromRows(resource, [prefetched])[0];
	if (isVirtual(resource.rid)) return undefined;
	return datasetObjects(resource).find((object) => object.rid === args.rid);
};

const objectEntity = (args: Record<string, unknown>) => {
	const object = objectByRid(args);
	return object
		? {
				...object,
				...object.object,
				favorited: favoriteRids.get(object.rid) ?? null,
				branch: object,
			}
		: undefined;
};

const propertyMatches = (
	property: Record<string, unknown>,
	where: unknown,
): boolean => {
	if (!isPlainObject(where)) return true;
	if (
		Array.isArray(where.and) &&
		!where.and.every((clause) => propertyMatches(property, clause))
	)
		return false;
	if (
		Array.isArray(where.or) &&
		!where.or.some((clause) => propertyMatches(property, clause))
	)
		return false;
	if (isPlainObject(where.not) && propertyMatches(property, where.not))
		return false;
	const metadata = isPlainObject(property.property) ? property.property : {};
	if (Array.isArray(where.rids) && !where.rids.includes(metadata.rid))
		return false;
	if (
		where.isHidden === true ||
		where.isPrimitive === false ||
		where.isProminent === true
	)
		return false;
	const type = String(
		property.propertyType ??
			String(property.__typename).replace("ObjectProperty_", ""),
	).toUpperCase();
	return (
		!Array.isArray(where.propertyTypes) || where.propertyTypes.includes(type)
	);
};

const syntheticModelResourceMetadata = (rid: string, name = "Demo model") => ({
	__typename: "ResourceMetadata",
	_id: cid(`ResourceMetadata:${rid}`),
	rid,
	name,
	alias: "",
	description: "Synthetic tabular model for the model asset screen.",
	path: `/Foundry/Home/Demo Project/${name}`,
	autosaved: false,
	openUrl: `/workspace/model/info/${rid}/master/1`,
	visibility: "NORMAL",
	favorited: null,
	trashedStatus: "NOT_TRASHED",
	isEndorsed: false,
	isProtected: false,
	statusInfo: null,
	type: {
		__typename: "ResourceTypeMetadata",
		service: "models",
		type: "model",
		name: "Model",
		iconName: "model",
	},
	created: { time: "2026-11-01T09:00:00.000Z", user: user() },
	modified: { time: "2026-11-01T09:00:00.000Z", user: user() },
	lastModifiedAt: "2026-11-01T09:00:00.000Z",
	createdAt: "2026-11-01T09:00:00.000Z",
	createdBy: user(),
	modifiedBy: user(),
	projectRid: "ri.compass.main.folder.proj-demo",
	project: resourceMetadata(byRid("ri.compass.main.folder.proj-demo") ?? resources[0], false),
	parent: resourceMetadata(byRid("ri.compass.main.folder.proj-demo") ?? resources[0], false),
	ancestors: [],
	branches: [],
	branch: {
		__typename: "ResourceBranch",
		_id: cid(`ResourceBranch:${rid}:master`),
		branchName: "master",
		name: "master",
		actionLinks: [],
	},
	actionLinks: [],
	permissions: {
		__typename: "ResourcePermissions",
		_id: cid(`ResourcePermissions:${rid}`),
		canShare: true,
		canShareLink: true,
		canEdit: true,
		canView: true,
		canOpenLink: true,
	},
});

const lookupResource = (args: Record<string, unknown>) => {
	ensureMcpCompassResources();
	const identifier = isPlainObject(args.identifier)
		? args.identifier.rid
		: (args.rid ?? args.resourceRid);
	const resource =
		typeof identifier === "string" ? byRid(identifier) : undefined;
	if (!resource) {
		if (typeof identifier === "string" && (registryModel(identifier) || modelVersionsOf(identifier).length))
			return modelResourceMetadata(identifier);
		return typeof identifier === "string"
			? monitorResourceMetadata(identifier)
			: undefined;
	}
	viewedResources.set(resource.rid, new Date().toISOString());
	return resourceMetadata(resource);
};

const modelResourceMetadata = (rid: string) => {
	const resource = byRid(rid);
	if (resource) return resourceMetadata(resource);
	const model = registryModel(rid);
	if (!model) return syntheticModelResourceMetadata(rid, rid.split(".").at(-1));
	return resourceMetadata({
		rid: model.rid,
		name: model.name,
		type: "model",
		parent: null,
		createdBy: model.createdBy,
		createdAt: model.createdAt,
		updatedAt: model.createdAt,
		description: model.description,
	});
};

const modelBranchNames = (rid: string) => {
	const names = registryModel(rid)?.branches ?? [];
	if (names.includes("master")) return names;
	return modelVersionsOf(rid).length || (!names.length && byRid(rid)?.type === "model")
		? [...names, "master"]
		: names;
};

const modelBranch = (modelRid: string, name: string) => ({
	__typename: "ModelBranch",
	_id: cid(`ModelBranch:${modelRid}:${name}`),
	name,
	rid: `ri.models.main.model-branch.${modelRid.split(".").at(-1) ?? "model"}-${name}`,
	versions: {
		__typename: "ModelVersionPage",
		values: [...new Set([
			...(name === "master"
				? modelVersionsOf(modelRid).toSorted((a, b) => b.version - a.version).map((version) => version.rid)
				: []),
			...versionsOf(modelRid, name).map((version) => version.rid),
		])].map((rid) => modelVersion(modelRid, rid, name)),
		nextPageToken: null,
	},
	jobSpec: {
		__typename: "JobSpec",
		_id: cid(`JobSpec:${modelRid}:${name}`),
		permissions: {
			__typename: "JobSpecPermissions",
			_id: cid(`JobSpecPermissions:${modelRid}:${name}`),
			canRun: true,
		},
		staleness: {
			__typename: "ModelStaleness",
			inputsStale: false,
			jobSpecStale: false,
		},
	},
	directDeployment: explicitNull,
});

const modelLineage = (value: unknown, trained: boolean) => {
	if (isPlainObject(value)) return value;
	return {
		__typename: "FoundryProducedModel",
		catalogDatasetInputs: [],
		modelVersionInputs: [],
		trainingCode: trained
			? { __typename: "FoundryModelTrainingCode_ModelStudio", configVersionV2: null, configVersion: null }
			: null,
	};
};

const modelVersion = (modelRid: string, versionRid: string, branch = "master") => {
	const saved = registryVersion(versionRid);
	const registered = saved?.modelRid === modelRid ? saved : undefined;
	const published = trainedVersionOf(versionRid);
	const trained = published?.modelRid === modelRid ? published : undefined;
	const name = registered?.branch ?? branch;
	return {
		__typename: "ModelVersion",
		_id: cid(`ModelVersion:${modelRid}:${versionRid}`),
		rid: versionRid,
		version: trained?.version ?? registered?.semver ?? versionRid,
		created: {
			__typename: "Attribution",
			time: trained?.createdAt ?? registered?.createdAt,
			user: user(),
		},
		experiment: experimentNode(versionRid),
		branch: {
			__typename: "ModelBranch",
			_id: cid(`ModelBranch:${modelRid}:${name}`),
			name,
		},
		model: { __typename: "Model", rid: modelRid, _id: cid(`Model:${modelRid}`) },
		modelLineage: modelLineage(registered?.modelLineage, Boolean(trained)),
		submissions: [],
		evaluationSets: [],
		modelStateFilesMetadata: [],
		modelMiceDockerWeightsLayerLocators: [],
		modelMiceBuildStatus: null,
		isMiceCompatible: registered?.isMiceCompatible ?? Boolean(trained),
		lmsRegistrationEligibility: { __typename: "ModelRegistrationEligibility", canRegister: false },
		publishStatus: registered?.publishStatus ?? { __typename: "ModelVersionPublishStatus_Succeeded" },
		versionNotes: registered?.versionNotes ?? (trained
			? `Trained by Model Studio with ${trained.trainerType} on ${trained.trainedRows} rows`
			: ""),
		modelAdapterConfig: registered?.modelAdapterConfig ?? [],
		modelApi: registered?.modelApi ?? { __typename: "ModelApi", inputs: [], outputs: [] },
		modelJsonApi: registered?.modelJsonApi ?? { __typename: "ModelJsonApi", inputs: [], outputs: [] },
		environment: {
			__typename: "ModelSolvedCondaPipEnvironment",
			adapterLibrary: { __typename: "ModelAdapterLibrary", repositoryRid: null, version: "1.0.0", name: trained && !registered ? "demo" : "local" },
			condaConstraints: [],
			condaPackages: [],
			pipConstraints: [],
			pipPackages: [],
		},
		latestRegisteredModelAdapter: null,
		modelAdapter: null,
	};
};

const modelEntity = (args: Record<string, unknown>) => {
	const rid = String(args.modelRid ?? args.rid ?? "");
	const names = modelBranchNames(rid);
	if (!registryModel(rid) && !names.length) return explicitNull;
	const defaultName = names.includes("master") ? "master" : names[0] ?? "master";
	const defaultBranch = modelBranch(rid, defaultName);
	return {
		__typename: "Model",
		_id: cid(`Model:${rid}`),
		rid,
		metadata: modelResourceMetadata(rid),
		creationSource: { __typename: "ImportedModelSource" },
		defaultBranch,
		branches: names.map((name) => modelBranch(rid, name)),
	};
};

const modelStudioEntity = (args: Record<string, unknown>) => {
	const rid = String(args.rid ?? "");
	const resource = rid ? byRid(rid) : undefined;
	if (!resource) return undefined;
	viewedResources.set(resource.rid, new Date().toISOString());
	return {
		__typename: "ModelStudio",
		rid: resource.rid,
		name: resource.name,
		resourceMetadata: resourceMetadata(resource),
		_id: cid(`ModelStudio:${resource.rid}`),
	};
};

const lookupObjectType = (args: Record<string, unknown>) => {
	const object = objectTypeByIdentifier(args);
	if (typeof object?.rid === "string")
		viewedResources.set(object.rid, new Date().toISOString());
	return object;
};

const lookupObject = (args: Record<string, unknown>) => {
	const object = objectEntity(args);
	if (object) viewedResources.set(object.rid, new Date().toISOString());
	return object;
};

const recentResources = (args: Record<string, unknown>) => {
	const filter = isPlainObject(args.filter) ? args.filter : {};
	const types = Array.isArray(filter.types)
		? filter.types
		: filter.types
			? [filter.types]
			: [];
	const resourceTypes = Array.isArray(filter.resourceTypes)
		? filter.resourceTypes
		: [];
	return [...viewedResources]
		.sort((a, b) => b[1].localeCompare(a[1]))
		.flatMap(([rid, viewedAt]) => {
			const resource = byRid(rid);
			if (
				resource &&
				(!types.length || types.includes("RESOURCE")) &&
				(!resourceTypes.length ||
					resourceTypeNames(resource).some((type) =>
						resourceTypes.includes(type),
					))
			)
				return [
					{
						__typename: "RecentWithTimestamp",
						viewedAt,
						recent: resourceMetadata(resource),
					},
				];
			if (
				(!types.length && !resourceTypes.length) ||
				types.includes("OBJECT")
			) {
				const object = objectEntity({ rid });
				if (object)
					return [
						{ __typename: "RecentWithTimestamp", viewedAt, recent: object },
					];
			}
			if (
				(types.length || resourceTypes.length) &&
				!types.includes("OBJECT_TYPE")
			)
				return [];
			if (resource) return [];
			const object = objectTypeByIdentifier({ rid });
			return object
				? [{ __typename: "RecentWithTimestamp", viewedAt, recent: object }]
				: [];
		})
		.slice(0, Math.min(1000, Math.max(0, Number(args.limit ?? 100) || 0)));
};

const legacySubscribedChannelIds =
	(await kvGet<string[]>("graphql-gateway", "subscribed-channels")) ?? [];
const subscribedChannelsByUser: Record<string, string[]> =
	(await kvGet<Record<string, string[]>>(
		"graphql-gateway",
		"subscribed-channels-by-user",
	)) ?? {};
const subscribedOf = (userId = currentUser().id): Set<string> => {
	let list = subscribedChannelsByUser[userId];
	if (!list) {
		list =
			Object.keys(subscribedChannelsByUser).length === 0
				? [...legacySubscribedChannelIds]
				: [];
		subscribedChannelsByUser[userId] = list;
	}
	return new Set(list);
};
const communicationChannels = (userId = currentUser().id) => {
	const set = subscribedOf(userId);
	return [
		{
			__typename: "CommunicationChannel",
			_id: cid("communication:ANNOUNCEMENTS_GENERAL"),
			id: "ANNOUNCEMENTS_GENERAL",
			name: "Foundry newsletter",
			description: "Foundry product announcements",
			subscribed: set.has("ANNOUNCEMENTS_GENERAL"),
		},
	];
};
const saveSubscriptions = kvWriter(
	"graphql-gateway",
	"subscribed-channels-by-user",
	() => subscribedChannelsByUser,
);

const sendWelcome = (channel: { name: string }) => {
	if (!me.email) return;
	sendMail({
		to: me.email,
		subject: `you are subscribed to the ${channel.name}`,
		text: `hello ${me.displayName},\n\nyou are now subscribed to the ${channel.name} on ${org.name}. you can unsubscribe from the homepage at any time.\n`,
	});
};

const welcomeNew = (before: Set<string>, userId: string) => {
	for (const channel of communicationChannels(userId))
		if (channel.subscribed && !before.has(channel.id)) sendWelcome(channel);
};

const applicationIds = new Set(Object.keys(applicationRoutes));

const walkthroughMetricView = (
	walkthroughRid: string,
	entry: WalkthroughUserMetricEntry,
) => ({
	__typename: "AipAssistWalkthroughUserMetric",
	_id: cid(`AipAssistWalkthroughUserMetric:${walkthroughRid}:${entry.userId}`),
	user: principalById({ id: entry.userId }) ?? user(),
	lastInteraction: entry.lastInteraction,
	startedTime: entry.startedTime,
	status: {
		...entry.status,
		_id: cid(
			`${entry.status.__typename}:${walkthroughRid}:${entry.userId}`,
		),
	},
	hasAcknowledgedMetricsCompliance: entry.hasAcknowledgedMetricsCompliance,
});

const walkthroughAggregatedMetricsView = (walkthroughRid: string) => {
	const counts: Record<string, number> = {
		COMPLETED: 0,
		IN_PROGRESS: 0,
		PAUSED: 0,
		QUIT: 0,
	};
	for (const entry of listWalkthroughMetrics(walkthroughRid)) {
		switch (entry.status.__typename) {
			case "AipAssistWalkthroughCompleted":
				counts.COMPLETED++;
				break;
			case "AipAssistWalkthroughInProgress":
				counts.IN_PROGRESS++;
				break;
			case "AipAssistWalkthroughPaused":
				counts.PAUSED++;
				break;
			case "AipAssistWalkthroughQuit":
				counts.QUIT++;
				break;
		}
	}
	return {
		__typename: "AipAssistWalkthroughAggregatedMetrics",
		_id: cid(`AipAssistWalkthroughAggregatedMetrics:${walkthroughRid}`),
		statuses: Object.entries(counts).map(([status, count]) => ({
			__typename: "AipAssistWalkthroughStatusMetric",
			_id: cid(`AipAssistWalkthroughStatusMetric:${walkthroughRid}:${status}`),
			status,
			count,
		})),
	};
};

const walkthroughGraphqlNode = (rid: string) => {
	const res = byRid(rid);
	const def = getWalkthroughDefinition(rid);
	const defaultLocale = def?.settings?.defaultLocale ?? "en";
	const nameMap = def?.name ?? { [defaultLocale]: res?.name ?? "Walkthrough" };
	const descMap =
		def?.description ??
		(res?.description ? { [defaultLocale]: res.description } : {});
	const icon = def?.icon;
	const iconV2 =
		icon?.type === "custom"
			? {
					__typename: "AipAssistCustomIcon",
					_id: cid(`AipAssistCustomIcon:${rid}`),
					image: icon.custom?.image ?? icon.custom?.base64Image ?? "",
				}
			: {
					__typename: "BlueprintIcon",
					_id: cid(`BlueprintIcon:${rid}`),
					color: icon?.type === "blueprint" ? icon.blueprint.color : "#2D72D2",
					locator:
						icon?.type === "blueprint" ? icon.blueprint.locator : "learning",
				};
	return {
		__typename: "AipAssistWalkthrough",
		_id: cid(`AipAssistWalkthrough:${rid}`),
		rid,
		defaultLocale,
		published: def?.settings?.published ?? true,
		captureMetrics: Boolean(def?.settings?.complianceSettings),
		name: Object.entries(nameMap).map(([locale, value]) => ({
			__typename: "AipAssistLocalizedString",
			_id: cid(`AipAssistLocalizedString:${rid}:name:${locale}`),
			locale,
			value,
		})),
		description: Object.entries(descMap).map(([locale, value]) => ({
			__typename: "AipAssistLocalizedString",
			_id: cid(`AipAssistLocalizedString:${rid}:desc:${locale}`),
			locale,
			value,
		})),
		iconV2,
		permissions: {
			__typename: "AipAssistWalkthroughPermissions",
			_id: cid(`AipAssistWalkthroughPermissions:${rid}`),
			canEdit: true,
			canViewMetrics: true,
		},
		userMetric: walkthroughMetricView(rid, getUserWalkthroughMetric(rid)),
		aggregatedMetrics: walkthroughAggregatedMetricsView(rid),
	};
};

const walkthroughsForApplication = (applicationRid: string) =>
	walkthroughRidsForApplication(applicationRid).map((rid) =>
		walkthroughGraphqlNode(rid),
	);

const workspaceApplication = (args: Record<string, unknown>) => {
	if (typeof args.rid !== "string") return undefined;
	const id = args.rid.replace(/^ri\.workspace\.\.application\./, "");
	if (args.rid === id || !applicationIds.has(id)) return undefined;
	return {
		__typename: "WorkspaceApplication",
		_id: cid(`app:${id}`),
		id,
		rid: args.rid,
		favorited: favoriteRids.get(args.rid) ?? null,
		aipAssistWalkthroughs: walkthroughsForApplication(args.rid),
	};
};

const favoriteItems = (args: Record<string, unknown>) => {
	const filter = isPlainObject(args.filter) ? args.filter : {};
	const types = Array.isArray(filter.types)
		? filter.types
		: filter.types
			? [filter.types]
			: [];
	const resourceTypes = Array.isArray(filter.resourceTypes)
		? filter.resourceTypes
		: [];
	return [...favoriteRids.keys()].flatMap((rid): Record<string, unknown>[] => {
		const application = workspaceApplication({ rid });
		if (
			application &&
			!resourceTypes.length &&
			(!types.length || types.includes("WORKSPACE_APPLICATION"))
		)
			return [application];
		const resource = byRid(rid);
		if (
			resource &&
			(!types.length || types.includes("RESOURCE")) &&
			(!resourceTypes.length ||
				resourceTypeNames(resource).some((type) =>
					resourceTypes.includes(type),
				))
		)
			return [resourceMetadata(resource)];
		if ((!types.length && !resourceTypes.length) || types.includes("OBJECT")) {
			const object = objectEntity({ rid });
			if (object) return [object];
		}
		if (
			(types.length || resourceTypes.length) &&
			!types.includes("OBJECT_TYPE")
		)
			return [];
		const object = ontologyResources().find(
			(item) => rid === `ri.ontology.main.object-type.${item.name}`,
		);
		return object ? [objectType(object)] : [];
	});
};

const updateFavorite = (args: Record<string, unknown>, favorite: boolean) => {
	if (typeof args.rid !== "string") return undefined;
	const resource = byRid(args.rid);
	const object = ontologyResources().find(
		(item) => args.rid === `ri.ontology.main.object-type.${item.name}`,
	);
	const instance = objectByRid(args);
	const application = workspaceApplication(args);
	if (!resource && !object && !instance && !application) return undefined;
	if (favorite) favoriteRids.set(args.rid, new Date().toISOString());
	else favoriteRids.delete(args.rid);
	saveFavorites();
	if (application) return workspaceApplication(args);
	if (instance) return objectEntity(args);
	return resource ? resourceMetadata(resource) : objectType(object as Resource);
};

const containingProject = (resource: Resource | undefined) => {
	if (!resource) return undefined;
	return resource.type === "compass-project"
		? resource
		: ancestry(resource)
				.reverse()
				.find((item) => item.type === "compass-project");
};

const projectEntity = (resource: Resource | undefined) => {
	const project = containingProject(resource);
	if (!project) return undefined;
	return {
		__typename: "Project",
		rid: project.rid,
		_id: cid(`Project:${project.rid}`),
		metadata: resourceMetadata(project, false),
		primaryContact: user(),
	};
};

const projectConstraints = (project: Resource | undefined) => {
	const { cbacMarkingConstraint, mandatoryMarkingConstraints } = (project ? projectMetadata(project.rid) : {}) as {
		cbacMarkingConstraint?: { markingIds?: string[] };
		mandatoryMarkingConstraints?: Array<{ type: string; markingIds: string[] }>;
	};
	const [constraint] = mandatoryMarkingConstraints ?? [];
	return {
		classificationConstraint: { banner: { markingIds: cbacMarkingConstraint?.markingIds ?? [] } },
		markingConstraint: constraint?.markingIds
			? {
					__typename: "ProjectMarkingConstraint",
					type: constraint.type,
					markingCount: constraint.markingIds.length,
					markings: constraint.markingIds.map((id) => ({ __typename: "Marking", id, _id: cid(`Marking:${id}`) })),
				}
			: { markings: [] },
	};
};

const projectPreview = (resource: Resource | undefined) => {
	const project = containingProject(resource);
	if (!project) return undefined;
	return lazyFields(
		{
			__typename: "ProjectPreview",
			rid: project.rid,
			projectRid: project.rid,
			projectName: project.name,
			projectDescription: project.description ?? "",
			projectMarkings: [],
			projectTags: [],
			_id: cid(`ProjectPreview:${project.rid}`),
			primaryContact: user(),
		},
		{
			projectRoleGrants: () => resourceRoleGrants(project.rid),
			inheritedRoleGrants: () => 
				compassState.roleGrants[project.rid] || !project.parent
					? []
					: resourceRoleGrants(project.rid, effectiveGrants(project.parent)),
		},
	);
};

const compassRoleSetBase = () =>
	lazyFields(
		{
			__typename: "RoleSet",
			id: "compass",
			name: "Default roles",
			description: "Owner, Editor, Viewer and Discoverer.",
			context: "PROJECT",
			_id: cid("RoleSet:compass"),
		},
		{ organization: () => organization() },
	);

const compassRoleNode = (id: string) => {
	const role = compassBuiltInRoles.find((item) => item.id === id);
	return lazyFields(
		{
			__typename: "Role",
			id,
			name: role?.displayName ?? id,
			description: role?.description ?? "",
			operationCount: role?.operations.length ?? 0,
			_id: cid(`Role:${id}`),
		},
		{
			operations: () =>
				(role?.operations ?? []).map((op) => ({
					__typename: "CuratedOperation",
					id: op,
				})),
			roleSet: () => compassRoleSetBase(),
		},
	);
};

const compassRoleSet = () =>
	lazyFields(compassRoleSetBase(), {
		roles: () => compassBuiltInRoles.map((role) => compassRoleNode(role.id)),
	});

const resourceRoleGrants = (rid: string, grants = grantsOf(rid)) => {
	const byPrincipal = new Map<string, { type: string; roles: string[] }>();
	for (const grant of grants) {
		if (grant.principal.type === "EVERYONE") continue;
		const entry = byPrincipal.get(grant.principal.id) ?? {
			type: grant.principal.type,
			roles: [],
		};
		if (!entry.roles.includes(grant.role)) entry.roles.push(grant.role);
		byPrincipal.set(grant.principal.id, entry);
	}
	return [...byPrincipal].flatMap(([id, entry]) => {
		const principal = principalById({ id });
		if (!principal) return [];
		return [
			{
				__typename: "ResourceRoleGrant",
				principal,
				roles: entry.roles.map(compassRoleNode),
				access: {
					__typename: "PrincipalResourceAccess",
					satisfiesMandatoryControls: true,
					_id: cid(`PrincipalResourceAccess:${id}:${rid}`),
				},
				_id: cid(`ResourceRoleGrant:${rid}:${id}`),
			},
		];
	});
};

const everyoneRolesOf = (rid: string) =>
	grantsOf(rid)
		.filter((grant) => grant.principal.type === "EVERYONE")
		.map((grant) => compassRoleNode(grant.role));

const principalResourceAccess = (resource: Resource) => {
	const roles = resourceMetadata(resource, false).userRoles as Record<
		string,
		unknown
	>[];
	const current = currentUser();
	return {
		__typename: "PrincipalResourceAccess",
		_id: cid(`PrincipalResourceAccess:${current.id}:${resource.rid}`),
		principal: user(),
		satisfiesMandatoryControls: true,
		effectiveRoles: roles.map((role) => ({
			role: {
				...role,
				roleSet: {
					__typename: "RoleSet",
					id: "compass",
					_id: cid("RoleSet:compass"),
					roles,
				},
			},
		})),
	};
};

const principalById = (args: Record<string, unknown>) => {
	const principal = principals.find((item) => item.id === args.id);
	if (principal?.id === currentUser().id) return user();
	if (principal?.type === "user")
		return {
			attributes: [],
			__typename: "User",
			id: principal.id,
			firstName: principal.displayName,
			fullName: principal.displayName,
			displayName: principal.displayName,
			email: principal.email,
			realm: {
				__typename: "PrincipalRealm",
				id: "fossantir",
				name: org.name,
				_id: cid("PrincipalRealm:fossantir"),
			},
			groupsIncludingTransitive: [],
			username: principal.username,
			imageUrl: avatarUrl(principal.id),
			initials: principal.displayName.slice(0, 1).toUpperCase(),
			isAipEnabled: aipEnabled(),
			permissions: {
				__typename: "UserPermissions",
				isCurrentUser: false,
			},
			organization: organization(),
			_id: cid(`User:${principal.id}`),
		};
	if (principal?.type !== "group") return undefined;
	return lazyFields(
		{
			__typename: "Group",
			id: principal.id,
			name: principal.displayName,
			displayName: principal.displayName,
			attributes: [],
			realm: {
				__typename: "PrincipalRealm",
				id: "fossantir",
				name: org.name,
				_id: cid("PrincipalRealm:fossantir"),
			},
			_id: cid(`Group:${principal.id}`),
		},
		{
			membersIncludingTransitive: () =>
				userSnapshot
					.filter(
						(member) =>
							member.status === "active" &&
							(principal.id === EVERYONE_GROUP_ID || member.groups.includes(principal.id)),
					)
					.flatMap((member) => principalById({ id: member.id }) ?? []),
		},
	);
};

const searchPrincipals = (args: Record<string, unknown>) => {
	const filter = isPlainObject(args.filter) ? args.filter : {};
	const types = Array.isArray(filter.principalTypes)
		? filter.principalTypes
		: [];
	const realms = Array.isArray(filter.realms) ? filter.realms : [];
	const query = String(args.query ?? "")
		.trim()
		.toLowerCase();
	const matches = principals.filter(
		(principal) =>
			(!types.length || types.includes(principal.type.toUpperCase())) &&
			(!realms.length || realms.includes("fossantir")) &&
			(!query ||
				[
					principal.displayName,
					principal.username,
					principal.email,
					principal.id,
				].some((value) => value.toLowerCase().includes(query))),
	);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(100, Math.max(1, Number(args.pageSize) || 20));
	return {
		__typename: "PrincipalPage",
		values: matches
			.slice(offset, offset + size)
			.map((principal) => principalById({ id: principal.id })),
		nextPageToken: offset + size < matches.length ? offset + size : null,
	};
};

const healthMetadata = (rid: string) => {
	const resource = byRid(rid);
	return resource ? resourceMetadata(resource) : null;
};

const projectNameVariable = {
	__typename: "ProjectTemplateVariable",
	id: "name",
	description: "Project name",
	variableType: {
		__typename: "ProjectTemplateVariableType_String",
		defaultValue: "",
	},
};
const homeNamespaceRid = linterHomeNamespaceRid;
const homeNamespaceId = cid("Namespace:home");
const workspaceNamespaceRid = "ri.compass.main.folder.proj-demo";
const namespaceRids = [homeNamespaceRid, workspaceNamespaceRid];

const linterScopeView = (scope: LinterResourceScope) => {
	if (scope.kind === "ontology")
		return {
			__typename: "LinterOntologyScope",
			ontologies: scope.ontologyRids.map((rid) => ({ rid, _id: cid(`Ontology:${rid}`) })),
		};
	if (scope.kind === "project")
		return {
			__typename: "LinterProjectScope",
			projects: scope.projectRids.map((rid) => ({ rid, _id: cid(`Project:${rid}`) })),
		};
	if (scope.kind === "monitoringView")
		return {
			__typename: "LinterMonitoringViewScope",
			monitoringViews: scope.monitoringViewRids.map((rid) => ({
				rid,
				_id: cid(`MonitoringView:${rid}`),
			})),
		};
	if (scope.kind === "portfolio")
		return {
			__typename: "LinterPortfolioScope",
			portfolio: { rid: scope.portfolioRid, _id: cid(`ProjectPortfolio:${scope.portfolioRid}`) },
		};
	return {
		__typename: "LinterNamespaceScope",
		namespace: { rid: scope.namespaceRid, _id: cid(`Namespace:${scope.namespaceRid}`) },
	};
};

const linterRuleScopeView = (scope: LinterRuleScope) => ({
	__typename: "LinterRuleScope",
	...scope,
});

const linterAutomationView = (scheduleRid: unknown) => ({
	__typename: "LinterAutomationConfig",
	...linterAutomationConfig(scheduleRid),
	_id: cid(`LinterAutomationConfig:${String(scheduleRid)}`),
});

const linterSweepView = (sweep: LinterSweep) => ({
	__typename: "LinterSweep",
	...sweep,
	stats: {
		__typename: "LinterSweepStats",
		recommendationStats: sweep.stats.recommendationStats.map((entry) => ({
			__typename: "LinterRecommendationStatsForRule",
			rule: entry.rule,
			stats: { __typename: "LinterRecommendationStats", ...entry.stats },
		})),
		impactStats: sweep.stats.impactStats.map((entry) => ({
			__typename: "LinterImpactStatsForRule",
			rule: entry.rule,
			stats: { __typename: "LinterImpactStats", ...entry.stats },
		})),
	},
	ruleStatus: sweep.ruleStatus.map((entry) => ({
		__typename: "LinterRuleStatus",
		...entry,
	})),
	_id: cid(`LinterSweep:${sweep.rid}`),
});

const linterScheduleView = (schedule: LinterSweepSchedule) => ({
	__typename: "LinterSweepSchedule",
	rid: schedule.rid,
	name: schedule.name,
	description: schedule.description,
	enabled: schedule.enabled,
	namespace: { rid: schedule.namespaceRid, _id: cid(`Namespace:${schedule.namespaceRid}`) },
	sweeps: {
		values: schedule.sweeps.map(linterSweepView),
		nextPageToken: null,
	},
	ruleScope: linterRuleScopeView(schedule.ruleScope),
	resourceScope: linterScopeView(schedule.resourceScope),
	automationConfig: linterAutomationView(schedule.rid),
	updated: {
		__typename: "Attribution",
		time: schedule.updatedAt,
		user: { id: me.id, _id: cid(`User:${me.id}`) },
	},
	_id: cid(`LinterSweepSchedule:${schedule.rid}`),
});

const linterScheduleViews = async () => {
	const readable = await linterReadable();
	return listLinterSchedules().filter(readable.sweep).map(linterScheduleView);
};

const linterScheduleByRid = async (rid: unknown) => {
	const schedule = getLinterSchedule(rid);
	if (!schedule || !(await linterReadable()).sweep(schedule)) return undefined;
	return linterScheduleView(schedule);
};

const namespace = (args?: { rid?: unknown }) => {
	const rid = String(args?.rid ?? homeNamespaceRid);
	const resource = byRid(rid) ?? byRid(homeNamespaceRid);
	const isHome = rid === homeNamespaceRid;
	return {
	templates: [
		{
			__typename: "ProjectTemplate",
			rid: "ri.compass.main.project-template.blank",
			_id: cid("ProjectTemplate:blank"),
			name: "Blank project",
			description: "Create an empty project.",
			permissions: { canDeploy: true },
			variables: [projectNameVariable],
			newGroups: [],
			newProject: {
				__typename: "ProjectTemplateProject",
				name: {
					__typename: "ProjectTemplateStringWithTemplateVariables",
					value: [projectNameVariable],
				},
				description: { __typename: "ProjectTemplateDescription_Unset" },
				defaultRoles: {
					__typename: "ProjectTemplateDefaultRoles_Fixed",
					roles: [],
				},
				organizationMarkings: {
					__typename: "ProjectTemplateOrganizationMarkings_Fixed",
					organizations: [organization().marking],
				},
				markings: { __typename: "ProjectTemplateMarkings_Fixed", markings: [] },
				markingConstraint: {
					__typename: "ProjectTemplateMarkingConstraint_Fixed",
					markings: [],
					type: "CONJUNCTIVE",
				},
				roleGrants: {
					__typename: "ProjectTemplateRoleGrants_Fixed",
					roleGrants: [],
				},
				portfolio: { __typename: "ProjectTemplatePortfolio_Unset" },
			},
		},
	],
	__typename: "Namespace",
	retentionPolicies: retentionPoliciesView(),
	dataLifetimeRetentionPolicies: [dataLifetimeRetentionPoliciesView()],
	ontologies: [ontology()],
	rid,
	_id: isHome ? homeNamespaceId : cid(`Namespace:${rid}`),
	metadata: Object.assign(resourceMetadata(resource as Resource, false), {
		markings: [
			{
				__typename: "MarkingInfo",
				disjunctiveInheritedConjunctively: false,
				isDirectlyApplied: true,
				marking: organization().marking,
			},
		],
	}),
	permissions: {
		__typename: "NamespacePermissions",
		canCreateProject: true,
		canPromoteInNamespace: true,
		canManage: true,
		canCreateProjectTemplate: false,
		canInstallMarketplaceProduct: true,
		canGetInferenceRunInfo: true,
		canCreateValueTypes: true,
		_id: cid(`NamespacePermissions:${rid}`),
	},
	portfolios: { values: [], nextPageToken: null },
	roleSets: [],
	linterSweepSchedules: isHome ? linterScheduleViews() : [],
};
};

const containerVersionView = (version: (typeof versions)[number]) => {
	const spec = (version.spec ?? {}) as {
		runtime?: {
			environmentVariables?: Record<string, string>;
			idleTimeout?: string;
			resourcesV2?: { cpu?: number; gpu?: number };
		};
	};
	const runtime = spec.runtime ?? {};
	return {
		__typename: "ContainerVersion",
		_id: cid(`ContainerVersion:${version.versionId}`),
		id: version.versionId,
		createdAt: version.createdAt,
		branch: version.branch,
		container: {
			__typename: "Container",
			rid: version.containerRid,
			_id: cid(`Container:${version.containerRid}`),
		},
		image: {
			__typename: "ContainerImage",
			rid: "ri.foundry-container-service.main.image.default",
			_id: cid("ContainerImage:default"),
		},
		runtime: {
			__typename: "ContainerRuntime",
			allowDownloads: false,
			environmentVariables: Object.entries(
				runtime.environmentVariables ?? {},
			).map(([name, value]) => ({
				__typename: "EnvironmentVariable",
				name,
				value,
			})),
			idleTimeout: runtime.idleTimeout ?? null,
			mounts: [],
			networkPolicyRids: [],
			sourceRids: [],
			resourcesV2: {
				__typename: "ContainerResources",
				cpu: runtime.resourcesV2?.cpu ?? 1,
				gpu: runtime.resourcesV2?.gpu ?? 0,
				gpuType: null,
			},
		},
	};
};

const deploymentView = (deployment: Deployment) => {
	const container = containers.find(
		(entry) => entry.rid === deployment.containerRid,
	);
	const resource = byRid(deployment.containerRid);
	return {
		__typename: "ContainerDeployment",
		_id: cid(`ContainerDeployment:${deployment.deploymentRid}`),
		rid: deployment.deploymentRid,
		aliasesV2: [],
		warnings: [],
		filesV2: container?.repositoryRid
			? [...filesOf(container.repositoryRid).keys()]
					.filter((path) => !path.endsWith("/"))
					.map((path) => ({
						__typename: "ContainerDeploymentFile",
						path,
						_id: cid(`ContainerDeploymentFile:${deployment.deploymentRid}:${path}`),
					}))
			: [],
		gitStatus: {
			__typename: "GitStatus",
			head: {
				__typename: "GitHead",
				commitish: "refs/heads/master",
				_id: cid(`GitHead:${deployment.deploymentRid}`),
			},
			_id: cid(`GitStatus:${deployment.deploymentRid}`),
		},
		version: (() => {
			const latest = versions.findLast(
				(entry) => entry.containerRid === deployment.containerRid,
			);
			return latest ? containerVersionView(latest) : null;
		})(),
		status: {
			__typename: "ContainerDeploymentStatus_Running",
			_id: cid(`ContainerDeploymentStatus:${deployment.deploymentRid}`),
		},
		container: container
			? {
					__typename: "Container",
					_id: cid(`Container:${container.rid}`),
					rid: container.rid,
					imageType: container.kind,
					repository: resolvers.stemmaRepository({
						rid: container.repositoryRid,
					}),
					metadata: resource ? resourceMetadata(resource) : null,
					deployments: { values: [], nextPageToken: null },
					externalDeployments: { values: [], nextPageToken: null },
					versions: { values: [], nextPageToken: null },
				}
			: null,
	};
};

const CI_STATUS: Record<string, string> = {
	SUCCESS: "SUCCEEDED",
	FAILED: "FAILED",
	CANCELED: "CANCELED",
	RUNNING: "RUNNING",
	WAITING_FOR_RESOURCES: "WAITING_FOR_RESOURCES",
};

const ciBuildsOf = (
	rid: string,
	refName: string,
	refNode: Record<string, unknown>,
) => {
	const values = buildsForRef(rid, refName).map(({ build, status, jobs }) => {
		const hash = String(
			build.request.commitHash ?? resolveRef(rid, refName) ?? EMPTY_HASH,
		);
		const commit = {
			__typename: "GitCommit",
			hash,
			_id: cid(`GitCommit:${rid}:${hash}`),
		};
		const finishedAt = jobs.every((job) => job.finishedAt)
			? jobs.map((job) => job.finishedAt).sort().at(-1)
			: null;
		const ciBuild = {
			__typename: "CiBuild",
			_id: cid(`CiBuild:${build.rid}`),
			rid: build.rid,
			status: CI_STATUS[status] ?? "RUNNING",
			startedAt: build.createdAt,
			finishedAt: finishedAt ?? null,
		};
		return {
			...ciBuild,
			jobs: jobs.map((job) => ({
				__typename: "CiJob",
				_id: cid(`CiJob:${job.rid}`),
				rid: job.rid,
				name: job.name,
				type: job.type.toLowerCase(),
				status: CI_STATUS[job.status] ?? "RUNNING",
				startedAt: job.startedAt,
				finishedAt: job.finishedAt || null,
				steps: job.steps.map((step, index) => ({
					__typename: "CiJobStep",
					stepNumber: index,
					name: step.name,
					stepStatus: CI_STATUS[step.stepStatus] ?? step.stepStatus,
				})),
				commit,
				ref: refNode,
				repository: {
					__typename: "StemmaRepository",
					rid,
					_id: cid(`StemmaRepository:${rid}`),
				},
				ciBuild,
			})),
		};
	});
	return { __typename: "CiBuildPage", values, nextPageToken: null };
};

const codeBranches = (resource: Resource) => {
	const rid = resource.rid;
	const defaultName = defaultBranchOf(rid);
	const listed = branchList(rid);
	const entries = listed.length
		? listed
		: [{ name: defaultName, hash: EMPTY_HASH }];
	return entries.map((entry) => ({
		__typename: "GitBranch",
		name: entry.name,
		isDefaultBranch: entry.name === defaultName,
		isProtected: false,
		globalBranch: null,
		globalBranchResource: null,
		...(() => {
			const ciBuilds = ciBuildsOf(rid, entry.name, {
				__typename: "GitBranch",
				name: entry.name,
				_id: cid(`GitBranch:${rid}:${entry.name}`),
			});
			return {
				ciBuilds,
				checkResults: (ciBuilds.values[0]?.jobs ?? []).map((job) => ({
					__typename: "CheckResult",
					job,
				})),
			};
		})(),
		pullRequests: { values: [], nextPageToken: null },
		_id: cid(`GitBranch:${rid}:${entry.name}`),
		needsUpgrade: false,
		openUpgradePullRequests: [],
		commit: {
			__typename: "GitCommit",
			_id: cid(`GitCommit:${rid}:${entry.hash}`),
			hash: entry.hash,
			committer: commitOf(rid, entry.hash)?.committer ?? {
				name: me.displayName,
				email: me.email,
				date: resource.createdAt,
			},
			templateConfig:
				templateConfigOf(rid) ??
				(() => {
					const container = containers.find(
						(entry) => entry.repositoryRid === rid,
					);
					if (container?.kind === "RSTUDIO" || container?.kind === "RSHINY")
						return { parentTemplateId: "rstudio-workspaces", childTemplates: [] };
					if (container?.kind === "JUPYTER")
						return { parentTemplateId: "jupyter-workspaces", childTemplates: [] };
					if (container?.kind === "CODE")
						return { parentTemplateId: null, childTemplates: [] };
					return { parentTemplateId: "transforms-python", childTemplates: [] };
				})(),
			log: {
				values: codeLog(rid, entry.hash).map((commit) => ({
					...commit,
					__typename: "GitCommit",
					files: undefined,
					_id: cid(`GitCommit:${rid}:${commit.hash}`),
				})),
				nextPageToken: null,
			},
		},
	}));
};

const codeTags = (resource: Resource, args: Record<string, unknown>) => {
	const filter = isPlainObject(args.filter)
		? String(args.filter.nameContains ?? "")
		: "";
	const sign = args.sortDirection === "ASCENDING" ? 1 : -1;
	const values = tagList(resource.rid)
		.filter((tag) => tag.name.includes(filter))
		.sort((a, b) =>
			args.sortField === "DATE"
				? sign * a.tagger.date.localeCompare(b.tagger.date)
				: sign * a.name.localeCompare(b.name, undefined, { numeric: true }),
		)
		.map((tag) => ({
			__typename: "GitTag",
			name: tag.name,
			message: tag.message,
			tagger: tag.tagger,
			ciBuilds: ciBuildsOf(resource.rid, tag.name, {
				__typename: "GitTag",
				name: tag.name,
				_id: cid(`GitTag:${resource.rid}:${tag.name}`),
			}),
			commit: {
				__typename: "GitCommit",
				hash: tag.hash,
				_id: cid(`GitCommit:${resource.rid}:${tag.hash}`),
			},
			_id: cid(`GitTag:${resource.rid}:${tag.name}`),
		}));
	return { values, nextPageToken: null };
};

const codeRef = (resource: Resource, ref: string) => {
	const rid = resource.rid;
	const hash = resolveRef(rid, ref);
	if (!hash) return null;
	const tagged =
		ref.startsWith("refs/tags/") ||
		(!ref.startsWith("refs/heads/") &&
			tagList(rid).some((entry) => entry.name === ref));
	if (tagged) {
		const tag = codeTags(resource, {}).values.find(
			(entry) => entry.name === shortRef(ref),
		);
		if (tag) return tag;
	}
	const short = shortRef(ref);
	const branch = codeBranches(resource).find((entry) => entry.name === short);
	if (branch && !ref.startsWith("refs/tags/")) return branch;
	const commit = commitOf(rid, hash);
	return {
		__typename: "GitCommit",
		hash,
		_id: cid(`GitCommit:${rid}:${hash}`),
		committer: commit?.committer ?? null,
		author: commit?.author ?? null,
		message: commit?.message ?? "",
	};
};

const languageModelsV4Page = (
	args: Record<string, unknown>,
	onlyConfigured = false,
) => {
	const origins = Array.isArray(args.modelOrigins) ? args.modelOrigins : null;
	const usable = (
		args.permissionAndFilter as {
			usable?: { filter?: { inputType?: { inputTypes?: unknown[] } } };
		}
	)?.usable;
	const inputTypes = usable?.filter?.inputType?.inputTypes ?? [];
	const acceptedInputTypes = new Set([
		"GENERIC_CHAT_COMPLETION",
		"GENERIC_COMPLETION",
		"GENERIC_VISION_COMPLETION",
		"GPT_CHAT_COMPLETION",
		"CLAUDE_CHAT",
	]);
	const inputTypeExcluded =
		inputTypes.length > 0 &&
		!inputTypes.some((inputType) => acceptedInputTypes.has(String(inputType)));
	const filter = (
		args.permissionAndFilter as {
			usable?: {
				filter?: {
					modelCreator?: { modelCreator?: string };
					and?: {
						filters?: Array<{ modelCreator?: { modelCreator?: string } }>;
					};
				};
			};
		}
	)?.usable?.filter;
	const creator =
		filter?.modelCreator?.modelCreator ??
		filter?.and?.filters?.find((f) => f.modelCreator?.modelCreator)?.modelCreator
			?.modelCreator;
	const all = inputTypeExcluded
		? []
		: languageModelsV4(onlyConfigured).filter((m) => {
				const origin =
					m.originInfo.__typename === "RegisteredLanguageModelInfo"
						? "REGISTERED"
						: "PALANTIR_PROVIDED";
				return (
					(origins === null || origins.includes(origin)) &&
					(!creator || m.modelCreator === creator)
				);
			});
	const size = Number(args.pageSize) > 0 ? Number(args.pageSize) : all.length;
	const start = Number(args.pageToken) || 0;
	const end = start + size;
	return {
		values: all.slice(start, end),
		nextPageToken: end < all.length ? String(end) : null,
	};
};
let currentLiveNotification: unknown = null;

const trackerResolvers = jobTrackerResolvers(resourceMetadata, user);

const attribution = (userId: string, timeMillis: number) => ({
	__typename: "Attribution",
	time: new Date(timeMillis).toISOString(),
	user: { __typename: "User", id: userId },
});

const inferenceFilterResource = (rid: string) => {
	const resource = byRid(rid);
	return resource
		? resourceMetadata(resource, false)
		: { __typename: "ResourceMetadata", rid, name: rid, path: rid };
};

const inferenceMatchConditionGraph = (wire: Record<string, any>) => {
	const body = wire[wire.type as string] ?? {};
	const metadata = body.metadata ?? {};
	const created = attribution(
		metadata.creationUserId ?? me.id,
		metadata.creationTimestampMillis ?? Date.now(),
	);
	const edited = attribution(
		metadata.lastEditUserId ?? me.id,
		metadata.lastEditTimestampMillis ?? Date.now(),
	);
	const semantic = attribution(
		metadata.lastSemanticEditUserId ?? me.id,
		metadata.lastSemanticEditTimestampMillis ?? Date.now(),
	);
	const base = {
		rid: body.matchConditionRid,
		name: metadata.inferenceResourceName ?? "",
		description: metadata.description ?? "",
		created,
		lastModified: edited,
		lastModifiedSemantically: semantic,
		defaultMatchConditionMetadata: null,
	};
	if (wire.type === "regexMatchCondition")
		return {
			...base,
			__typename: "InferenceMatchCondition_RegularExpression",
			columnNameRegularExpression: body.columnNameRegex ?? "",
			contentRegularExpression: body.piiRegex ?? null,
			contentThresholdPercentage: body.piiContentThresholdPercentage ?? null,
			isConjunctive: body.satisfyAllChecksFlag ?? false,
			publicName: body.piiType ?? "",
		};
	if (wire.type === "overlapMatchCondition")
		return {
			...base,
			__typename: "InferenceMatchCondition_Overlap",
			columnName: body.piiColumnName ?? "",
			dataset: body.piiDatasetRid ? { rid: body.piiDatasetRid } : null,
		};
	if (wire.type === "llmMatchCondition")
		return {
			...base,
			__typename: "InferenceMatchCondition_Llm",
			contentPrompt: body.prompt ?? null,
			columnNamePrompt: body.columnNamePrompt ?? null,
			isConjunctive: body.satisfyAllChecksFlag ?? false,
			model: null,
		};
	return { ...base, __typename: "InferenceMatchCondition" };
};

const inferenceActionTypename: Record<string, string> = {
	applyMarkingsAction: "InferenceAction_ApplyMarkingsAction",
	createIssuesAction: "InferenceAction_CreateIssuesAction",
	obfuscateMatchesAction: "InferenceAction_ObfuscateMatchesAction",
	deleteMatchingRowsAction: "InferenceAction_DeleteMatchingRowsAction",
};

const inferenceActionGraph = (wire: Record<string, any>) => {
	const body = wire[wire.type as string] ?? {};
	const metadata = body.metadata ?? {};
	const base = {
		__typename:
			inferenceActionTypename[wire.type as string] ?? "InferenceAction",
		rid: body.inferenceActionRid,
		name: metadata.inferenceResourceName ?? "",
		description: metadata.description ?? "",
		created: attribution(
			metadata.creationUserId ?? me.id,
			metadata.creationTimestampMillis ?? Date.now(),
		),
		lastModified: attribution(
			metadata.lastEditUserId ?? me.id,
			metadata.lastEditTimestampMillis ?? Date.now(),
		),
		lastModifiedSemantically: attribution(
			metadata.lastSemanticEditUserId ?? me.id,
			metadata.lastSemanticEditTimestampMillis ?? Date.now(),
		),
	};
	if (wire.type === "applyMarkingsAction")
		return {
			...base,
			markings: (body.markingIds ?? []).map((id: string) => ({ id })),
			shouldReApplyMarkings: body.shouldReApplyMarkings ?? false,
		};
	if (wire.type === "createIssuesAction")
		return {
			...base,
			assignees: [],
			issueSeverity: body.severity ?? null,
			issueText: body.issueText ?? "",
			issueTag: body.labelRid ? { rid: body.labelRid } : null,
			doNotCreateIssueIf: body.dontCreateIssueIf ?? null,
			shouldNotifyDataOwner: body.shouldNotifyDataOwner ?? false,
		};
	if (wire.type === "obfuscateMatchesAction")
		return {
			...base,
			cipherLicense: body.cipherLicenseRid ? { rid: body.cipherLicenseRid } : null,
			obfuscationMode: body.obfuscationMode ?? null,
			outputDatasetSpec: null,
		};
	return base;
};

const inferenceOneTimeStatus = (scan: InferenceScanData) => {
	const folderComplete = scan.decompositionStatus === "ALL_DATASETS_COLLECTED";
	const common = {
		isFolderDecompositionComplete: folderComplete,
		totalNumberOfDatasets: scan.totalNumberOfDatasets,
	};
	if (scan.completionTimestampMillis && scan.cancellingUserId)
		return {
			...common,
			__typename: "InferenceOneTimeScanStatus_Cancelled",
			cancelled: attribution(
				scan.cancellingUserId,
				scan.completionTimestampMillis,
			),
		};
	if (scan.cancellingUserId)
		return {
			...common,
			__typename: "InferenceOneTimeScanStatus_Cancelling",
			cancelledBy: { __typename: "User", id: scan.cancellingUserId },
		};
	if (scan.completionTimestampMillis)
		return {
			...common,
			__typename: "InferenceOneTimeScanStatus_Complete",
			finishedAt: new Date(scan.completionTimestampMillis).toISOString(),
		};
	return { ...common, __typename: "InferenceOneTimeScanStatus_Running" };
};

const inferenceScanRecordGraph = (
	record: InferenceScanData["records"][number],
) => {
	const resource = byRid(record.datasetRid);
	return {
		__typename: "InferenceScanRecord",
		resourceScanId: record.resourceScanId,
		startedAt: new Date(record.startedAtMillis).toISOString(),
		finishedAt: record.completedAtMillis
			? new Date(record.completedAtMillis).toISOString()
			: null,
		resource: {
			__typename: "InferenceScanResource",
			rid: record.datasetRid,
			metadata: resource
				? resourceMetadata(resource, false)
				: {
						__typename: "ResourceMetadata",
						rid: record.datasetRid,
						name: record.datasetRid,
					},
		},
		originalScanRecord: null,
		build: null,
		columnNameMatches: record.columnMatches.map((match) => ({
			__typename: "InferenceColumnNameMatch",
			columnName: match.columnName,
		})),
		matches: [],
		scanResult: [],
		actionRecords: { __typename: "InferenceActionRecordsPage", values: [] },
		incrementalScanStatus: {
			__typename: "InferenceIncrementalScanStatus_ScannedFullResource",
		},
		previousScans: {
			__typename: "InferencePreviousScansPage",
			nextPageToken: null,
			values: [],
		},
	};
};

const inferenceRecordStatuses: Record<string, string[]> = {
	SUCCEEDED_WITH_MATCHES: ["SUCCEEDED_WITH_MATCHES"],
	SUCCEEDED_WITHOUT_MATCHES: ["SUCCEEDED_WITHOUT_MATCHES", "NO_NEW_DATA_SKIPPED"],
	FAILED: ["FAILED"],
	CANCELLED: ["CANCELLED"],
	QUEUED: ["QUEUED"],
	RUNNING: ["RUNNING"],
	SKIPPED: ["NO_PERMISSION_SKIPPED", "UNPROCESSABLE_DATASET_SKIPPED"],
};

const inferenceScanRecordsPage = async (
	scanRid: string,
	statusFilter: string | undefined,
) => {
	const scan = await readableScanData(scanRid);
	if (!scan)
		return {
			__typename: "InferenceScanRecordsPage",
			nextPageToken: null,
			values: [],
		};
	const allowed = statusFilter
		? (inferenceRecordStatuses[statusFilter] ?? [statusFilter])
		: undefined;
	const values = scan.records
		.filter((record) => !allowed || allowed.includes(record.status))
		.map(inferenceScanRecordGraph);
	return {
		__typename: "InferenceScanRecordsPage",
		nextPageToken: null,
		values,
	};
};

const globalBranchingPage = <T extends { createdAt: string; rid: string }>(
	items: T[], args: Record<string, unknown>,
) => {
	const sort = args.sort as { direction?: string } | undefined;
	const direction = sort?.direction === "ASCENDING" ? 1 : -1;
	const sorted = items.toSorted((a, b) => direction * (
		a.createdAt.localeCompare(b.createdAt) || a.rid.localeCompare(b.rid)
	));
	const start = Math.max(0, Number.parseInt(String(args.pageToken), 10) || 0);
	const size = Math.min(1000, Math.max(1, Number.parseInt(String(args.pageSize), 10) || 50));
	const end = start + size;
	return {
		values: sorted.slice(start, end),
		nextPageToken: end < sorted.length ? String(end) : null,
		totalNumberOfResults: sorted.length,
	};
};

const globalBranchingMatches = (filter: Record<string, unknown>, field: string, value: string) => {
	const expected = filter[field];
	return expected == null || (Array.isArray(expected) ? expected.includes(value) : expected === value);
};

const globalBranchingCreated = (entry: { createdAt: string; createdBy: string }) => ({
	time: entry.createdAt,
	user: principalById({ id: entry.createdBy }) ?? null,
});

const globalProposalRow = (proposal: GlobalProposal) => ({
	__typename: "GlobalProposal",
	_id: cid(`GlobalProposal:${proposal.rid}`),
	rid: proposal.rid,
	name: proposal.name,
	description: proposal.description,
	status: proposal.status,
	created: globalBranchingCreated(proposal),
	updated: { time: proposal.createdAt },
	permissions: { canEdit: proposal.createdBy === currentUser().id },
});

const resolvers: Record<string, (args: Record<string, unknown>) => unknown> = {
	modelExperiment: (args) => {
		const rid = String(args.experimentRid ?? "");
		return (
			modelExperimentNode(rid) ?? {
				__typename: "ModelExperiment",
				rid,
				canExplainExperiment: canExplainExperiment(rid),
				_id: Buffer.from(`fossantir:ModelExperiment:${rid}`).toString("base64"),
			}
		);
	},
	modelExperiments: (args) => {
		const filter = isPlainObject(args.filter) && isPlainObject(args.filter.model) ? args.filter.model : {};
		const all = modelExperimentNodes(String(filter.modelRid ?? ""), typeof filter.branchName === "string" ? filter.branchName : undefined);
		const start = Number(args.pageToken) || 0;
		const size = Math.max(Number(args.pageSize) || 50, 1);
		return {
			__typename: "ModelExperimentPage",
			values: all.slice(start, start + size),
			nextPageToken: start + size < all.length ? String(start + size) : null,
		};
	},
	searchModelExperiments: (args) => {
		const clause = JSON.stringify(args.searchClause ?? {});
		const inProgress = clause.includes("IN_PROGRESS");
		const values = modelExperimentNodes(String(args.modelRid ?? "")).filter(
			(item) => !inProgress || item.status.__typename === "ModelExperimentStatus_InProgress",
		);
		return { __typename: "ModelExperimentPage", values: values.slice(0, Number(args.limit) || 50), nextPageToken: null };
	},
	createContainer: () => ({
		container: { rid: `ri.foundry-container-service.main.container.${Date.now()}` },
	}),
	createGlobalProposalV2: async (args) => {
		const proposal = await createGlobalProposal({
			branchRid: String(args.branchRid ?? ""),
			name: String(args.name ?? ""),
			description: String(args.description ?? ""),
			createdBy: currentUser().id,
		});
		return {
			_id: cid(`CreateGlobalProposalV2:${String(args.branchRid ?? "")}`),
			proposal: proposal ? globalProposalRow(proposal) : null,
		};
	},
	globalProposals: async (args) => {
		const filter = (args.filter ?? {}) as Record<string, unknown>;
		const matching = (await listGlobalProposals(currentUser().id)).filter(
			(proposal) => globalBranchingMatches(filter, "status", proposal.status) &&
				globalBranchingMatches(filter, "creator", proposal.createdBy),
		);
		const page = globalBranchingPage(matching, args);
		return { ...page, __typename: "GlobalProposalPage", values: page.values.map(globalProposalRow) };
	},
	globalProposal: async (args) => {
		const rid = String(args.rid ?? "");
		const proposal = (await listGlobalProposals(currentUser().id)).find((entry) => entry.rid === rid);
		if (proposal) return {
			...globalProposalRow(proposal),
			branch: await resolvers.globalBranch({ rid: proposal.branchRid }),
		};
		if (rid.startsWith("ri.global-branch.main.proposal.")) return null;
		return {
			__typename: "GlobalProposal",
			rid,
			_id: cid(`GlobalProposal:${rid}`),
			branch: {
				__typename: "GlobalBranch",
				rid: `ri.branch-service.main.global-branch.${rid.replaceAll(".", "-")}`,
				name: "proposal",
				_id: cid(`GlobalBranch:proposal:${rid}`),
			},
			baseBranch: {
				__typename: "GlobalBranch",
				name: "master",
				_id: cid("GlobalBranch:master"),
			},
			proposedResource: {
				__typename: "GlobalBranchProposedResource",
				resourceChecks: [],
				resourceDeployability: null,
				_id: cid(`GlobalBranchProposedResource:${rid}`),
			},
		};
	},
	schedules: searchSchedules,
	schedule: (args) =>
		searchSchedules({ pageSize: 100 }).values.find(
			(s) => s.rid === args.scheduleRid,
		) ?? null,
	model: (args) => modelEntity(args),
	inferenceScan: (args) => readableScanView(String(args.rid ?? "")),
	languageModels: () => languageModelsV2(),
	getAllUsableLanguageModels: () => catalog().map((m) => ({
		rid: m.rid,
		apiName: m.apiName,
		displayName: m.displayName,
		provider: m.provider.name,
		modelFamily: m.provider.type === "anthropic" ? "ANTHROPIC_CLAUDE" : "GPT",
		status: "AVAILABLE",
		availability: "AVAILABLE",
	})),
	languageModel: (args) => languageModelV2(String(args.rid)),
	aipAgentResourceDeploymentsForAgent: (args) =>
		agentResourceDeployments(String(args.agentRid ?? "")),
	aipAgentHandoffOverviewV2: (args) => ({
		__typename: "AipAgentHandoffOverviewV2",
		handoffSequence: [],
		_id: cid(
			`AipAgentHandoffOverviewV2:${args.sessionRid}:${args.handoffContextId}`,
		),
	}),
	updateAipAgentSessionTimeToLiveConfig: (args) =>
		updateAgentSessionTimeToLive(
			String(args.agentRid ?? ""),
			Number(args.majorVersion),
			Number(args.minorVersion),
			args.sessionTimeToLiveConfig,
		),
	aipAgent: (args) => agentGraphql(String(args.rid ?? args.agentRid ?? "")),
	languageModelsV4: (args) => languageModelsV4Page(args),
	objectSetMonitorLatestEvents,
	objectSetMonitor: (args) =>
		typeof args.rid === "string" ? objectSetMonitorEntity(args.rid) : undefined,
	markingCategories: () => [],
	languageModelsV3: (args) => {
		const page = languageModelsV4Page(args);
		return {
			values: page.values.map((m) => ({
				__typename: "LanguageModelV3",
				rid: m.rid,
				displayName: m.displayName,
				modelCreator: m.modelCreator,
				info:
					m.originInfo?.__typename === "RegisteredLanguageModelInfo"
						? {
								__typename: "RegisteredLanguageModelInfo",
								displayIcon: m.originInfo.displayIcon,
								rid: m.rid,
							}
						: {
								__typename: "PalantirProvidedLanguageModelV3Info",
								rid: m.rid,
							},
			})),
			nextPageToken: page.nextPageToken,
		};
	},
	languageModelV3: (args) => ({
		__typename: "LanguageModelV3",
		rid: String((args as { rid?: unknown }).rid ?? ""),
		displayName: languageModelV4(String((args as { rid?: unknown }).rid ?? ""))?.displayName ?? "",
		modelCreator: languageModelV4(String((args as { rid?: unknown }).rid ?? ""))?.modelCreator ?? null,
		info: {
			__typename: "PalantirProvidedLanguageModelV3Info",
			rid: String((args as { rid?: unknown }).rid ?? ""),
		},
	}),
	source: (args) => {
		const rid = String(args.rid ?? "");
		const resource = byRid(rid);
		const parent = resource?.parent
			? byRid(resource.parent)
			: byRid("ri.compass.main.folder.ontology-root");
		const sourceType = rid.includes("sap-erp") || rid.includes("sap-v2") ? "sap-erp" : "sap";
		return {
			__typename: "MagritteSource",
			rid,
			name: resource?.name ?? "SAP ERP Source",
			type: sourceType,
			sourceConfig: {
				source: {
					type: sourceType,
					config: {
						type: sourceType,
						sapConnectionDetails: {
							connectionType: {
								type: "direct",
								direct: {},
							},
						},
					},
				},
			},
			metadata: resource
				? resourceMetadata(resource)
				: {
						__typename: "ResourceMetadata",
						rid,
						name: "SAP ERP Source",
						path: parent
							? `${resourcePath(parent)}/SAP ERP Source`
							: "/SAP ERP Source",
						parent: parent ? resourceMetadata(parent, false) : null,
						_id: cid(`ResourceMetadata:${rid}`),
					},
			outboundApplicationsUserAuthStates:
				outboundApplicationsUserAuthStatesFor(rid),
			...cdataSourceFieldsFor(rid),
			_id: cid(`MagritteSource:${rid}`),
		};
	},
	languageModelV4: (args) => languageModelV4(String(args.rid)),
	healthCheck: (args) => healthCheck(String(args.rid), healthMetadata),
	monitoringView: (args) => {
		const rid = String(args.monitoringViewRid);
		const resource = byRid(rid);
		return {
			...monitoringViewGraphql(rid, healthMetadata),
			metadata: resource ? resourceMetadata(resource) : null,
		};
	},
	updateHealthCheckPausedStatus: (args) =>
		updateHealthCheck(args, healthMetadata),
	subscribeToHealthCheck: (args) => updateHealthCheck(args, healthMetadata),
	snoozeHealthChecks: (args) => snoozeHealthChecks(args, healthMetadata),
	unsnoozeHealthChecks: (args) => unsnoozeHealthChecks(args, healthMetadata),
	deleteHealthCheck: (args) => deleteHealthCheck(args),
	unsubscribeToHealthCheck: (args) =>
		updateHealthCheck({ ...args, unsubscribe: true }, healthMetadata),
	refreshQuiverAnalysisSession: (args) => refreshQuiverAnalysisSession(String(args.rid)),

	container: (args) => {
		const container = containers.find((entry) => entry.rid === args.rid);
		if (!container) return null;
		const resource = byRid(container.rid);
		return {
			__typename: "Container",
			_id: cid(`Container:${container.rid}`),
			rid: container.rid,
			imageType: container.kind,
			repository: resolvers.stemmaRepository({ rid: container.repositoryRid }),
			metadata: resource ? resourceMetadata(resource) : null,
			deployments: {
				values: deployments
					.filter((entry) => entry.containerRid === container.rid)
					.map(deploymentView),
				nextPageToken: null,
			},
			externalDeployments: { values: [], nextPageToken: null },
			versions: {
				values: versions
					.filter((version) => version.containerRid === container.rid)
					.reverse()
					.map(containerVersionView),
				nextPageToken: null,
			},
		};
	},
	containerDeployment: (args) => {
		const deployment = deployments.find(
			(entry) => entry.deploymentRid === args.rid,
		);
		return deployment ? deploymentView(deployment) : null;
	},
	containerDeploymentStatusUpdated: (args) => {
		const deployment = deployments.find(
			(entry) => entry.deploymentRid === args.rid,
		);
		if (!deployment) return null;
		return {
			status: deploymentView(deployment).status,
			flags: [],
			_id: cid(`ContainerDeploymentStatusUpdated:${deployment.deploymentRid}`),
		};
	},
	...marketplaceResolvers,
	...aiFdeResolvers,
	...trackerResolvers,
	jobV2: async (args) => {
		const job = await trackerResolvers.job(args);
		return job ? { __typename: "JobV2Result", response: job } : null;
	},
	...issuesResolvers(issuesContext),
	objectSet: (args) => ({
		__typename: "ObjectSet",
		rid: args.rid,
		_id: cid(`ObjectSet:${args.rid}`),
		branch: {
			__typename: "ObjectSetBranch",
			rid: args.rid,
			_id: cid(`ObjectSetBranch:${args.rid}`),
		},
	}),
	actionType: (args) => {
		const rid = String(args.rid ?? "");
		const action = allActionTypes().find(
			(entry) => entry.metadata.rid === rid,
		);
		if (!action && !rid.startsWith("ri.actions.")) return null;
		const resolvedRid = action?.metadata.rid ?? rid;
		return {
			__typename: "ActionType",
			rid: resolvedRid,
			_id: cid(`ActionType:${resolvedRid}`),
			outboundApplicationsUserAuthStates:
				outboundApplicationsUserAuthStatesFor(resolvedRid),
			ontology: ontology(),
			...(action ? { latestVersion: actionTypeVersion(action) } : {}),
			owningBranch: {
				__typename: "ActionTypeOwningBranch",
				_id: cid(`ActionTypeOwningBranch:${resolvedRid}`),
				ontologyBranch: {
					__typename: "OntologyBranch",
					rid: "ri.ontology.main.branch.fossantir-master",
					isDefaultBranch: true,
					globalBranch: {
						__typename: "GlobalBranch",
						name: "master",
						_id: cid("GlobalBranch:master"),
					},
					ontology: ontology(),
					_id: cid("OntologyBranch:fossantir-master"),
				},
			},
		};
	},
	actionTypes: (args) => actionTypesPage(args),
	actionTypeBranch: (args) => {
		const action = allActionTypes().find(
			(entry) => entry.metadata.rid === args.actionTypeRid,
		);
		if (!action) return null;
		return {
			__typename: "ActionTypeBranch",
			_id: cid(`ActionTypeBranch:${action.metadata.rid}`),
			latest: {
				__typename: "ActionTypeVersion",
				_id: cid(`ActionTypeVersion:${action.metadata.rid}`),
				defaultLayout: "FORM",
				enableLayoutSwitch: false,
				tableDisplayConfiguration: {
					__typename: "ActionTypeTableDisplayConfiguration",
					enableFileUpload: false,
					fitHorizontally: false,
					frozenColumnCount: 0,
					parameterColumnWidths: [],
					rowHeightInLines: 1,
				},
			},
			validationResult: {
				__typename: "ActionParameterValuesValidationResult",
				parameters: [],
				failedSubmissionCriteria: [],
			},
		};
	},
	...controlPanelResolvers,
	...retentionResolvers,
	...oauth2Resolvers,
	oauthClient: (args) => {
		const inbound = localInboundClients().find((client) => client.clientId === args.id);
		return inbound ? { ...inboundClientGraphView(inbound), organization: organization() } : oauth2Resolvers.oauthClient(args);
	},
	...usageResolvers,
	...valueTypeResolvers,
	view: (args) => {
		if (typeof args.rid === "string") {
			viewedResources.set(args.rid, new Date().toISOString());
		}
		return { __typename: "ViewResponse" };
	},
	updateAipAssistWalkthroughMetric: (args) => {
		const req = isPlainObject(args.request) ? args.request : args;
		const rid = String(
			req.walkthroughRid ?? "ri.aip-assist.main.walkthrough.welcome",
		);
		const entry = updateUserWalkthroughMetric(req);
		return walkthroughMetricView(rid, entry);
	},
	...deployedAppResolvers,
	sparkProfileFamilies: () => [],
	artifactsPackageNames: (args) =>
		packageNames(
			String(args.repositoryRid),
			String(args.layoutType),
			typeof args.searchTerm === "string" ? args.searchTerm : undefined,
		).map((item) => ({
			__typename:
				args.layoutType === "MAVEN"
					? "MavenArtifactsPackageName"
					: "ArtifactsPackageName",
			layout: args.layoutType,
			name: item.name,
			group: item.group,
		})),
	...osdkSdkResolvers,
	artifactsRepository: (args) => {
		const rid = String(args.repositoryRid);
		const resource = byRid(rid);
		const local = repositoryInfo(rid);
		const sdkFields = osdkRepositoryFields(rid);
		if (resource && local)
			return {
				...sdkFields,
				__typename: "LocalArtifactsRepository",
				rid: resource.rid,
				_id: cid(`ArtifactsRepository:${resource.rid}`),
				resourceMetadata: resourceMetadata(resource),
				backingRepositoryRids: local.backing,
				backingRepositories: local.backing.map((rid) => ({
					__typename: "LocalArtifactsRepository",
					rid,
					_id: cid(`ArtifactsRepository:${rid}`),
				})),
				permissions: { canManage: true, canImport: true },
			};
		if (registryModel(rid) || rid.startsWith("ri.models."))
			return {
				...sdkFields,
				__typename: "LocalArtifactsRepository",
				rid,
				_id: cid(`ArtifactsRepository:${rid}`),
				backingRepositoryRids: [],
				backingRepositories: [],
				permissions: { canManage: true, canImport: true },
			};
		if (resource?.type !== "code-repository")
			return {
				...sdkFields,
				__typename: "LocalArtifactsRepository",
				rid,
				_id: cid(`ArtifactsRepository:${rid}`),
			};
		return {
			...sdkFields,
			__typename: "LocalArtifactsRepository",
			rid: resource.rid,
			_id: cid(`ArtifactsRepository:${resource.rid}`),
			backingRepositoryRids: [],
			backingRepositories: [],
			permissions: { canManage: false },
		};
	},
	stemmaRepository: (args) => {
		ensureMcpCompassResources();
		const resource = byRid(String(args.rid));
		if (resource?.type !== "code-repository") return null;
		const branches = codeBranches(resource);
		const defaultBranch =
			branches.find((branch) => branch.isDefaultBranch) ?? branches[0];
		const tagCommitHash = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
		const tagName = "refs/tags/v0.1.0";
		const pluginManifestJson = JSON.stringify({
			name: "flight-ops-ontology-plugin",
			version: "0.1.0",
			description: "Flight operations Ontology MCP plugin for Codex.",
			mcpServers: "./.mcp.json",
		});
		const mcpConfigJson = JSON.stringify({
			mcpServers: {
				"ontology-mcp": {
					type: "http",
					url: "https://127.0.0.1/api/v2/mcp/ontology/ri.mcp.main.ontology-mcp.flight-ops-mcp",
					oauth: {
						clientId: "ffa01a2b3c4d5e6f7a8b9c0d1e2f3a4b",
						callbackUrl: "http://127.0.0.1:5555/callback/1JEYYCKqFoiV",
						callbackPort: 5555,
					},
				},
				"ontology-mcp-localhost": {
					type: "http",
					url: "https://localhost/api/v2/mcp/ontology/ri.mcp.main.ontology-mcp.flight-ops-mcp",
					oauth: {
						clientId: "ffa01a2b3c4d5e6f7a8b9c0d1e2f3a4b",
						callbackUrl: "http://127.0.0.1:5555/callback/YTmRsOgNlHBq",
						callbackPort: 5555,
					},
				},
			},
		});
		const marketplaceJson = JSON.stringify({
			name: "foundry-flight-ops",
			plugins: [
				{
					name: "flight-ops-ontology-plugin",
					source: { source: "local", path: "./" },
					policy: {
						installation: "AVAILABLE",
						authentication: "ON_INSTALL",
					},
					category: "Operations",
				},
			],
		});
		const codexTag = {
			__typename: "GitTag",
			_id: cid(`GitTag:${resource.rid}:${tagName}`),
			name: tagName,
			commit: {
				__typename: "GitCommit",
				_id: cid(`GitCommit:${resource.rid}:${tagCommitHash}`),
				hash: tagCommitHash,
				pluginManifest: {
					__typename: "GitFile",
					_id: cid(`GitFile:${resource.rid}:.codex-plugin/plugin.json`),
					contents: Buffer.from(pluginManifestJson, "utf-8").toString("base64"),
				},
				rootPluginManifest: explicitNull,
				mcpConfig: {
					__typename: "GitFile",
					_id: cid(`GitFile:${resource.rid}:.mcp.json`),
					contents: Buffer.from(mcpConfigJson, "utf-8").toString("base64"),
				},
				marketplace: {
					__typename: "GitFile",
					_id: cid(`GitFile:${resource.rid}:.agents/plugins/marketplace.json`),
					contents: Buffer.from(marketplaceJson, "utf-8").toString("base64"),
				},
			},
			ciBuilds: {
				__typename: "CiBuildPage",
				values: [
					{
						__typename: "CiBuild",
						_id: cid(`CiBuild:${resource.rid}:${tagName}`),
						status: "SUCCEEDED",
						jobs: [
							{
								__typename: "CiJob",
								_id: cid(`CiJob:${resource.rid}:${tagName}:1`),
								status: "SUCCEEDED",
								commit: {
									__typename: "GitCommit",
									_id: cid(`GitCommit:${resource.rid}:${tagCommitHash}`),
									hash: tagCommitHash,
								},
								ref: {
									__typename: "GitTag",
									_id: cid(`GitTag:${resource.rid}:${tagName}`),
									name: tagName,
								},
							},
						],
					},
				],
			},
		};
		return {
			__typename: "StemmaRepository",
			rid: resource.rid,
			_id: cid(`StemmaRepository:${resource.rid}`),
			metadata: resourceMetadata(resource),
			containers: containers
				.filter((entry) => entry.repositoryRid === resource.rid)
				.map((entry) => {
					const containerRes = byRid(entry.rid);
					return {
						__typename: "Container",
						rid: entry.rid,
						_id: cid(`Container:${entry.rid}`),
						imageType: entry.kind,
						metadata: containerRes ? resourceMetadata(containerRes, false) : null,
					};
				}),
			remoteUrls: {
				__typename: "GitRemoteUrls",
				https: `https://localhost/stemma/git/${resource.rid}`,
			},
			permissionsV2: {
				_id: cid(`StemmaRepositoryPermissionsV2:${resource.rid}`),
				canEditRepositorySettings: true,
				canReadFallbackBranches: true,
				canCreateRef: true,
				canDeleteRef: true,
				canEditRef: true,
				canViewCiBuilds: true,
			},
			branches,
			tags: [codexTag],
			tagsV2: { values: [codexTag], nextPageToken: null },
			refV2: codexTag,
			defaultBranch: defaultBranch
				? {
						...defaultBranch,
						commit: {
							...(isPlainObject(defaultBranch.commit)
								? defaultBranch.commit
								: {}),
							__typename: "GitCommit",
							hash: tagCommitHash,
							pluginManifest: {
								__typename: "GitFile",
								_id: cid(`GitFile:${resource.rid}:.codex-plugin/plugin.json`),
								contents: Buffer.from(pluginManifestJson, "utf-8").toString(
									"base64",
								),
							},
						},
					}
				: undefined,
			branch: defaultBranch,
			pullRequests: {
				values: [],
				totalNumberOfResults: 0,
				nextPageToken: null,
			},
		};
	},
	stemmaPullRequests: () => emptyPage("StemmaPullRequestPage"),
	trashResources: (args) => {
		const rids = (Array.isArray(args.rids) ? args.rids : []).map(String);
		const found = rids.filter((rid) => byRid(rid));
		for (const rid of found) trashedRids.add(rid);
		saveTrash();
		return found.map((rid) => ({
			__typename: "ResourceMetadata",
			rid,
			trashedStatus: "DIRECTLY_TRASHED",
			_id: cid(`ResourceMetadata:${rid}`),
		}));
	},
	moveResources: (args) => {
		const destination =
			typeof args.parentRid === "string" ? byRid(args.parentRid) : undefined;
		const inputs = Array.isArray(args.resources) ? args.resources : [];
		const moving = inputs.map((input) =>
			isPlainObject(input)
				? { resource: byRid(String(input.rid)), name: input.newName }
				: { resource: undefined, name: undefined },
		);
		if (
			!destination ||
			isTrashed(destination) ||
			!["compass-folder", "compass-project"].includes(destination.type) ||
			moving.some((item) => !item.resource)
		)
			return { error: "NOT_FOUND", resources: [] };
		if (
			moving.some(
				(item) =>
					item.resource?.rid === destination.rid ||
					ancestry(destination).some(
						(parent) => parent.rid === item.resource?.rid,
					),
			)
		)
			return { error: "FORBIDDEN", resources: [] };
		const names = new Set(
			resources
				.filter(
					(item) =>
						item.parent === destination.rid &&
						!isTrashed(item) &&
						!moving.some((entry) => entry.resource?.rid === item.rid),
				)
				.map((item) => item.name),
		);
		const changes = [];
		for (const item of moving) {
			if (!item.resource) continue;
			let name =
				typeof item.name === "string" ? item.name.trim() : item.resource.name;
			if (!name || name.includes("/") || [".", ".."].includes(name))
				return { error: "INVALID_NAME", resources: [] };
			if (names.has(name) && !args.deconflictName)
				return { error: "DUPLICATE_NAME", resources: [] };
			const original = name;
			let suffix = 1;
			while (names.has(name)) name = `${original} (${suffix++})`;
			names.add(name);
			changes.push({ resource: item.resource, name });
		}
		for (const { resource, name } of changes) {
			resource.name = name;
			resource.parent = destination.rid;
			resource.updatedAt = new Date().toISOString();
		}
		return {
			error: null,
			resources: changes.map((item) => resourceMetadata(item.resource)),
		};
	},
	namespaces: () => ({
		__typename: "NamespacePage",
		values: namespaceRids.map((rid) => namespace({ rid })),
		nextPageToken: null,
	}),
	namespace: namespace,
	codeAssistWorkspace: (args) => codeAssistWorkspaceGraphql(String(args.rid)),
	catalogDataset: (args) => {
		const resource = typeof args.rid === "string" ? byRid(args.rid) : undefined;
		if (resource?.type !== "dataset") return undefined;
		return {
			__typename: "CatalogDataset",
			rid: resource.rid,
			isStreaming: Boolean(latestStream(resource.rid, "master")),
			datasetMetadata: datasetMetadata.get(resource.rid) ?? {},
			_id: cid(`CatalogDataset:${resource.rid}`),
		};
	},
	notepad: (args) => notepadGraphql(String(args.rid)),
	lockNotepad: (args) => setNotepadLocked(String(args.rid), true),
	unlockNotepad: (args) => setNotepadLocked(String(args.rid), false),
	object: lookupObject,
	linkType: lookupLinkType,
	linkTypeById: lookupLinkType,
	linkTypes: (args) => {
		const links = ontologyLinks().filter(
			(link) =>
				linkMatchesFilter(link, args.filter) &&
				(!Array.isArray(args.ontologyRids) ||
					!args.ontologyRids.length ||
					args.ontologyRids.includes(ontology().rid)) &&
				(!Array.isArray(args.excludeLinkTypeRids) ||
					!args.excludeLinkTypeRids.includes(link.rid)) &&
				(args.ontologyBranchRid == null ||
					args.ontologyBranchRid === ontology().defaultBranch.rid),
		);
		const values = links.map((link) => link.latest);
		return {
			__typename: "LinkTypeVersionPage",
			values: values.slice(Math.max(0, Number(args.pageToken) || 0)),
			totalNumberOfResults: values.length,
			nextPageToken: null,
		};
	},
	defaultOrGlobalBranch: () => ({
		__typename: "DefaultBranch",
		_id: cid("DefaultBranch:master"),
	}),
	linterRecommendations: async (args) => ({
		__typename: "LinterRecommendationsPage",
		results: searchLinterRecommendations({
			clause: {
				type: "and",
				and: [
					args.clause,
					{ not: { status: ["FIXED", "FIX_PROPOSAL_APPLIED", "DISMISSED"] } },
				],
			},
			limit: args.limit,
		}, await linterReadable()).hits.map(({ recommendation }) => ({
			__typename: "LinterRecommendation",
			...recommendation,
			_id: cid(`LinterRecommendation:${recommendation.rid}`),
		})),
	}),
	linterRulesInPreset: (args) =>
		linterRulesByPreset[String(args.rulePreset)] ?? [],
	linterSweepSchedule: (args) => linterScheduleByRid(args.rid),
	createLinterSweepSchedule: (args) => {
		const schedule = createLinterSchedule(args);
		return schedule ? linterScheduleView(schedule) : undefined;
	},
	updateLinterSweepSchedule: (args) => {
		const schedule = updateLinterSchedule(args.rid, args);
		return schedule ? linterScheduleView(schedule) : undefined;
	},
	deleteLinterSweepSchedule: (args) =>
		deleteLinterSchedule(args.sweepScheduleRid ?? args.rid),
	enableLinterSweepSchedule: (args) => {
		const schedule = setLinterScheduleEnabled(args.sweepScheduleRid, true);
		return schedule ? linterScheduleView(schedule) : undefined;
	},
	disableLinterSweepSchedule: (args) => {
		const schedule = setLinterScheduleEnabled(args.sweepScheduleRid, false);
		return schedule ? linterScheduleView(schedule) : undefined;
	},
	triggerLinterSweepSchedule: (args) => {
		const schedule = triggerLinterSchedule(args.sweepScheduleRid);
		return schedule ? linterScheduleView(schedule) : undefined;
	},
	createLinterFixAutomationConfig: (args) => {
		setLinterAutomationEnabled(args.sweepScheduleRid, args.enabled !== false);
		return linterAutomationView(args.sweepScheduleRid);
	},
	principal: principalById,
	principals: searchPrincipals,
	principalsV2: searchPrincipals,
	me: user,
	viewer: user,
	currentUser: user,
	organization,
	organizations: () => [organization()],
	userNotifications: () => currentLiveNotification,
	...notificationResolvers(lookupResource, user),
	...approvalResolvers(lookupResource, user),
	...interventionResolvers((resource) => resourceMetadata(resource, false)),
	...mcpHubResolvers(resourceMetadata, organization),
	recents: recentResources,
	modelStudio: modelStudioEntity,
	resourceMetadata: lookupResource,
	resourceMetadataByPath: (args) => {
		if (typeof args.path !== "string") return undefined;
		const path = `/${args.path.replace(/^\/+|\/+$/g, "")}`;
		const resource = resources.find((item) => resourcePath(item) === path);
		return resource ? resourceMetadata(resource) : undefined;
	},
	homeProject: () => null,
	containerResourcesConfiguration: () => ({
		__typename: "ContainerResourcesConfiguration",
		maxCpu: 1,
		maxGpu: 0,
		minCpu: 0.25,
	}),
	containerImages: (args) => {
		const filter = isPlainObject(args.filter) ? args.filter : {};
		const imageTypes = Array.isArray(filter.imageTypes)
			? (filter.imageTypes as string[])
			: ["RSTUDIO"];
		return imageTypes.map((imageType) => {
			const slug = String(imageType).toLowerCase();
			return {
				__typename: "ContainerImage",
				_id: cid(`ContainerImage:${imageType}`),
				rid: `ri.foundry-container-service.main.image.${slug}`,
				imageType,
				languageVersions: [],
				licenseRequirement: {
					__typename: "LicenseRequirement",
					productType: imageType,
				},
				licenses: {
					__typename: "ContainerImageLicenseMetadataPage",
					values: [
						{
							__typename: "ContainerImageLicenseMetadata",
							_id: cid(`License:${imageType}`),
							rid: `ri.foundry-container-service.main.license.${slug}`,
							name: `${imageType} developer license`,
							expiresAt: null,
						},
					],
					nextPageToken: null,
				},
			};
		});
	},
	containerProfileFamilies: () => ({
		__typename: "ContainerProfileFamilies",
		codeWorkspaces: [
			{
				__typename: "ContainerProfile",
				name: "default",
				resourceThresholds: { maxCpu: 1, maxMemoryInGb: 8 },
				permissionsInProject: { canImport: true, canUse: true },
				_id: cid("ContainerProfile:default"),
			},
		],
	}),
	projectForResource: (args) =>
		projectEntity(typeof args.rid === "string" ? byRid(args.rid) : undefined),
	projectPreview: (args) =>
		projectPreview(
			typeof args.projectRid === "string" ? byRid(args.projectRid) : undefined,
		),
	searchProjectPreviews: (args) => {
		const page = searchResources({
			...args,
			filter: {
				...(isPlainObject(args.filter) ? args.filter : {}),
				types: ["PROJECT"],
			},
		});
		return {
			...page,
			__typename: "ProjectPreviewSearchResultsPage",
			results: page.results.map((result) => ({
				__typename: "ProjectPreviewSearchResult",
				projectPreview: projectPreview(byRid(String(result.resource.rid))),
			})),
		};
	},
	resourceByRid: lookupResource,
	resourceMetadataByRid: lookupResource,
	searchMarketplaceStores: () => ({ values: [] }),
	userRemoteStores: () => [],
	favorites: favoriteItems,
	favoriteV2: (args) => updateFavorite(args, true),
	unfavorite: (args) => updateFavorite(args, false),
	favoriteApplications: () =>
		favoriteItems({ filter: { types: ["WORKSPACE_APPLICATION"] } }),
	promotedApplications: () => (productTraits().athena ? gothamPromoted() : []),
	collections: () => [],
	favoriteObjects: () => favoriteItems({ filter: { types: ["OBJECT"] } }),
	favoriteObjectTypes: () =>
		favoriteItems({ filter: { types: ["OBJECT_TYPE"] } }),
	favoriteObjectTypeGroups: () => [],
	favoriteResources: () => favoriteItems({ filter: { types: ["RESOURCE"] } }),
	favoriteFunctions: () => [],
	favoriteProjectPortfolios: () => [],
	currentUserEnablementOpportunities: () => [],
	currentUserPrivacySettingsV2: () => ({
		__typename: "UserPrivacySettings",
		generalUserFeedback: "ENABLED",
		_id: cid(`ups:${currentUser().id}`),
	}),
	currentUserRosettaDocumentationMetadata: () => ({
		__typename: "RosettaDocumentationMetadataPage",
		values: [],
	}),
	currentApplication: () => ({
		__typename: "WorkspaceApplication",
		rid: "ri.workspace..application.compass",
		id: "compass",
		favorited: null,
		aipAssistWalkthroughs: walkthroughsForApplication(
			"ri.workspace..application.compass",
		),
		_id: cid("app:compass"),
	}),
	workspaceApplication,
	globalPermissions: async () => ({
		__typename: "GlobalPermissions",
		canCreateMagritteSourceV2: await canCreateSources(),
		canCreateProject: true,
		canCreateIssue: true,
		canViewModelApp: true,
		canUseDeveloperMode: developerModePermitted(),
		_id: cid(`gp:${me.id}`),
	}),
	functionsV2: (args) => functionSearchPage(args),
	function: (args) => functionView(String(args.rid ?? "")),
	approvalRequests: () => ({ values: [], totalNumberOfResults: 0 }),
	defaultOntology: ontology,
	ontologyBranch: (args) => {
		if (args.rid == null || args.rid === ontology().defaultBranch.rid)
			return { ...ontology().defaultBranch, ontology: ontology() };
		const branch = branchOf(args.rid);
		if (!branch) return undefined;
		return {
			__typename: "OntologyBranch",
			rid: branch.rid,
			isDefaultBranch: false,
			history: { values: [], nextPageToken: null },
			ontology: ontology(),
			changeProposal: branch.changeProposalTaskRid
				? { __typename: "OntologyChangeProposal", rid: branch.changeProposalTaskRid }
				: null,
			globalBranch: branch.globalBranchRid
				? { __typename: "GlobalBranch", rid: branch.globalBranchRid }
				: null,
			_id: cid(`OntologyBranch:${branch.rid}`),
		};
	},
	allOntologies: () => [ontology()],
	ontology: (args) =>
		args.rid == null || args.rid === ontology().rid ? ontology() : undefined,
	updateResourceStatuses: (args) => {
		const rids = Array.isArray(args.rids) ? args.rids : [];
		const found = rids.flatMap((rid) => {
			const resource = typeof rid === "string" ? byRid(rid) : undefined;
			return resource ? [resource] : [];
		});
		for (const resource of found) {
			delete compassState.deprecations[resource.rid];
			if (args.status === "PROMOTED")
				compassState.statuses[resource.rid] = "PROMOTED";
			else delete compassState.statuses[resource.rid];
			resource.updatedAt = new Date().toISOString();
		}
		saveCompassState();
		return found.map((resource) => resourceMetadata(resource));
	},
	tagCategories: () =>
		compassState.categories.map((category) => ({
			__typename: "TagCategory",
			rid: category.rid,
			name: category.name,
			description: category.shortDescription,
			tags: compassState.tags
				.filter((tag) => tag.category === category.rid)
				.map(tagNode),
			_id: cid(`TagCategory:${category.rid}`),
		})),
	communicationChannelCategories: () => [
		{
			__typename: "CommunicationChannelCategory",
			_id: cid("communication-category:announcements"),
			name: "Announcements",
			description: "Product announcements",
			channels: communicationChannels(),
		},
	],
	setSubscribedCommunicationChannels: (args) => {
		if (!Array.isArray(args.ids)) return undefined;
		const userId = currentUser().id;
		const before = new Set(subscribedOf(userId));
		subscribedChannelsByUser[userId] = ["ANNOUNCEMENTS_GENERAL"].filter((id) =>
			args.ids.includes(id),
		);
		welcomeNew(before, userId);
		saveSubscriptions();
		return communicationChannels(userId).filter(
			(channel) => channel.subscribed,
		);
	},
	updateCommunicationChannelsSubscription: (args) => {
		const userId = currentUser().id;
		const set = subscribedOf(userId);
		const before = new Set(set);
		if (Array.isArray(args.subscribeTo))
			for (const id of args.subscribeTo)
				if (typeof id === "string") set.add(id);
		if (Array.isArray(args.unsubscribeFrom))
			for (const id of args.unsubscribeFrom)
				if (typeof id === "string") set.delete(id);
		subscribedChannelsByUser[userId] = [...set];
		welcomeNew(before, userId);
		saveSubscriptions();
		return communicationChannels(userId);
	},
	objectTypeGroups: (args) => ({
		__typename: "ObjectTypeGroupPage",
		...customPage(customTypeGroups(), args, typeGroupEntity),
	}),
	ontologyInterfaces: (args) => ({
		__typename: "OntologyInterfaceVersionPage",
		...interfacePage(args),
	}),
	ontologyInterface: (args) => {
		const found = customInterfaceTypes().find((item) => item.rid === args.rid);
		if (!found) return undefined;
		return {
			...interfaceVersion(found).interface,
			latestVersion: {
				...interfaceVersion(found),
				implementations: (objectTypesByInterface()[found.rid] ?? []).map(
					(rid) => ({ __typename: "ObjectTypeInterfaceImplementation", rid }),
				),
			},
		};
	},
	objectTypesV2: objectTypes,
	objectTypeV2: lookupObjectType,
	objectType: lookupObjectType,
	objectTypeById: lookupObjectType,
	objectTypeSemanticSearchUnavailableReason: () => null,
	createGlobalBranchV3: async (args) => {
		const branch = await createGlobalBranch({
			name: String(args.name ?? args.branchName ?? ""),
			description: String(args.description ?? args.branchDescription ?? ""),
			namespaceRid: String(args.namespaceRid ?? homeNamespaceRid),
			ontologyRid: String(args.ontologyRid ?? ontology().rid),
			createdBy: currentUser().id,
		});
		return {
			__typename: "CreateGlobalBranchV2Response_Success",
			branch: {
				__typename: "GlobalBranch",
				rid: branch.rid,
				name: branch.name,
				status: "OPEN",
				datasetBranchName: branch.name,
				ontologyBranchV2: {
					__typename: "OntologyBranch",
					rid: ontology().defaultBranch.rid,
					datasourceBranchName: branch.name,
					ontology: ontology(),
					_id: cid(`OntologyBranch:${ontology().defaultBranch.rid}`),
				},
				_id: cid(`GlobalBranch:${branch.rid}`),
			},
		};
	},
	globalBranch: async (args) => {
		const branch = await getGlobalBranch(String(args.rid ?? args.branchRid ?? ""));
		return branch
			? {
					__typename: "GlobalBranch",
					rid: branch.rid,
					name: branch.name,
					status: "OPEN",
					datasetBranchName: branch.name,
					proposal: null,
					ontologyBranchV2: {
						__typename: "OntologyBranch",
						rid: ontology().defaultBranch.rid,
						datasourceBranchName: branch.name,
						ontology: ontology(),
						_id: cid(`OntologyBranch:${ontology().defaultBranch.rid}`),
					},
					_id: cid(`GlobalBranch:${branch.rid}`),
				}
			: null;
	},
	globalBranchV2: async (args) => resolvers.globalBranch(args),
	setMainGlobalBranchProtectionModeForNamespace: async (args) => ({
		__typename: "SetMainGlobalBranchProtectionModeForNamespaceResponse",
		isGlobalBranchProtected: await setMainGlobalBranchProtected(
			String(args.namespaceRid ?? homeNamespaceRid),
			Boolean(args.isMainGlobalBranchProtected),
		),
		_id: cid(`BranchProtection:${String(args.namespaceRid ?? homeNamespaceRid)}`),
	}),
	discardOntologyEntityChangesFromBranch: (args) => ({
		__typename: "DiscardOntologyEntityChangesFromBranchResponse_Success",
		ontologyBranch: {
			__typename: "OntologyBranch",
			rid: String(args.ontologyBranchRid ?? ontology().defaultBranch.rid),
			latestOntologyVersion: {
				__typename: "OntologyVersion",
				version: versionRid(),
				_id: cid(`OntologyVersion:${versionRid()}`),
			},
			_id: cid(`OntologyBranch:${String(args.ontologyBranchRid ?? "")}`),
		},
	}),
	globalBranchDropdownSearchByCreatedAtDescending: async (args) => {
		const filter = args.filter as { nameContains?: string; searchText?: string } | undefined;
		const text = String(filter?.nameContains ?? filter?.searchText ?? "").toLowerCase();
		const created = (await listGlobalBranches())
			.filter((branch) => branch.name.toLowerCase().includes(text))
			.map(globalBranchListItem);
		return {
		__typename: "GlobalBranchPage",
		values: [
			{
				__typename: "GlobalBranch",
				rid: "ri.global-branch.main.branch.default",
				name: "Main",
				status: "OPEN",
				ontologyBranchV2: {
					__typename: "OntologyBranch",
					rid: ontology().defaultBranch.rid,
					datasourceBranchName: "master",
					ontology: ontology(),
					_id: cid(`OntologyBranch:${ontology().defaultBranch.rid}`),
				},
				_id: cid("GlobalBranch:default"),
			},
			...created,
		],
		nextPageToken: null,
	};
	},
	globalBranchesV2: async (args) => {
		const filters = Array.isArray(args.filter) ? (args.filter as Record<string, unknown>[]) : [];
		const userId = currentUser().id;
		const matching = (await listGlobalBranches()).filter((branch) =>
			!filters.length || filters.some((filter) =>
				globalBranchingMatches(filter, "datasetBranchId", branch.name) &&
				globalBranchingMatches(filter, "status", "OPEN") &&
				globalBranchingMatches(filter, "creator", branch.createdBy),
			),
		);
		const page = globalBranchingPage(matching, args);
		const proposals = new Map((await listGlobalProposals(userId)).map((proposal) => [proposal.branchRid, globalProposalRow(proposal)]));
		return {
			...page,
			__typename: "GlobalBranchPage",
			values: page.values.map((branch) => ({
				...globalBranchListItem(branch),
				description: branch.description,
				created: globalBranchingCreated(branch),
				proposal: proposals.get(branch.rid) ?? null,
				permissions: { canEdit: branch.createdBy === userId, canCreateProposal: branch.createdBy === userId && !proposals.has(branch.rid) },
				markedInactiveAt: null,
			})),
		};
	},
	search: (args) => {
		const title = typeof args.title === "string" ? args.title.trim() : "";
		if (!title) return [];
		const included = Array.isArray(args.includeTypesClause)
			? args.includeTypesClause
			: args.includeTypesClause
				? [args.includeTypesClause]
				: ["COMPASS_RESOURCE", "OBJECT_TYPE"];
		const exclusions = Array.isArray(args.exclusions) ? args.exclusions : [];
		const results: Record<string, unknown>[] = [];
		if (included.includes("COMPASS_RESOURCE"))
			results.push(
				...matchingResources({ filter: { nameContains: title } })
					.filter(
						(resource) =>
							!exclusions.includes("HOME_FOLDERS") ||
							resource.rid !== "ri.compass.main.folder.home",
					)
					.map((resource) => resourceMetadata(resource)),
			);
		if (included.includes("OBJECT_TYPE"))
			results.push(
				...ontologyResources()
					.filter((resource) =>
						resource.name.toLowerCase().includes(title.toLowerCase()),
					)
					.map((resource) => objectType(resource)),
			);
		return results.slice(
			0,
			Math.min(100, Math.max(0, Number(args.limit ?? 10) || 0)),
		);
	},
	searchHistory: (args) =>
		searchHistoryOf()
			.slice(0, Math.min(100, Math.max(0, Number(args.limit ?? 20) || 0)))
			.map((query) => ({ query })),
	searchResources,
	renameResource: (args) => {
		if (typeof args.rid === "string" && args.rid.startsWith("ri.quiver.")) {
			const resource =
				typeof args.name === "string"
					? renameQuiverAnalysis(args.rid, args.name)
					: undefined;
			return {
				resource: resource ? resourceMetadata(resource) : null,
				error: resource ? null : "INVALID_ARGUMENT",
			};
		}
		const renamed =
			renameDeployedApp(String(args.rid ?? ""), String(args.name ?? "")) ??
			renameVertexGraph(String(args.rid ?? ""), String(args.name ?? ""));
		const target = byRid(String(args.rid ?? ""));
		const rawName = args.newName ?? args.name;
		const name = String(rawName ?? "").trim();
		const valid =
			target &&
			name &&
			!name.includes("/") &&
			![".", ".."].includes(name) &&
			!resources.some(
				(other) =>
					other.rid !== target.rid &&
					other.parent === target.parent &&
					other.name === name,
			);
		if (!renamed && valid) {
			target.name = name;
			target.updatedAt = new Date().toISOString();
		}
		const resource = renamed ?? (valid ? target : undefined);
		return {
			resource: resource ? resourceMetadata(resource) : null,
			error: resource ? null : "INVALID_NAME",
		};
	},
	searchMarketplaceProducts: (args) => {
		const page = marketplaceResolvers.searchMarketplaceProducts(args) as {
			values: (typeof allMarketplaceProducts)[number][];
			totalNumberOfResults: number;
			nextPageToken: string | null;
			aggregates: unknown;
		};
		return {
			...page,
			values: page.values.map((product) => ({
				...product,
				installationCount: installationsOf(product.id).length,
			})),
		};
	},
	marketplaceProductInstallation: (args) => {
		const item = installationByRid(String(args.rid ?? ""));
		return item ? marketplaceInstallationView(item) : null;
	},
	deleteMarketplaceInstallationJobDraft: (args) => {
		const draftRid = String(args.draftRid ?? "");
		void removeJobDraft(draftRid);
		return true;
	},
	marketplaceInstallationJobDrafts: (args) => {
		const filter = (args.filter ?? {}) as {
			nameContains?: string;
			marketplaceRids?: string[];
			productIds?: string[];
			projectRids?: string[];
		};
		const nameContains = String(filter.nameContains ?? "")
			.trim()
			.toLowerCase();
		const matches = allJobDrafts()
			.map((draft) => {
				const installations = draft.installations
					.map((entry) => installationByRid(entry.installationRid))
					.filter((item): item is Installation => Boolean(item));
				return { draft, installations };
			})
			.filter(({ draft, installations }) => {
				if (
					filter.marketplaceRids?.length &&
					!installations.some((item) =>
						filter.marketplaceRids?.includes(item.storeRid),
					)
				)
					return false;
				if (
					filter.productIds?.length &&
					!installations.some((item) =>
						filter.productIds?.includes(item.productId),
					)
				)
					return false;
				if (
					filter.projectRids?.length &&
					!installations.some((item) =>
						filter.projectRids?.includes(item.projectRid),
					)
				)
					return false;
				if (nameContains) {
					const haystack = [
						draft.name,
						...installations.map((item) => {
							const prod = allMarketplaceProducts.find(
								(p) => p.id === item.productId,
							);
							return `${prod?.latestVersion.about.fallbackTitle ?? item.productId} ${item.installSuffix ?? ""}`;
						}),
					]
						.join(" ")
						.toLowerCase();
					if (!haystack.includes(nameContains)) return false;
				}
				return true;
			})
			.map(({ draft, installations }) => ({
				__typename: "MarketplaceInstallationJobDraft",
				rid: draft.rid,
				_id: cid(`MarketplaceInstallationJobDraft:${draft.rid}`),
				name: draft.name,
				createdAt: draft.createdAt,
				lastModified: draft.lastModified,
				createdBy: user(),
				installations: installations.map((item) =>
					marketplaceInstallationView(item),
				),
			}));
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(100, Math.max(1, Number(args.pageSize) || 50));
		return {
			__typename: "MarketplaceInstallationJobDraftSearchPage",
			values: matches.slice(offset, offset + size),
			totalCount: matches.length,
			nextPageToken:
				offset + size < matches.length ? String(offset + size) : null,
		};
	},
	marketplaceInstallationJobs: (args) => {
		const filter = (args.filter ?? {}) as {
			marketplaceRids?: string[];
			productIds?: string[];
			projectRids?: string[];
			statuses?: string[];
		};
		const jobRids = [
			...new Set(
				allInstallations()
					.filter((item) => !item.isDraftOnly)
					.map((item) => item.jobRid),
			),
		];
		const matches = jobRids
			.map((jobRid) => {
				const items = allInstallations().filter(
					(item) => item.jobRid === jobRid,
				);
				return { jobRid, items };
			})
			.filter(({ items }) => {
				if (!items.length) return false;
				if (
					filter.marketplaceRids?.length &&
					!items.some((item) =>
						filter.marketplaceRids?.includes(item.storeRid),
					)
				)
					return false;
				if (
					filter.productIds?.length &&
					!items.some((item) => filter.productIds?.includes(item.productId))
				)
					return false;
				if (
					filter.projectRids?.length &&
					!items.some((item) => filter.projectRids?.includes(item.projectRid))
				)
					return false;
				if (filter.statuses?.length && !filter.statuses.includes("SUCCESS"))
					return false;
				return true;
			})
			.map(({ jobRid, items }) => ({
				__typename: "MarketplaceInstallationJob",
				rid: jobRid,
				_id: cid(`MarketplaceInstallationJob:${jobRid}`),
				updatedAt: items[0].createdAt,
				createdBy: user(),
				statusV2: {
					__typename: "MarketplaceInstallationJobStatus_Success",
				},
				installations: items.map((item) => marketplaceInstallationView(item)),
			}));
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.min(100, Math.max(1, Number(args.pageSize) || 50));
		return {
			__typename: "MarketplaceInstallationJobSearchPage",
			values: matches.slice(offset, offset + size),
			totalCount: matches.length,
			nextPageToken:
				offset + size < matches.length ? String(offset + size) : null,
		};
	},
	marketplaceInstallationJob: (args) => {
		const jobRid = String(args.installJobRid ?? args.rid ?? "");
		const items = allInstallations().filter((item) => item.jobRid === jobRid);
		if (!items.length)
			return {
				__typename: "MarketplaceInstallationJob",
				rid: jobRid,
				_id: cid(`MarketplaceInstallationJob:${jobRid}`),
				updatedAt: new Date().toISOString(),
				createdBy: user(),
				statusV2: {
					__typename: "MarketplaceInstallationJobStatus_Success",
				},
				installations: [],
				associatedInstallations: [],
				granularJobDetails: { installationShapeStatuses: [] },
			};
		return {
			__typename: "MarketplaceInstallationJob",
			rid: jobRid,
			_id: cid(`MarketplaceInstallationJob:${jobRid}`),
			updatedAt: items[0].createdAt,
			createdBy: user(),
			statusV2: {
				__typename: "MarketplaceInstallationJobStatus_Success",
			},
			installations: items.map((item) => marketplaceInstallationView(item)),
			associatedInstallations: items.map((item) =>
				marketplaceInstallationView(item),
			),
			granularJobDetails: {
				installationShapeStatuses: items.map((item) => ({
					installationRid: item.rid,
					shapeStatuses: { finished: { builds: [] } },
				})),
			},
		};
	},
	searchMarketplaceInstallationJobDrafts: (args) =>
		resolvers.marketplaceInstallationJobDrafts(args),
	searchMarketplaceInstallationJobs: (args) => {
		const page = resolvers.marketplaceInstallationJobs(args) as {
			values: unknown[];
			totalCount: number;
			nextPageToken: string | null;
		};
		return {
			__typename: "MarketplaceInstallationJobSearchPage",
			values: page.values,
			totalCount: page.totalCount,
			totalNumberOfJobs: page.totalCount,
			nextPageToken: page.nextPageToken,
		};
	},
	searchResourcesV2: searchResources,
	searchResourcesV3: searchResources,
	searchProjectPortfolios: () => emptyPage("ProjectPortfolioPage"),
	userIntakeFormStates: () => ({
		__typename: "UserIntakeFormStates",
		configurationVersion: "0",
		form: [],
	}),
	resourceAggregation: (args) => ({
		__typename: "ResourceAggregation",
		types: aggregationBuckets(args),
	}),
};
resolvers.objectSetV2 = resolvers.objectSet;

const synthPrefix = Buffer.from("fossantir:synth:")
	.toString("base64")
	.slice(0, 20);

const stableIds = (value: unknown, path: string): unknown => {
	if (Array.isArray(value))
		return value.map((item, i) => stableIds(item, `${path}.${i}`));
	if (typeof value !== "object" || value === null) return value;
	const out: Record<string, unknown> = {};
	for (const [key, child] of Object.entries(value))
		out[key] = stableIds(child, `${path}.${key}`);
	if (typeof out._id === "string" && out._id.startsWith(synthPrefix))
		out._id = Buffer.from(`fossantir:admin:${path}`).toString("base64");
	return out;
};

export const resolveQuery = (query: string | undefined, variables: unknown) => {
	const data: Record<string, unknown> = { __typename: "Query" };
	if (!query) return data;
	scopeSynthIds(
		new Bun.CryptoHasher("sha1")
			.update(`${query}\n${JSON.stringify(variables ?? null)}`)
			.digest("hex")
			.slice(0, 12),
	);
	const vars = operationVariables(
		query,
		isPlainObject(variables) ? variables : {},
	);
	for (const field of operationFields(query)) {
		const key = field.alias || field.name;
		const resolver = resolvers[field.name];
		if (!fieldIncluded(field, vars)) continue;
		const args = fieldArguments(field, vars);
		if (field.name === "eddiePipeline" || field.name === "builderPipeline") {
			data[key] = builderPipeline(String(args.rid), vars);
			continue;
		}
		const base = resolver
			? skipSynthesizedField(field)
			: synthesizeField(field);
		const resolvedValue =
			field.name === "languageModelsV4" &&
			/query\s+AvailableModelsQuery\b/.test(query)
				? languageModelsV4Page(args, true)
				: resolver
					? resolver(args)
					: undefined;
		const value = resolver
			? completeField(field, resolvedValue, (child, parent) => {
					const nestedArgs = fieldArguments(child, vars);
					const direct = parent[child.name];
					if (
						typeof direct === "function" &&
						(String(parent.__typename).startsWith("Function") ||
							String(parent.__typename).startsWith("ObjectSetMonitor") ||
							osdkNestedTypenames.has(String(parent.__typename)) ||
							["MediaSet", "MediaView", "StargateUserDirectory"].includes(String(parent.__typename)))
					)
						return direct(nestedArgs);
					if (
						String(parent.__typename).startsWith("InferenceScan") &&
						child.name === "records" &&
						typeof parent.rid === "string"
					)
						return inferenceScanRecordsPage(
							parent.rid,
							nestedArgs.recordStatusTypeFilter
								? String(nestedArgs.recordStatusTypeFilter)
								: undefined,
						);
					if (parent.__typename === "Model") {
						const rid = String(parent.rid);
						if (child.name === "branch") {
							const name = String(nestedArgs.name ?? "master");
							return modelBranchNames(rid).includes(name) ? modelBranch(rid, name) : explicitNull;
						}
						if (child.name === "version") {
							const versionRid = String(nestedArgs.versionRid ?? nestedArgs.rid ?? "1");
							return registryVersion(versionRid)?.modelRid === rid || trainedVersionOf(versionRid)?.modelRid === rid
								? modelVersion(rid, versionRid)
								: explicitNull;
						}
					}
					const studioChild = modelStudioChild(
						parent,
						child.name,
						nestedArgs,
						(rid) => trackerResolvers.job({ rid }),
					);
					if (studioChild !== undefined) return studioChild;
					if (
						parent.__typename === "CodeAssistWorkspace" &&
						child.name === "datasetMetadata"
					)
						return codeAssistDatasetMetadata(String(nestedArgs.datasetId));
					if (
						parent.__typename === "LocalArtifactsRepository" &&
						child.name === "packageByName" &&
						typeof parent.rid === "string"
					)
						return artifactPackage(
							parent.rid,
							String(nestedArgs.layout),
							String(nestedArgs.exactName),
						);
					if (
						parent.__typename === "LocalArtifactsRepository" &&
						child.name === "packagesByName" &&
						typeof parent.rid === "string"
					) {
						const rid = parent.rid;
						const layout = String(nestedArgs.layout);
						return packageNames(rid, layout.toLowerCase()).flatMap(({ name, group }) => {
							const pkg = artifactPackage(rid, layout, group ? `${group}:${name}` : name);
							return pkg ? [pkg] : [];
						});
					}
					if (
						typeof parent.artifacts === "object" &&
						String(parent.__typename).endsWith("Package")
					) {
						const pkg = parent as unknown as NonNullable<
							ReturnType<typeof artifactPackage>
						>;
						if (child.name === "artifactsV2")
							return artifactPage(pkg, nestedArgs);
						if (child.name === "artifact")
							return (
								pkg.artifacts.find(
									(artifact) => artifact.path === nestedArgs.path,
								) ?? null
							);
					}
					if (
						parent.__typename === "CondaArtifact" &&
						child.name === "downloadStats" &&
						typeof parent.repositoryRid === "string" &&
						typeof parent.path === "string"
					) {
						const interval = isPlainObject(nestedArgs.daysInterval)
							? nestedArgs.daysInterval
							: {};
						const counts = downloadCounts(
							parent.repositoryRid,
							"conda",
							parent.path,
							Number(interval.fromInclusive ?? 0),
							Number(interval.toInclusive ?? -1),
						);
						return {
							__typename: "ArtifactDownloadStats",
							downloadCounts: counts.downloadCounts,
							downloadsByConsumer: counts.downloadsByConsumer,
						};
					}
					if (parent.__typename === "Ontology" && child.name === "interfaces")
						return {
							__typename: "OntologyInterfaceVersionPage",
							...interfacePage(nestedArgs),
						};
					if (parent.__typename === "Ontology" && child.name === "sharedProperties")
						return {
							__typename: "SharedPropertyPage",
							...customPage(
								customSharedPropertyTypes(),
								nestedArgs,
								(item) => ({
									__typename: "SharedPropertyResult",
									...sharedPropertyVersion(item),
									sharedProperty: sharedPropertyVersion(item).sharedProperty,
								}),
							),
						};
					if (String(parent.__typename).startsWith("Intervention")) {
						const resolved = resolveInterventionChild(
							parent,
							child.name,
							nestedArgs,
							(resource) => resourceMetadata(resource, false),
						);
						if (resolved !== undefined) return resolved;
					}
					if (parent.__typename === "StemmaRepository") {
						const resource = byRid(String(parent.rid));
						if (resource?.type === "code-repository") {
							if (child.name === "branch")
								return (
									codeBranches(resource).find(
										(branch) => branch.name === nestedArgs.name,
									) ?? parent.defaultBranch
								);
							if (child.name === "tagsV2") {
								const tags = codeTags(resource, nestedArgs);
								return tags.values.length > 0 ? tags : parent.tagsV2;
							}
							if (child.name === "refV2") {
								const refArg = String(
									nestedArgs.ref ?? nestedArgs.refName ?? "",
								);
								return (
									codeRef(resource, refArg) ??
									(parent.refV2?.name === refArg ? parent.refV2 : null)
								);
							}
						}
					}
					if (
						(parent.__typename === "LocalMarketplace" ||
							parent.__typename === "RemoteMarketplace") &&
						(parent.rid === marketplaceStore.rid ||
							parent.rid === remoteMarketplaceStore.rid)
					) {
						const listed = allMarketplaceProducts
							.filter((product) => product.marketplace.rid === parent.rid)
							.map((product) => ({
								...product,
								installationCount: installationsOf(product.id).length,
							}));
						if (child.name === "products")
							return { values: listed, nextPageToken: null };
						if (child.name === "product")
							return (
								listed.find((product) => product.id === nestedArgs.id) ?? null
							);
					}
					if (
						parent.__typename === "Schedule" &&
						typeof parent.rid === "string"
					) {
						if (child.name === "healthChecks")
							return healthChecksForSchedule(parent.rid, healthMetadata);
						if (child.name === "monitorRules")
							return monitorRulesForDatasets(
								scheduleDatasetRids(parent.rid),
								typeof vars.branchName === "string" ? vars.branchName : null,
								healthMetadata,
							);
					}
					if (parent.__typename === "ValueType") {
						const resolved = valueTypeChild(parent, child.name, nestedArgs);
						if (resolved !== undefined) return resolved;
					}
					if (parent.__typename === "MonitoringView" && child.name === "rule")
						return monitorRuleView(
							String(parent.rid),
							String(nestedArgs.rid),
							healthMetadata,
						);
					if (parent.__typename === "MarketplaceProduct") {
						const product = allMarketplaceProducts.find(
							(product) => product.id === parent.id,
						);
						if (child.name === "installationsV2")
							return {
								values: installationsOf(String(parent.id)).map((item) =>
									marketplaceInstallationView(item),
								),
								nextPageToken: null,
							};
						if (child.name === "version")
							return product &&
								(nestedArgs.versionId === product.latestVersion.versionId ||
									nestedArgs.versionId === product.latestVersion.displayVersion ||
									!nestedArgs.versionId)
								? product.latestVersion
								: null;
						if (child.name === "versions")
							return {
								values: product ? [product.latestVersion] : [],
								nextPageToken: null,
							};
					}

					if (
						parent.__typename === "DeployedApplication" &&
						child.name === "history" &&
						typeof parent.rid === "string"
					)
						return deployedAppHistory(parent.rid, nestedArgs);
					if (
						parent.__typename === "DeployedApplicationBranch" &&
						child.name === "module" &&
						typeof parent.appRid === "string"
					)
						return deployedAppModule(
							parent.appRid,
							String(nestedArgs.moduleId ?? ""),
						);
					if (parent.__typename === "DefaultBranch" && child.name === "functions")
						return functionSearchPage(nestedArgs);
					if (
						parent.__typename === "Function" &&
						child.name === "version" &&
						typeof parent.rid === "string"
					) {
						const found = publishedFunction(parent.rid);
						const entry = found?.versions.find(
							(item) => item.version === nestedArgs.version,
						);
						if (!found || !entry) return null;
						return functionVersionView(found, entry);
					}
					if (parent.__typename === "Logic" && child.name === "sandbox")
						return getGlobalBranch(String(nestedArgs.sandboxId)).then(
							(branch) => ({
								__typename: "LogicSandbox",
								_id: cid(`LogicSandbox:${parent.rid}:${nestedArgs.sandboxId}`),
								globalBranch: branch
									? {
											__typename: "GlobalBranch",
											rid: branch.rid,
											name: branch.name,
											_id: cid(`GlobalBranch:${branch.rid}`),
										}
									: null,
							}),
						);
					if (
						parent.__typename === "ObjectSetBranch" &&
						child.name === "topObjects"
					) {
						const rows = objectSetObjectRids(String(parent.rid))
							.map((rid) => lookupObject({ rid })?.branch)
							.filter(Boolean);
						const offset = Math.max(0, Number(nestedArgs.pageToken) || 0);
						const size = Math.min(
							1000,
							Math.max(1, Number(nestedArgs.pageSize) || 25),
						);
						return {
							__typename: "ObjectBranchPage",
							values: rows.slice(offset, offset + size),
							totalNumberOfResults: rows.length,
							nextPageToken:
								offset + size < rows.length ? String(offset + size) : null,
						};
					}
					if (
						parent.__typename === "CatalogDataset" &&
						child.name === "permissionsV2"
					) {
						return {
							__typename: "CatalogDatasetPermissionsV2",
							_id: cid(`CatalogDatasetPermissionsV2:${parent.rid}`),
							canRunSqlQuery: true,
							canDeleteBranches: true,
							canCreateRestrictedView: true,
							canViewJobSpec: true,
							canStartTransaction: true,
							canWriteFiles: true,
							canWriteMetadata: true,
						};
					}
					if (
						child.name === "namespace" &&
						parent.__typename === "ResourceMetadata"
					)
						return namespace();
					if (
						child.name === "aipAssistWalkthroughs" &&
						parent.__typename === "ResourceMetadata" &&
						typeof parent.rid === "string"
					)
						return walkthroughRidsForResource(parent.rid).map((rid) =>
							walkthroughGraphqlNode(rid),
						);
					if (
						parent.__typename === "AipAssistWalkthrough" &&
						typeof parent.rid === "string"
					) {
						if (child.name === "userMetrics") {
							const entries = listWalkthroughMetrics(parent.rid).map((entry) =>
								walkthroughMetricView(parent.rid as string, entry),
							);
							const offset = Math.max(0, Number(nestedArgs.pageToken) || 0);
							const size = Math.min(
								100,
								Math.max(1, Number(nestedArgs.pageSize) || 10),
							);
							return {
								__typename: "AipAssistWalkthroughUserMetricPage",
								_id: cid(
									`AipAssistWalkthroughUserMetricPage:${parent.rid}:${offset}`,
								),
								results: entries.slice(offset, offset + size),
								nextPageToken:
									offset + size < entries.length
										? String(offset + size)
										: null,
							};
						}
						if (child.name === "metricForUser") {
							const userId = String(
								nestedArgs.userId ?? currentUser().id ?? me.id,
							);
							return walkthroughMetricView(
								parent.rid,
								getUserWalkthroughMetric(parent.rid, userId),
							);
						}
					}

					if (
						parent.__typename === "ResourceMetadata" &&
						typeof parent.rid === "string" &&
						parent[child.name] === undefined
					) {
						const resource = byRid(parent.rid);
						const value = resource
							? resourceMetadata(resource, false)[child.name]
							: undefined;
						if (value !== undefined) return value;
					}

					if (
						["ObjectSet", "ObjectSetBranch"].includes(
							String(parent.__typename),
						) &&
						[
							"objectTypes",
							"referencedObjectTypes",
							"referencedLinkTypes",
						].includes(child.name)
					) {
						if (child.name === "referencedLinkTypes") return [];
						return objectSetObjectTypeRids(String(parent.rid))
							.map((rid) => objectTypeByIdentifier({ rid }))
							.filter(Boolean);
					}

					if (parent.__typename === "Ontology" && child.name === "branch") {
						const value = ontology();
						return nestedArgs.rid == null ||
							nestedArgs.rid === value.defaultBranch.rid
							? { ...value.defaultBranch, ontology: value }
							: undefined;
					}
					if (parent.__typename === "OntologyVersion") {
						if (child.name === "objectType")
							return objectTypeByIdentifier(nestedArgs)?.latest;
						if (child.name === "linkType")
							return lookupLinkType(nestedArgs)?.latest;
					}

					if (
						parent.__typename === "ObjectTypePropertyVersion" &&
						child.name === "objectTypeVersion" &&
						typeof parent.objectTypeRid === "string"
					)
						return objectTypeByIdentifier({ rid: parent.objectTypeRid })
							?.latest;

					if (
						parent.__typename === "ObjectTypeVersion" &&
						child.name === "associatedActionTypes"
					) {
						return {
							__typename: "ActionTypeVersionPage",
							values: [],
							totalNumberOfResults: 0,
							nextPageToken: null,
						};
					}
					if (
						parent.__typename === "ObjectTypeVersion" &&
						[
							"links",
							"linksIncludingLinksToObjectTypesWithoutSearchableDatasources",
						].includes(child.name)
					) {
						const objectTypeRid = isPlainObject(parent.objectType)
							? parent.objectType.rid
							: undefined;
						const values = linkSidesForObjectType(objectTypeRid);
						if (child.name !== "links") return values;
						return {
							__typename: "LinkTypeSidePage",
							values: values.slice(
								Math.max(0, Number(nestedArgs.pageToken) || 0),
							),
							totalNumberOfResults: values.length,
							nextPageToken: null,
						};
					}
					if (parent.__typename === "LinkTypeSide") {
						const link = lookupLinkType({ rid: parent.linkTypeRid });
						if (child.name === "linkType") return link?.latest;
						if (child.name === "otherSide" && link)
							return parent.side === "SOURCE"
								? link.latest.definition.manySide
								: link.latest.definition.oneSide;
					}
					if (
						child.name === "linkType" &&
						["DefaultBranch", "OntologyBranch"].includes(
							String(parent.__typename),
						)
					)
						return lookupLinkType(nestedArgs)?.branch;
					if (
						parent.__typename === "LinkType" &&
						["latest", "branch"].includes(child.name)
					) {
						const link = lookupLinkType({ rid: parent.rid });
						return child.name === "latest" ? link?.latest : link?.branch;
					}

					if (
						child.name === "principalAccess" &&
						parent.__typename === "ResourceMetadata" &&
						(nestedArgs.principalId === currentUser().id ||
							nestedArgs.principalId === me.id) &&
						typeof parent.rid === "string"
					) {
						const resource = byRid(parent.rid);
						return resource ? principalResourceAccess(resource) : undefined;
					}
					if (
						child.name === "resourceAccess" &&
						parent.__typename === "User" &&
						(parent.id === currentUser().id || parent.id === me.id) &&
						typeof nestedArgs.rid === "string"
					) {
						const resource = byRid(nestedArgs.rid);
						if (!resource) return undefined;
						return principalResourceAccess(resource);
					}
					if (
						child.name === "openIssues" &&
						parent.__typename === "ResourceMetadata" &&
						typeof parent.rid === "string"
					)
						return openIssuesPage(parent.rid, nestedArgs, issuesContext);
					if (
						child.name === "childNameValid" &&
						parent.__typename === "ResourceMetadata" &&
						typeof parent.rid === "string"
					) {
						const name = String(nestedArgs.name ?? "").trim();
						const folder = byRid(parent.rid);
						return (
							!!folder &&
							["compass-folder", "compass-project"].includes(folder.type) &&
							name.length > 0 &&
							name !== "." &&
							name !== ".." &&
							!name.includes("/") &&
							!resources.some(
								(item) => item.parent === parent.rid && item.name === name,
							)
						);
					}
					if (
						child.name === "permissionsForUser" &&
						(nestedArgs.userId === currentUser().id ||
							nestedArgs.userId === me.id) &&
						["ObjectType", "ObjectTypeDataSource_CatalogBranch"].includes(
							String(parent.__typename),
						)
					)
						return parent.permissions;
					if (
						parent.__typename === "ResourceMetadata" &&
						typeof parent.rid === "string" &&
						["parent", "ancestors"].includes(child.name)
					) {
						const resource = byRid(parent.rid);
						if (!resource) return undefined;
						if (child.name === "ancestors")
							return ancestry(resource).map((item) =>
								resourceMetadata(item, false),
							);
						const container = resource.parent
							? byRid(resource.parent)
							: resource;
						return container ? resourceMetadata(container, false) : undefined;
					}
					if (
						parent.__typename === "CatalogDataset" &&
						child.name === "backsLinkTypes"
					) {
						const resource = ontologyResources().find(
							(item) => item.rid === parent.rid,
						);
						if (!resource) return [];
						const rid = `ri.ontology.main.object-type.${resource.name}`;
						return ontologyLinks().filter((link) =>
							[
								link.latest.definition.oneSide,
								link.latest.definition.manySide,
							].some((side) => side.objectTypeRid === rid),
						);
					}
					if (
						parent.__typename === "CatalogDataset" &&
						["backsObjectTypes", "backsObjectTypesV2"].includes(child.name)
					) {
						const resource = ontologyResources().find(
							(item) => item.rid === parent.rid,
						);
						const values = resource ? [objectType(resource)] : [];
						if (child.name === "backsObjectTypes") return values;
						const offset = Math.max(0, Number(nestedArgs.pageToken) || 0);
						return {
							__typename: "ObjectTypePage",
							values: values.slice(offset),
							totalNumberOfResults: values.length,
							nextPageToken: null,
						};
					}
					if (
						parent.__typename === "CatalogDataset" &&
						child.name === "view" &&
						typeof parent.rid === "string"
					) {
						const resource = byRid(parent.rid);
						return resource
							? catalogView(resource, String(nestedArgs.end ?? "master"))
							: undefined;
					}
					if (
						parent.__typename === "CatalogDatasetView" &&
						child.name === "stats" &&
						typeof parent.datasetRid === "string"
					) {
						const resource = byRid(parent.datasetRid);
						return resource
							? {
									...datasetStats(resource),
									transactionCount: parent.transactionCount,
								}
							: undefined;
					}
					if (
						parent.__typename === "CatalogDatasetView" &&
						child.name === "versionedSchema" &&
						typeof parent.datasetRid === "string"
					) {
						const resource = byRid(parent.datasetRid);
						if (!resource) return undefined;
						return catalogBranch(
							resource,
							String(nestedArgs.branchName ?? parent.branchName ?? "master"),
						)?.versionedSchema;
					}
					if (
						parent.__typename === "CatalogBranch" &&
						["dataset", "resource"].includes(child.name) &&
						typeof parent.datasetRid === "string"
					)
						return resolvers.catalogDataset({ rid: parent.datasetRid });
					if (
						parent.__typename === "CatalogBranch" &&
						child.name === "metadata" &&
						typeof parent.datasetRid === "string"
					) {
						const resource = byRid(parent.datasetRid);
						return resource
							? resourceBranch(resource, String(parent.name ?? "master"))
							: undefined;
					}
					if (
						typeof parent.rid === "string" &&
						child.name === "branch" &&
						["ResourceMetadata", "CatalogDataset"].includes(
							String(parent.__typename),
						)
					) {
						const resource = byRid(parent.rid);
						if (!resource) return undefined;
						const name =
							typeof nestedArgs.branchName === "string"
								? nestedArgs.branchName
								: "master";
						return parent.__typename === "CatalogDataset"
							? catalogBranch(resource, name)
							: resourceBranch(resource, name);
					}
					if (
						parent.__typename === "AiFdeThreadV2" &&
						child.name === "contextItemsV2" &&
						typeof parent.id === "string"
					)
						return contextItemsPage(parent.id, nestedArgs) ?? undefined;
					if (
						parent.__typename === "AipAnalystAnalysis" &&
						typeof parent.rid === "string"
					) {
						if (child.name === "version")
							return analysisVersionView(
								parent.rid,
								Number(nestedArgs.version),
							);
						if (child.name === "versions")
							return analysisVersionsPage(
								parent.rid,
								nestedArgs.pageToken,
								nestedArgs.pageSize,
							);
					}
					if (
						parent.__typename === "AipAgent" &&
						typeof parent.rid === "string"
					) {
						if (child.name === "sessionTimeToLive")
							return agentSessionTimeToLive(
								parent.rid,
								nestedArgs.majorVersion,
								nestedArgs.minorVersion,
							);
						if (child.name === "version")
							return agentVersionView(
								parent.rid,
								Number(nestedArgs.major),
								Number(nestedArgs.minor),
							);
						if (child.name === "versions")
							return agentVersionsPage(
								parent.rid,
								nestedArgs.pageToken,
								nestedArgs.pageSize,
							);
						if (child.name === "metadata") {
							const resource = byRid(parent.rid);
							return resource
								? Object.assign(resourceMetadata(resource), {
										enrollment: {
											__typename: "Enrollment",
											permissions: {
												__typename: "EnrollmentPermissions",
												canManageAipAgentConfig: true,
												_id: cid(`EnrollmentPermissions:${resource.rid}`),
											},
											_id: cid(`Enrollment:${resource.rid}`),
										},
									})
								: undefined;
						}
					}
					if (parent.__typename === "Notepad" && child.name === "permissions")
						return {
							__typename: "NotepadPermissions",
							canEdit: true,
							canExport: true,
							canComment: true,
							canManage: true,
							canDelete: true,
							canShare: true,
							canView: true,
						};
					if (
						parent.__typename === "Notepad" &&
						child.name === "printOptions" &&
						typeof parent.rid === "string"
					)
						return notepadGraphql(parent.rid)?.printOptions;
					if (
						typeof parent.rid === "string" &&
						child.name === "metadata" &&
						[
							"CatalogDataset",
							"Folder",
							"Project",
							"StemmaRepository",
							"Notepad",
						].includes(String(parent.__typename))
					) {
						const resource = byRid(parent.rid);
						return resource ? resourceMetadata(resource, false) : undefined;
					}

					if (
						["Ontology", "OntologyBranch", "OntologyVersion"].includes(
							String(parent.__typename),
						) &&
						child.name === "actionTypes"
					)
						return actionTypesPage({
							...nestedArgs,
							ontologyRids: [ontology().rid],
						});
					if (
						["Ontology", "OntologyBranch"].includes(
							String(parent.__typename),
						) &&
						["objectTypes", "objectTypesV2"].includes(child.name)
					)
						return objectTypes({
							...nestedArgs,
							ontologyRids: [ontology().rid],
						});
					if (
						parent.__typename === "OntologyBranch" &&
						["latestOntologyVersion", "latestRebasedOntologyVersion"].includes(
							child.name,
						)
					)
						return {
							__typename: "OntologyVersion",
							ontologyRid: ontology().rid,
							_id: cid(`OntologyVersion:${ontology().rid}`),
						};
					if (
						parent.__typename === "OntologyBranch" &&
						child.name === "objectTypeById"
					)
						return objectTypeByIdentifier(nestedArgs)?.branch;

					if (
						["Object", "ObjectBranch"].includes(String(parent.__typename)) &&
						child.name === "properties" &&
						Array.isArray(parent.properties)
					) {
						const selection = isPlainObject(nestedArgs.selection)
							? nestedArgs.selection
							: {};
						const filter = isPlainObject(selection.filter)
							? selection.filter
							: {};
						return parent.properties.filter(
							(property) =>
								isPlainObject(property) &&
								propertyMatches(property, selection) &&
								propertyMatches(property, filter.where),
						);
					}

					if (parent.__typename === "Ontology" && child.name === "latest")
						return {
							__typename: "OntologyVersion",
							ontologyRid: parent.rid,
							_id: cid(`OntologyVersion:${parent.rid}`),
						};
					if (
						parent.__typename === "OntologyVersion" &&
						["objectTypes", "objectTypesV2"].includes(child.name)
					)
						return objectTypes({
							...nestedArgs,
							pageSize: nestedArgs.pageSize ?? nestedArgs.limit,
							pageToken: nestedArgs.pageToken ?? nestedArgs.nextPageToken,
							ontologyRids: [parent.ontologyRid],
						});
					if (
						parent.__typename === "OntologyBranch" &&
						child.name === "ontology"
					)
						return ontology();
					if (
						parent.__typename === "OntologyChangeProposal" &&
						child.name === "branch"
					) {
						const taskRid = String(parent.rid ?? "");
						const branch = branchByChangeProposalTaskRid(taskRid);
						if (!branch) return explicitNull;
						return {
							__typename: "OntologyBranch",
							rid: branch.rid,
							datasourceBranchName: branch.datasourceBranchId,
							globalBranch: branch.globalBranchRid
								? { __typename: "GlobalBranch", rid: branch.globalBranchRid }
								: null,
							latestOntologyVersion: {
								__typename: "OntologyVersion",
								ontologyRid: ontology().rid,
								ontology: ontology(),
								_id: cid(`OntologyVersion:${ontology().rid}`),
							},
							_id: cid(`OntologyBranch:${branch.rid}`),
						};
					}
					if (
						parent.__typename === "GlobalBranch" &&
						child.name === "name" &&
						parent.name == null
					) {
						const rid = String(parent.rid ?? "");
						return getGlobalBranch(rid).then((found) => found?.name ?? explicitNull);
					}
					if (
						parent.__typename === "OntologyBranch" &&
						["objectType", "objectTypeV2"].includes(child.name)
					)
						return objectTypeByIdentifier(nestedArgs)?.branch;

					if (
						child.name === "object" &&
						["DefaultBranch", "OntologyBranch"].includes(
							String(parent.__typename),
						)
					)
						return lookupObject(nestedArgs)?.branch ?? null;

					if (
						child.name === "objectType" &&
						parent.__typename === "DefaultBranch"
					)
						return objectTypeByIdentifier(nestedArgs)?.branch;

					if (
						["ObjectType", "ObjectTypeBranch"].includes(
							String(parent.__typename),
						) &&
						["object", "objectV2", "objectV3"].includes(child.name)
					) {
						const resource = ontologyResources().find(
							(item) =>
								`ri.ontology.main.object-type.${item.name}` ===
								(parent.objectTypeRid ?? parent.rid),
						);
						if (!resource || !isPlainObject(nestedArgs.primaryKey))
							return undefined;
						const primaryKey = nestedArgs.primaryKey;
						const value =
							primaryKey.string ??
							primaryKey.integer ??
							primaryKey.long ??
							primaryKey.double ??
							primaryKey.boolean ??
							primaryKey.date ??
							primaryKey.timestamp;
						if (value == null) return undefined;
						const asObject = child.name === "object" && parent.__typename === "ObjectType";
						return objectByPrimaryKey(resource, String(value)).then((object) => {
							if (!object) return undefined;
							return asObject
								? { ...object, ...object.object, branch: object }
								: object;
						});
					}
					if (
						["ObjectType", "ObjectTypeBranch"].includes(
							String(parent.__typename),
						) &&
						["objects", "objectsV2", "objectsV3"].includes(child.name)
					) {
						const resource = ontologyResources().find(
							(item) =>
								`ri.ontology.main.object-type.${item.name}` ===
								(parent.objectTypeRid ?? parent.rid),
						);
						if (!resource) return undefined;
						const filter = isPlainObject(nestedArgs.filter)
							? nestedArgs.filter
							: {};
						const search = String(
							filter.title ?? filter.primaryKey ?? "",
						).toLowerCase();
						const offset = Math.max(0, Number(nestedArgs.pageToken) || 0);
						const size = Math.min(
							1000,
							Math.max(1, Number(nestedArgs.pageSize) || 100),
						);
						return objectPage(resource, search, offset, size);
					}

					if (
						parent.__typename === "ObjectTypeVersion" &&
						child.name === "dependents" &&
						nestedArgs.dependentTypes?.includes("MONITOR") &&
						typeof parent.objectTypeRid === "string"
					) {
						const { monitors } = require("./object-sentinel");
						const allMonitors = [...monitors.values()].map((e: any) => e.versions[e.versions.length - 1]);
						const matchingMonitors = allMonitors.filter((m: any) => JSON.stringify(m.logic).includes(parent.objectTypeRid));
						return {
							__typename: "OntologyDependentPage",
							values: matchingMonitors.map((m: any) => ({
								__typename: "ResourceMetadata",
								rid: m.metadata.rid,
								name: m.name,
								trashedStatus: "NOT_TRASHED",
								resource: {
									__typename: "ObjectSetMonitor",
									_id: m.metadata.rid,
									rid: m.metadata.rid,
									defaultBranchV2: {
										__typename: "ObjectSetMonitorBranch",
										monitor: {
											__typename: "ObjectSetMonitorBranchMonitor",
											metadata: {
												__typename: "ResourceMetadata",
												rid: m.metadata.rid,
												name: m.name,
												trashedStatus: "NOT_TRASHED",
											},
											globalBranch: { rid: m.metadata.rid }
										}
									}
								}
							})),
							nextPageToken: null
						};
					}

					if (
						parent.__typename === "ActionType" &&
						child.name === "dependents" &&
						nestedArgs.dependentTypes?.includes("MONITOR")
					) {
						const { monitors } = require("./object-sentinel");
						const allMonitors = [...monitors.values()].map((e: any) => e.versions[e.versions.length - 1]);
						const matchingMonitors = allMonitors.filter((m: any) => JSON.stringify(m.logic).includes(parent.rid));
						return {
							__typename: "OntologyDependentPage",
							values: matchingMonitors.map((m: any) => ({
								__typename: "ResourceMetadata",
								rid: m.metadata.rid,
								name: m.name,
								trashedStatus: "NOT_TRASHED",
								resource: {
									__typename: "ObjectSetMonitor",
									_id: m.metadata.rid,
									rid: m.metadata.rid,
									defaultBranchV2: {
										__typename: "ObjectSetMonitorBranch",
										monitor: {
											__typename: "ObjectSetMonitorBranchMonitor",
											metadata: {
												__typename: "ResourceMetadata",
												rid: m.metadata.rid,
												name: m.name,
												trashedStatus: "NOT_TRASHED",
											},
											globalBranch: { rid: m.metadata.rid }
										}
									}
								}
							})),
							nextPageToken: null
						};
					}

					if (
						parent.__typename === "ObjectType" &&
						child.name === "dependents" &&
						nestedArgs.dependentTypes?.includes("MONITOR") &&
						typeof parent.rid === "string"
					) {
						const { monitors } = require("./object-sentinel");
						const allMonitors = [...monitors.values()].map((e: any) => e.versions[e.versions.length - 1]);
						const matchingMonitors = allMonitors.filter((m: any) => JSON.stringify(m.logic).includes(parent.rid));
						return {
							__typename: "OntologyDependentPage",
							values: matchingMonitors.map((m: any) => ({
								__typename: "ResourceMetadata",
								rid: m.metadata.rid,
								name: m.name,
								trashedStatus: "NOT_TRASHED",
								resource: {
									__typename: "ObjectSetMonitor",
									_id: m.metadata.rid,
									rid: m.metadata.rid,
									defaultBranchV2: {
										__typename: "ObjectSetMonitorBranch",
										monitor: {
											__typename: "ObjectSetMonitorBranchMonitor",
											metadata: {
												__typename: "ResourceMetadata",
												rid: m.metadata.rid,
												name: m.name,
												trashedStatus: "NOT_TRASHED",
											},
											globalBranch: { rid: m.metadata.rid }
										}
									}
								}
							})),
							nextPageToken: null
						};
					}

					if (
						parent.__typename === "ObjectType" &&
						typeof parent.rid === "string" &&
						["latest", "branch", "ontology"].includes(child.name)
					)
						return objectTypeByIdentifier({ rid: parent.rid })?.[child.name];
					if (
						child.name !== "children" ||
						typeof parent.rid !== "string" ||
						parent.__typename !== "ResourceMetadata"
					)
						return undefined;
					const args = fieldArguments(child, vars);
					const rows = resources
						.filter(
							(resource) =>
								resource.parent === parent.rid && !isTrashed(resource),
						)
						.sort((a, b) => a.name.localeCompare(b.name));
					const offset = Math.max(0, Number(args.pageToken) || 0);
					const size = Math.min(
						1000,
						Math.max(1, Number(args.pageSize) || 100),
					);
					return {
						__typename: "ResourceMetadataPage",
						values: rows
							.slice(offset, offset + size)
							.map((resource) => resourceMetadata(resource)),
						nextPageToken:
							offset + size < rows.length ? String(offset + size) : null,
					};
				})
			: base;
		if (
			field.name === "resourceMetadata" &&
			isPlainObject(value) &&
			byRid(String(args.rid))?.type === "code-repository" &&
			"marketplaceInstallation" in value
		)
			value.marketplaceInstallation = null;
		const projectSelection = (selection: Field, result: unknown): unknown => {
			if (result instanceof Promise)
				return result.then((resolved) => projectSelection(selection, resolved));
			if (Array.isArray(result)) {
				const mapped = result.map((item) => projectSelection(selection, item));
				return mapped.some((item) => item instanceof Promise)
					? Promise.all(mapped)
					: mapped;
			}
			if (!isPlainObject(result) || !selection.selections?.length)
				return result;
			const output: Record<string, unknown> = { __typename: result.__typename };
			for (const [key, child] of selectionFields(selection)) {
				if (
					(result.__typename === "Project" && child.name === "portfolio") ||
					(result.__typename === "OrganizationMarking" &&
						child.name === "category")
				) {
					output[key] = null;
					continue;
				}
				if (result.__typename === "UserPermissions" && child.name === "_id") {
					continue;
				}
				output[key] = projectSelection(child, result[key]);
			}
			if (result.__typename === "LinkTypeSide" && !("metadata" in output))
				output.metadata = result.metadata;
			return output;
		};
		data[key] = projectSelection(
			field,
			field.name in controlPanelResolvers || field.name in usageResolvers
				? stableIds(value, `${key}:${JSON.stringify(args)}`)
				: value,
		);
	}
	return data;
};

type BulkRequest = { hash?: string; name?: string; variables?: unknown };
type BulkBody = {
	operations?: Record<string, string>;
	requests?: BulkRequest[];
	query?: string;
	variables?: unknown;
};

const sse = (payloads: unknown[]) =>
	payloads.map((p) => `data:${JSON.stringify(p)}\n\n`).join("");

const svc: Service = {
	name: "graphql-gateway",
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const rest = path.slice(prefix.length);
		if (rest !== "/bulk" && rest !== "/graphql" && rest !== "") return undefined;

		const payload = (await body()) as BulkBody;
		const requests = Array.isArray(payload?.requests)
			? payload.requests
			: payload?.query
				? [{ hash: undefined, name: undefined, variables: payload.variables }]
				: [];
		const operations = payload?.operations ?? {};
		const objectRids = new Set<string>();
		const collectRids = (value: unknown) => {
			if (typeof value === "string") {
				if (value.startsWith("ri.phonograph2-objects.main.object."))
					objectRids.add(value);
				return;
			}
			if (Array.isArray(value)) return value.forEach(collectRids);
			if (isPlainObject(value)) Object.values(value).forEach(collectRids);
		};
		for (const item of requests) collectRids(item.variables);
		if (/recent|favorite/i.test(JSON.stringify(payload)))
			[
				...[...viewedResources.keys()].slice(-maxRememberedObjects),
				...favoriteRids.keys().slice(-maxRememberedObjects),
			].forEach(collectRids);
		if (objectRids.size) {
			const loaded = await loadObjectRows([...objectRids]);
			if (prefetchedObjects.size > 500) prefetchedObjects.clear();
			for (const [rid, row] of loaded) prefetchedObjects.set(rid, row);
		}

		const lines = await Promise.all(requests.map(async (reqItem, index) => {
			const queryKey = reqItem.name ? `${reqItem.hash}:${reqItem.name}` : undefined;
			const hashMatch = (dict: Record<string, string>) => {
				if (queryKey) return dict[queryKey];
				return Object.entries(dict).find(([k]) => k.startsWith(`${reqItem.hash}:`))?.[1];
			};

			const query =
				(reqItem.hash ? hashMatch(mcpHubQueries) : undefined) ??
				(reqItem.hash ? hashMatch(osdkSdkQueries) : undefined) ??
				(reqItem.hash ? hashMatch(agentManagerQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? hashMatch(codeWorkspaceQueries) : undefined) ??
				(reqItem.hash ? hashMatch(notificationsQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? hashMatch(jobTrackerQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? hashMatch(objectSentinelQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? hashMatch(resourceManagementQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? hashMatch(vertexQueries) : undefined) ??
				(reqItem.hash ? operations[reqItem.hash] : undefined) ??
				(reqItem.hash ? hashMatch(queryVariants) : undefined) ??
				(reqItem.name
					? (datasetQueries as Record<string, string>)[reqItem.name]
					: undefined) ??
				(reqItem.hash ? hashMatch(portedVertexQueries as Record<string, string>) : undefined) ??
				(reqItem.hash ? foundryRulesQueries[reqItem.hash] : undefined) ??
				(reqItem.hash
					? ((schedulerQueries as Record<string, string>)[reqItem.hash] ??
						byHash[reqItem.hash])
					: undefined) ??
				(reqItem.name
					? (foundryRulesQueries[reqItem.name])
					: undefined) ??
				(reqItem.name
					? ((moduleQueries as Record<string, string>)[reqItem.name] ??
						(symbolsManagementQueries as Record<string, string>)[reqItem.name] ??
						(schedulerQueries as Record<string, string>)[reqItem.name] ??
						pickVariant(reqItem.name, reqItem.variables) ??
						manifest[reqItem.name] ??
						(builderQueries as Record<string, string>)[reqItem.name])
					: undefined) ??
				payload?.query;

			if (query && /^\s*mutation\b/.test(query)) await requireWriteOn(reqItem.variables);
			const data = await resolveDeep(resolveSqlStudio(reqItem.name, reqItem.variables) ?? (query ? resolveQuery(query, reqItem.variables) : null));
			return data ? {
				data,
				extensions: { requestIndex: index },
			} : {
				data: null,
				errors: [{ message: "PersistedQueryNotFound" }],
				extensions: { requestIndex: index },
			};
		}));

		const isSubscription = requests.some((r) => r.name === "NotificationSubscription" || payload?.query?.includes("NotificationSubscription"));

		if (isSubscription) {
			let interval: ReturnType<typeof setInterval>;
			let unsubscribe: () => void;
			const stream = new ReadableStream({
				start(controller) {
					unsubscribe = subscribeNotifications(async (notification) => {
						try {
							currentLiveNotification = notification;
							const subReqIndex = requests.findIndex(r => r.name === "NotificationSubscription" || payload?.query?.includes("NotificationSubscription"));
							const subReq = subReqIndex >= 0 ? requests[subReqIndex] : { name: "NotificationSubscription", hash: undefined, variables: payload?.variables };
							
							const query =
								(notificationsQueries as Record<string, string>)[`${subReq.hash}:${subReq.name}`] ??
								(subReq.hash ? operations[subReq.hash] : undefined) ??
								payload?.query;

							if (!query) throw new Error("Subscription query not found");

							const data = await resolveDeep(resolveQuery(query, subReq.variables));
							currentLiveNotification = null;
							const chunk = {
								data,
								extensions: { requestIndex: Math.max(0, subReqIndex) }
							};
							controller.enqueue(`data:${JSON.stringify(chunk)}\n\n`);
						} catch (e) {
							console.error("Error sending notification event", e);
						}
					});

					interval = setInterval(() => {
						try {
							controller.enqueue("event:ping\ndata:\n\n");
						} catch (e) {
							clearInterval(interval);
							if (unsubscribe) unsubscribe();
						}
					}, 15000);
				},
				cancel() {
					clearInterval(interval);
					if (unsubscribe) unsubscribe();
				}
			});
			return new Response(stream, {
				headers: {
					"content-type": "text/event-stream; charset=utf-8",
					"cache-control": "no-store",
				},
			});
		}

		const initialMessage = sse(lines);
		return new Response(initialMessage, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-store",
			},
		});
	},
};

export default svc;
