import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { addresses, endpoints as knownEndpoints } from "./addresses";
import { createClientIndex } from "./clients";
import { preferencesEndpoint } from "./preferences-endpoints";
import { settingsEndpoint } from "./settings-endpoints";
import { telemetryJobEndpoint } from "./telemetry-job-endpoints";
import { templateEndpoints } from "./template-endpoints";
import { worksheetStalenessEndpoint } from "./worksheet-staleness-endpoints";
import { issueDriverJobEndpoint } from "./issue-driver-job-endpoints";

const ROOT = resolve(import.meta.dir, "../..");
const BUNDLES = join(ROOT, "bundles/frontend");
const OUT = join(ROOT, "dist/operations");

const endpoints: Record<string, string> = JSON.parse(
	readFileSync(join(ROOT, "docs/reference/endpoints.json"), "utf8"),
).endpoints;
const validKey = (key: string) => Object.hasOwn(endpoints, key);

const clientIndex = createClientIndex(addresses);
const clientModule = /(?:^|[{,;\s])(\d{3,7}):(?:function\(|\([\w$,]*\)=>|[\w$]+=>)/g;
const buildsClient = /bridge\.call\(|Bridge\b|fetchClient|baseUrl|[a-zA-Z0-9]Api\b|Dispatchless|conjure/;
const indexFile = (src: string) => {
	if (!buildsClient.test(src)) return;
	const starts = [...src.matchAll(clientModule)];
	const pieces = [
		{ id: "head", text: src.slice(0, starts[0]?.index ?? src.length) },
		...starts.map((m, i) => ({ id: m[1], text: src.slice(m.index, starts[i + 1]?.index ?? src.length) })),
	];
	for (const { id, text } of pieces) if (buildsClient.test(text) || (id !== "head" && text.length < 4000 && text.includes(".d("))) clientIndex.add(id, text);
};

const moduleText = new Map<string, string>();
const startRe = /(?:^|[{,;\s])(\d{3,7}):function\(/g;
const files = readdirSync(BUNDLES).filter((f) => f.endsWith(".js"));
for (const [position, file] of files.entries()) {
	if (position % 20_000 === 0) console.error(`read ${position} of ${files.length} bundles`);
	const src = readFileSync(join(BUNDLES, file), "utf8");
	indexFile(src);
	if (!src.includes("bridge.call(") && !src.includes("fetchClient(")) continue;
	const starts = [...src.matchAll(startRe)].map((m) => ({ id: m[1], at: m.index }));
	starts.forEach((start, i) => {
		const end = i + 1 < starts.length ? starts[i + 1].at : src.length;
		const next = src.slice(start.at, end);
		const prev = moduleText.get(start.id) ?? "";
		if (prev.length < next.length) moduleText.set(start.id, next);
	});
}

const callRe = /bridge\.call\("([^"]+)","([^"]+)","([A-Z]+)","([^"]*)"/g;
const fetchRe = /fetchClient\(([^,()]+),([^()]+?)\)/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const importedModule = (text: string, name: string) => {
	const m = new RegExp(`(?:^|[,;\\s])${escapeRe(name)}=\\w+\\((\\d{3,7})\\)`).exec(text);
	return m?.[1] ?? null;
};

const exportsOf = (text: string) => {
	const out: Record<string, string> = {};
	for (const block of text.matchAll(/\.d\(\w+,\{([^{}]*)\}\)/g))
		for (const pair of block[1].matchAll(/([\w$]+):\(\)=>([\w$]+)/g)) out[pair[1]] = pair[2];
	return out;
};

const constString = (text: string, name: string) => {
	const m = new RegExp(`(?:^|[,;\\s]|let |var |const )${escapeRe(name)}="([^"]+)"`).exec(text);
	return m && validKey(m[1]) ? m[1] : null;
};

const resolveKey = (modId: string, expr: string) => {
	const e = expr.trim();
	const literal = /^"([^"]+)"$/.exec(e);
	if (literal) return validKey(literal[1]) ? literal[1] : null;
	const text = moduleText.get(modId) ?? "";
	const member = /^([\w$]+)\.([\w$]+)$/.exec(e);
	if (member) {
		const target = importedModule(text, member[1]);
		if (!target) return null;
		const targetText = moduleText.get(target) ?? "";
		const local = exportsOf(targetText)[member[2]];
		return local ? constString(targetText, local) : null;
	}
	return /^[\w$]+$/.test(e) ? constString(text, e) : null;
};

const classService = (text: string, name: string) => {
	const def = new RegExp(`[,;\\s]${escapeRe(name)}=function\\(\\)\\{function`).exec(text);
	if (!def) return null;
	const first = new RegExp(callRe.source, "g");
	first.lastIndex = def.index;
	return first.exec(text)?.[1] ?? null;
};

const importsOf = (text: string) =>
	[
		...text.matchAll(/\w+=\w+\((\d{3,7})\)/g),
		...text.matchAll(/\bbind\(\w+,(\d{3,7})\)/g),
		...text.matchAll(/\w+\((\d{3,7})\)/g),
	].map((m) => m[1]);

const reach = (start: string, depth: number) => {
	const out = new Set([start]);
	let frontier = [start];
	for (let d = 0; d < depth; d++) {
		const next: string[] = [];
		for (const id of frontier)
			for (const child of importsOf(moduleText.get(id) ?? "")) {
				if (out.has(child)) continue;
				out.add(child);
				next.push(child);
			}
		frontier = next;
	}
	return out;
};

const moduleOps = new Map<string, Array<{ service: string; op: string; method: string; path: string }>>();
for (const [id, text] of moduleText) {
	const ops = [...text.matchAll(callRe)].map((m) => ({
		service: m[1],
		op: m[2],
		method: m[3],
		path: m[4],
	}));
	if (ops.length) moduleOps.set(id, ops);
}

const serviceKeys = new Map<string, Set<string>>();
const addKey = (service: string, key: string) => {
	const set = serviceKeys.get(service) ?? new Set<string>();
	set.add(key);
	serviceKeys.set(service, set);
};

for (const [modId, text] of moduleText) {
	for (const m of text.matchAll(fetchRe)) {
		const key = resolveKey(modId, m[2]);
		if (!key) continue;
		const cls = m[1].trim();
		const member = /^([\w$]+)\.([\w$]+)$/.exec(cls);
		if (member) {
			const target = importedModule(text, member[1]);
			if (!target) continue;
			const targetText = moduleText.get(target) ?? "";
			const local = exportsOf(targetText)[member[2]];
			const service = local ? classService(targetText, local) : null;
			if (service) {
				addKey(service, key);
				continue;
			}
			for (const r of reach(target, 2))
				for (const o of moduleOps.get(r) ?? []) addKey(o.service, key);
			continue;
		}
		if (!/^[\w$]+$/.test(cls)) continue;
		const service = classService(text, cls);
		if (service) addKey(service, key);
	}
}

const explicitEndpointKeys: Record<string, string> = {
	ActionTypesService: "ontologyMetadataApi",
	AgentHealthService: "magritteCoordinatorApi",
	AgentInfoService: "magritteCoordinatorApi",
	AgentTelemetryService: "magritteCoordinatorApi",
	AipAnalystAnalysisService: "aipAnalystApi",
	BrowserConfigAppConfigService: "aiFdeApi",
	BudgetService: "usageAggregatorApi",
	CheckpointService: "models",
	CipherRegistryService: "bellasoApi",
	ClientInstallationService: "multipassApi",
	ClientService: "multipassApi",
	ClipService: "clips2ServiceApi",
	CloudIdentityService: "resourcePolicyManagerApi",
	CloudMigrationV2Service: "magritteCoordinatorApi",
	CodeChecksResultService: "dataHealthApi",
	CodeChecksService: "dataHealthApi",
	CodeCompletionService: "codeAssistProxyApi",
	CommentAttachmentService: "commentsApi",
	CompassAliasService: "compassApi",
	CompassService: "compassApi",
	ConstraintService: "multipassApi",
	CustomerManagedDomainService: "controlPanelApi",
	DashboardService: "foundryContainerServiceApi",
	DatasetPreviewService: "contour",
	EnrollmentHostSettingsService: "controlPanelApi",
	EnrollmentManagementService: "controlPanelApi",
	EnrollmentPreferencesService: "backpack-rest",
	EnrollmentSetupManagementService: "controlPanelApi",
	EnrollmentSubdomainService: "controlPanelApi",
	EnrollmentsPermissionsService: "resourcePolicyManagerApi",
	EvaluationRunManager: "foundryml",
	EnrollmentsResourcesService: "resourcePolicyManagerApi",
	ExportControlService: "magritteCoordinatorApi",
	ExtractStoreService: "magritteCoordinatorApi",
	ExternalModelSourceService: "models",
	ExternalStackService: "magritteCoordinatorApi",
	ExternalStackSharingService: "magritteCoordinatorApi",
	ExternalSystemsService: "foundryContainerServiceApi",
	ExternalTransformsConfigService: "codeAssistProxyApi",
	FeatureFlagsService: "emailServiceApi",
	FeedbackLoopConfigurationService: "foundryEvalsApi",
	FileBasedSourceExplorationService: "magritteCoordinatorApi",
	FileSystemService: "controlPanelApi",
	FunctionRegistryService: "functionRegistryApi",
	GranularResourcesAggregationService: "usageAggregatorApi",
	GraphService: "monocleApi",
	GraphServiceV2: "opusServerApi",
	FurnaceStoredProcedureService: "foundrySqlServerApi",
	FusionExcelService: "fusionFileConversionApi",
	GitService: "foundryContainerServiceApi",
	InsightStashService: "hubbleApi",
	InstallManagerService: "marketplaceApi",
	InstantiatedTransformsService: "eddieApi",
	InternalCatalogService: "foundryCatalogApi",
	MandatoryControlsService: "multipassApi",
	MapRenderingSymbolTypeService: "map-rendering-service",
	ModuleGroupMultiplexingService: "deployedAppsApi",
	MonitorExecutor: "objectSentinelApi",
	MonitorService: "usageAggregatorApi",
	MarkingExpressionService: "multipassApi",
	MarketplaceInstallablesService: "marketplaceApi",
	MarketplaceMavenGroupService: "marketplaceApi",
	MarketplaceService: "marketplaceApi",
	MergeModeService: "stemmaPullRequestApi",
	MetadataService: "foundryMetadataApi",
	MetricsService: "jobTrackerApi",
	MfaManagementService: "controlPanelApi",
	MigrationService: "timeSeriesCatalogApi",
	ModelImportService: "foundryml",
	ModelManagementService: "languageModelServiceApi",
	ModelMetricPinningService: "foundryml",
	OntologyAssociationMetadataService: "ontologyMetadataApi",
	OntologyPermissionService: "ontologyMetadataApi",
	OntologyScenariosService: "actionsApi",
	OrganizationAndProjectService: "compassApi",
	OrganizationManagementService: "multipassApi",
	OrganizationPermissionService: "multipassApi",
	OrganizationPreferencesService: "backpack-rest",
	PlanningObjectSetService: "objectSetServiceApi",
	PluginService: "magritteCoordinatorApi",
	PreviewService: "eddieApi",
	PreviewFilterStorageService: "codeAssistProxyApi",
	ProductAutomationService: "marketplaceApi",
	ProjectImportService: "compassApi",
	ProjectLimitsService: "languageModelServiceApi",
	ProjectsResourcesAggregationService: "usageAggregatorApi",
	ResourcesService: "interventionsApi",
	ResourceQueuesService: "resourcePolicyManagerApi",
	ResourceStatsService: "peopleApi",
	ResourceUpdatesReadService: "carbonApi",
	ResourceUpdatesWriteService: "carbonApi",
	RestrictedViewService: "rowLevelPolicyServiceApi",
	ResultsService: "contour",
	SchedulerDeploymentsService: "schedulerApi",
	SecureTunnelAgentService: "magritteCoordinatorApi",
	SemanticSearchService: "languageModelServiceApi",
	SeriesCatalogService: "timeSeriesCatalogApi",
	ShareService: "compassApi",
	SessionHistoryService: "vectorApi",
	SessionRollbackService: "vectorApi",
	SourceStore: "magritteCoordinatorApi",
	SourceStoreV2: "magritteCoordinatorApi",
	SetsService: "contour",
	SmtpService: "emailServiceApi",
	SolutionDesignDiagramReviewService: "solutionDesignApi",
	SourceCertificateService: "magritteCoordinatorApi",
	SourceRuntimeService: "magritteCoordinatorApi",
	SourceService: "tiles2Api",
	SparkReporterModuleMetricsService: "sparkReporterApi",
	SparkReporterService: "sparkReporterApi",
	StreamingVideoSetService: "mioApi",
	TableService: "tablesApi",
	TableMetadataService: "monocleApi",
	TableRegistryService: "phonograph2Api",
	TableSearchService: "phonograph2Api",
	TaskStoreService: "magritteCoordinatorApi",
	TerminalService: "foundryContainerServiceApi",
	TestLoginService: "controlPanelApi",
	TestResultsService: "jemmaApi",
	TimeSeriesAlertManagementService: "objectSentinelApi",
	TokenService: "multipassApi",
	TransactionMetadataService: "monocleApi",
	TranscriptionService: "languageModelServiceApi",
	TransformGeneratorService: "taurusApi",
	TransformService: "foundryContainerServiceApi",
	TransformationSupportService: "mioApi",
	UpgradeEntitiesService: "flowApi",
	UsageAccountsV2Service: "resourcePolicyManagerApi",
	UserContainerHttpProxyService: "foundryContainerServiceApi",
	UserDirectoryService: "controlPanelApi",
	UserInputTableService: "eddieApi",
	UserIntakeConfigurationServiceV2: "controlPanelApi",
	UserIntakeFormSubmissionServiceV2: "multipassApi",
	ValueMetricsService: "usageAggregatorApi",
	VectorSparkConfigService: "vectorApi",
	WorkshopModuleConfigurationService: "carbonApi",
	WorkshopUsageMetricsService: "carbonApi",
	WriteModeService: "flowApi",
	PullRequestCommentService: "stemmaPullRequestApi",
	PullRequestService: "stemmaPullRequestApi",
	QueryComputationService: "build2Api",
	RecommendationService: "marketplaceApi",
	RefreshService: "monocleApi",
	RegisteredModelService: "languageModelServiceApi",
	RepositoryExportsService: "jemmaApi",
	RepositoryService: "foundryContainerServiceApi",
	RequestAccessService: "compassApi",
};
const profileEndpoint = (path: string) => {
	if (path === "/profile/get-popular-resources" || path === "/profile/get-recent-resources") return "peopleApi";
	if (path === "/access/{enrollmentRid}/enrollment-profile-manager" || path === "/artifacts-backed-profiles-enabled") return "vectorApi";
	return undefined;
};

const videoConfigPath = /^\/config(?:\/version|\/observations(?:-by-namespace)?|\/v2\/stream\/\{edgeNodeId\}|\/v3\/streams(?:-namespaced)?\/\{edgeNodeId\})?$/;

console.error("resolving clients");
const evidence = clientIndex.resolve();
const canonicalKey = (key: string) =>
	validKey(key) ? key : (Object.keys(knownEndpoints).find((known) => addresses[known] === addresses[key]) ?? key);

const seen = new Map<string, { service: string; endpoints: string[]; operation: string; method: string; path: string; discoveryKeys?: string[] }>();
for (const ops of moduleOps.values())
	for (const o of ops) {
		const id = `${o.service}.${o.op}.${o.method}.${o.path}`;
		if (seen.has(id)) continue;
		const endpoint = (o.service === "EnvironmentService" ? (o.path.startsWith("/environment/") ? "controlPanelApi" : "vectorApi") : undefined) ?? issueDriverJobEndpoint(o.service) ?? preferencesEndpoint(o.service, o.path) ?? settingsEndpoint(o.service, o.op, o.path) ?? worksheetStalenessEndpoint(o.service, o.path) ?? (o.service === "WorkspaceService" && o.path === "/pageEnvironmentData-v2"
			? "workspaceApi"
			: o.service === "PermissionsService" ? (o.path === "/v1/permissions/batch/permissions" ? "codexHubApi" : "monocleApi")
			: o.service === "ProfileService" ? profileEndpoint(o.path) : telemetryJobEndpoint(o.service) ?? explicitEndpointKeys[o.service]);
		const keys = endpoint
			? [endpoint]
			: o.service === "OutputMetadataService"
				? ["magritteCoordinatorApi"]
				: o.service === "PeeringService"
					? ["multipassApi"]
					: o.service === "DeploymentService"
						? [o.path.startsWith("/deployments/") ? "foundryContainerServiceApi" : "eddieApi"]
						: o.service === "TemplateStorageService"
							? ["codexHubApi"]
							: o.service === "TemplateService"
								? templateEndpoints(o.op, o.method, o.path)
								: o.service === "BlockSetService"
									? ["marketplaceApi"]
									: o.service === "BranchProtectionService"
										? [o.path.startsWith("/repos/") ? "stemmaPullRequestApi" : "branchApi"]
										: o.service === "WorkshopControlPanelService" || o.service === "WorkshopLlmService"
											? ["carbonApi"]
											: o.service === "AuthenticationProviderService"
												? [o.path.startsWith("/providers/v2") ? "multipassApi" : "controlPanelApi"]
												: o.service === "VersionedObjectSetService"
													? ["objectSetServiceApi"]
													: o.service === "ViewService"
														? [o.path.startsWith("/views") ? "editsApi" : "objectsDataFunnelApi"]
														: [...(serviceKeys.get(o.service) ?? [])].filter(validKey);
		const operationKeys = o.service === "PolicyService"
			? [/^\/policy\/tasks?\//.test(o.path) ? "approvalsApi" : "stemmaPullRequestApi"]
			: o.service === "WorkStateService" ? [o.path.includes("{pipelineRid}") ? "eddieApi" : "flowApi"]
			: o.service === "ConfigService" && videoConfigPath.test(o.path) ? ["videoApi"] : keys;
		const built = [...(evidence.get(id)?.keys() ?? [])].sort();
		const found = [...new Set(built.filter((key) => Object.hasOwn(addresses, key)).map(canonicalKey))];
		const unlisted = operationKeys.length || found.length ? undefined : built;
		seen.set(id, { service: o.service, endpoints: operationKeys.length ? operationKeys : found, ...(unlisted?.length ? { discoveryKeys: unlisted } : {}), operation: o.op, method: o.method, path: o.path });
	}

const rows = [...seen.values()];
mkdirSync(OUT, { recursive: true });
writeFileSync(process.env.FOSSANTIR_EXTRACT_OUT ?? join(OUT, "extracted.json"), JSON.stringify(rows, null, 1));
console.log(
	JSON.stringify({
		operations: rows.length,
		resolved: rows.filter((r) => r.endpoints.length > 0).length,
		services: new Set(rows.filter((r) => r.endpoints.length > 0).map((r) => r.service)).size,
		unlisted: rows.filter((r) => r.discoveryKeys?.length).length,
		ambiguous: rows.filter((r) => r.endpoints.length > 1).length,
	}),
);
