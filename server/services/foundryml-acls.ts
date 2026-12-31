import { can } from "../lib/authz";
import { byRid } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-ml/api/acls";

const objectiveFlags = [
	"canAccessDeploymentsPage",
	"canAccessOverviewPage",
	"canAccessReleasesPage",
	"canAccessSettingsPage",
	"canAccessSubmissionsPage",
	"canApplySubmissionCheckAction",
	"canArchiveSubmissions",
	"canCreateDeployment",
	"canCreateFunctionVersion",
	"canCreateGpuLiveDeployment",
	"canCreateLiveDeployment",
	"canCreateObjectiveChecks",
	"canCreateRelease",
	"canCreateReviews",
	"canCreateSubmission",
	"canCreateSubmissionMetadataExportDataset",
	"canCreateVersion",
	"canDeleteObjective",
	"canDeleteSubmissionMetadataExportDataset",
	"canEditAutoInferenceInputDatasets",
	"canEditDeployments",
	"canEditDescription",
	"canEditEvaluationConfigurations",
	"canEditExperimentalDatasets",
	"canEditLinkedDatasets",
	"canEditLinkedObjects",
	"canEditObjectiveCheckRequirements",
	"canEditObjectiveChecks",
	"canEditObjectiveConfiguration",
	"canEditObjectiveMetadataPreference",
	"canEditPinnedCharts",
	"canEditPinnedMetrics",
	"canEditSubmissionMetadata",
	"canEditSubmissionMetadataSchema",
	"canEditSubmissions",
	"canEditTypespec",
	"canEditTypespecPrototype",
	"canEditValidationSets",
	"canHardDeleteSubmissions",
	"canRunEvaluation",
	"canTagRelease",
	"canTagVersion",
	"canViewAutoInferenceInputDatasets",
	"canViewDeployments",
	"canViewDescription",
	"canViewEvaluationConfigurations",
	"canViewExperimentalDatasets",
	"canViewLinkedDatasets",
	"canViewLinkedObjects",
	"canViewObjectiveChecks",
	"canViewObjectiveConfiguration",
	"canViewObjectiveMetadataPreference",
	"canViewPinnedCharts",
	"canViewPinnedMetrics",
	"canViewReleases",
	"canViewSubmissionMetadataExportDataset",
	"canViewSubmissionMetadataSchema",
	"canViewSubmissions",
	"canViewTypespec",
	"canViewTypespecPrototype",
	"canViewValidationSets",
	"canViewVersions",
];
const genericFlags = ["canView", "canEdit", "canCreate", "canDelete", "canRead", "canWrite", "canManage", "canUse"];

const grant = async (rid: string, flags: string[]) => {
	const exists = !!byRid(rid);
	const view = exists && await can(undefined, rid, "compass:view", true);
	const edit = exists && await can(undefined, rid, "compass:edit", true);
	const remove = exists && await can(undefined, rid, "compass:delete", true);
	const manage = exists && await can(undefined, rid, "compass:change-resource-permission", true);
	return Object.fromEntries(flags.map((flag) => [flag,
		/^can(View|Access|Read|Use)/.test(flag) ? view :
		/^can(Delete|HardDelete)/.test(flag) ? remove : flag === "canManage" ? manage : edit,
	]));
};

const batchOf = async (ctx: Ctx, flags: string[]) => {
	const input = (await ctx.body()) ?? {};
	const rids: unknown[] =
		input.objectiveRids ?? input.resourceRids ?? input.providerIds ?? input.repositoryRids ?? input.modelViewIds ?? input.rids ?? (Array.isArray(input) ? input : []);
	return json({
		acls: Object.fromEntries(await Promise.all((Array.isArray(rids) ? rids : []).map(async (rid) => [String(rid), await grant(String(rid), flags)]))),
	});
};

const handle = async (ctx: Ctx) => {
	const parts = ctx.path.slice(prefix.length).split("/").filter(Boolean);
	const [kind, id] = parts;
	const flags = kind === "objective" ? objectiveFlags : genericFlags;

	if (ctx.method === "GET" && id && parts.length === 2) {
		if (
			["compassResource", "objective", "inputDataset", "modelGraph", "modelProvider", "modelAsset", "modelEvaluator", "enrollment"].includes(kind)
		)
			return json(await grant(decodeURIComponent(id), flags));
		return undefined;
	}
	if (ctx.method === "POST" && id === "batch" && ["compassResource", "objective"].includes(kind))
		return batchOf(ctx, flags);
	if (ctx.method === "POST" && !id && ["modelView", "modelProvider", "modelEvaluator"].includes(kind))
		return batchOf(ctx, genericFlags);
	return undefined;
};

export default { name: "foundryml-acls", prefix, handle } satisfies Service;
