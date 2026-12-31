import { existsSync } from "node:fs";
import { kvGet, kvSet, pg, transaction } from "../db";
import { listWorkbookMerges } from "../lib/workbook-merge-list";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { conjureErrorResponse, permissionDenied } from "../lib/conjure";
import { can, resolvePrincipal } from "../lib/authz";
import { saveState, state as compassState } from "../lib/compass-state";
import { currentUser } from "../lib/current-user";
import { previewRows, rowCountOf } from "../lib/dataset-rows";
import { datasetHead } from "../lib/dataset-staleness";
import { commitCsv, foundryTypeOfDuck, toCsv } from "../lib/dataset-write";
import { runWorkbookCode, type WorkbookTable } from "../lib/workbook-runtime";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { branches as datasetBranches, byRid, me, now, resources, scheduleFlush } from "../lib/store";
import {
	canReadTemplate,
	canSaveTemplateIn,
	importedTemplate,
	readableTemplates,
	renderTemplate,
	TEMPLATE_STATUSES,
} from "../lib/vector-templates";
import { enrollmentRid as knownEnrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";

type Profile = Record<string, unknown> & {
	rid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	projectRid?: string;
	importedProjectRids?: string[];
	enrollmentRid?: string;
	config?: Record<string, unknown>;
	permissions?: unknown;
};

type Version = {
	profileRid: string;
	version: number;
	createdBy: string;
	createdAt: string;
	profile: Profile;
};

const templateNamespace = "vector:templates";
const templateVersionNamespace = "vector:template-versions";
const templateRecentNamespace = "vector:template-recent";
const profileNamespace = "vector:profiles";

const recentUser = () => `${templateRecentNamespace}:${currentUser().id}`;
const recordRecentTemplate = (rid: string) => kvSet(recentUser(), rid, {});

const clearDefaultVersion = (rid: string) => pg`update kv set value = jsonb_set(value, '{isDefault}', 'false'::jsonb)
	where namespace = ${templateVersionNamespace} and key like ${`${rid}:%`}`;

const saveTemplateVersion = (rid: string, request: Record<string, unknown>, update: boolean) => transaction(async () => {
	const [row] = update ? await pg`select value from kv where namespace = ${templateNamespace} and key = ${rid} for update` : [];
	const previous = row?.value;
	if (update && !previous) return templateMissing();
	const [latest] = previous ? await pg`select max((value->>'version')::integer) as version from kv where namespace = ${templateVersionNamespace} and key like ${`${rid}:%`}` : [];
	const version = previous ? Number(latest?.version ?? 0) + 1 : 1;
	const isDefault = !previous || request.isDefault !== false;
	const inherited = Object.entries(previous ?? {}).filter(([key]) => key !== "commitMessage" && (!request.contents || ["externalId", "parentFolderRid", "parent"].includes(key)));
	const template = {
		...Object.fromEntries(inherited),
		...request,
		status: request.status ?? previous?.status ?? "RELEASED",
		isDefault,
		rid,
		templateRid: rid,
		version,
		createdBy: (previous?.createdBy as string | undefined) ?? me.id,
		createdAt: (previous?.createdAt as string | undefined) ?? now(),
		...(previous ? { updatedBy: me.id, updatedAt: now() } : {}),
	};
	if (isDefault) {
		await clearDefaultVersion(rid);
		await kvSet(templateNamespace, rid, template);
	}
	await kvSet(templateVersionNamespace, `${rid}:${version}`, template);
	await recordRecentTemplate(rid);
	return json(template);
});

const templateRows = async () =>
	readableTemplates(
		(await pg`select value from kv where namespace = ${templateNamespace} order by key`).map((row) => row.value),
	);

const templateByRid = async (rid: string) => {
	const [row] = (await pg`select value from kv where namespace = ${templateNamespace} and key = ${rid}`) as {
		value: Record<string, unknown>;
	}[];
	return row && (await canReadTemplate(row.value)) ? row.value : undefined;
};

const versionByRid = async (rid: string, version: string) => {
	const [row] = (await pg`
		select value from kv where namespace = ${templateVersionNamespace}
		and key = ${`${rid}:${version}`}
	`) as { value: Record<string, unknown> }[];
	return row && (await templateByRid(rid)) ? row.value : undefined;
};

const templateMissing = () => missing("TemplateService", "Template");

const canManageProfile = async (profile: { projectRid?: unknown }) => {
	if (currentUser().isAdmin) return true;
	if (typeof profile.projectRid !== "string" || !profile.projectRid) return false;
	return (await authorize(profile.projectRid, WRITE)).allowed;
};

const canImportProfile = async (profile: Profile) => {
	if (await canManageProfile(profile)) return true;
	const { groups, id } = await resolvePrincipal();
	const { ownerRoleGrants, viewerRoleGrants } = decoratedProfile(profile);
	return [ownerRoleGrants, viewerRoleGrants].flat().some((grant) =>
		grant?.type === "everyone" ||
		(grant?.type === "user" && grant.user?.id === id) ||
		(grant?.type === "group" && groups.has(grant.group?.id)));
};

const mayReadProfile = async (profile: Profile) => {
	if (!profile.projectRid) return true;
	for (const rid of [profile.projectRid, ...(profile.importedProjectRids ?? [])])
		if ((await authorize(rid, READ)).allowed) return true;
	return canImportProfile(profile);
};

const readableProfiles = async (profiles: Profile[]) => {
	const readable: Profile[] = [];
	for (const profile of profiles) if (await mayReadProfile(profile)) readable.push(profile);
	return readable;
};

const ownsTemplate = (template: Record<string, unknown> | undefined) =>
	!template || currentUser().isAdmin || template.createdBy === currentUser().id;

const defaultNamespace = "vector:default-profile";
const sessionNamespace = "vector:sessions";

type VectorSession = {
	sessionRid: string;
	workbookRid: string;
	branch: string;
	profileRid: string | null;
	sessionStartTime: string;
};

const sessionPage = (sessions: VectorSession[], input: unknown, pageSize: string | null) => {
	const token = input && typeof input === "object" ? (input as { nextPageToken?: unknown }).nextPageToken : null;
	if (token != null && (typeof token !== "string" || !/^\d+$/.test(token))) return undefined;
	const offset = token == null ? 0 : Number(token);
	const size = pageSize == null ? 100 : Number(pageSize);
	if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(size) || size < 1 || size > 1000) return undefined;
	return { values: sessions.slice(offset, offset + size), nextPageToken: offset + size < sessions.length ? String(offset + size) : null };
};

const listProfiles = async () => {
	return (await pg`
		select value from kv
		where namespace = ${profileNamespace}
		order by value->>'createdAt', key
	`) as { value: Profile }[];
};

const getProfile = async (rid: string) => {
	const [row] = (await pg`
		select value from kv
		where namespace = ${profileNamespace} and key = ${rid}
	`) as { value: Profile }[];
	return row?.value;
};

const saveProfile = async (profile: Profile) => {
	await kvSet(profileNamespace, profile.rid, profile);
	const [versionSeq] = (await pg`
		select coalesce(max((value->>'version')::bigint), 0) + 1 as next
		from kv where namespace = 'vector:profile-versions' and key like ${`${profile.rid}:%`}
	`) as { next: number }[];
	const version: Version = {
		profileRid: profile.rid,
		version: Number(versionSeq?.next ?? 1),
		createdBy: me.id,
		createdAt: profile.updatedAt,
		profile,
	};
	await kvSet(
		"vector:profile-versions",
		`${profile.rid}:${version.version}`,
		version,
	);
};

const deleteProfile = async (rid: string) => {
	await transaction(async () => {
		await pg`delete from kv where namespace = ${profileNamespace} and key = ${rid}`;
		await pg`delete from kv where namespace = ${defaultNamespace} and value->>'rid' = ${rid}`;
	});
};

const profileVersions = async (rid: string) => {
	return (await pg`
		select value from kv
		where namespace = 'vector:profile-versions' and key like ${`${rid}:%`}
		order by (value->>'version')::bigint desc
	`) as { value: Version }[];
};

const profileFromRequest = (
	request: Record<string, unknown>,
	extra: Record<string, unknown> = {},
): Profile => {
	const timestamp = now();
	return {
		...request,
		...extra,
		rid: `ri.vector.main.profile.${crypto.randomUUID()}`,
		createdBy: me.id,
		createdAt: timestamp,
		updatedAt: timestamp,
	};
};

const page = (values: unknown[]) => json({ values, nextPageToken: null });

const baseProfile = (profile: Profile) => {
	const config = profile.config ?? {};
	const environment = {
		artifactsSource: { type: "artifacts", artifacts: { backingRepositoryRids: [] } },
		jarDependencies: [],
		...(profile.environmentConfig as Record<string, unknown> | undefined),
		...(config.environmentConfig as Record<string, unknown> | undefined),
	} as Record<string, unknown>;
	const backingRepositoryRids = config.artifactsBackingRepos ?? profile.artifactsBackingRepos;
	return {
		profileRid: profile.rid,
		profileName: profile.profileName ?? profile.name ?? profile.rid,
		environmentConfig: {
			...environment,
			...(Array.isArray(backingRepositoryRids) && backingRepositoryRids.length
				? { artifactsSource: { type: "artifacts", artifacts: { backingRepositoryRids } } }
				: {}),
			condaEnvironmentBySubtype: {
				DEFAULT: { bootstrapPackageMatchSpecs: [], packageMatchSpecs: [] },
				...(environment.condaEnvironmentBySubtype as Record<string, unknown> | undefined),
			},
		},
		sparkConfig: profile.sparkConfig ?? { type: "profiles", profiles: profile.sparkProfilesConfig ?? { sparkProfiles: [] } },
	};
};

const decoratedProfile = (profile: Profile) => {
	const { orgMarkings, ownerRoleGrants, viewerRoleGrants } = {
		...profile,
		...(profile.permissions as Record<string, unknown> | undefined),
	} as Record<string, unknown>;
	return {
		...profile,
		orgMarkings: orgMarkings ?? [],
		ownerRoleGrants: ownerRoleGrants ?? [],
		viewerRoleGrants: viewerRoleGrants ?? [],
		profile: baseProfile(profile),
	};
};

type Node = {
	id: string;
	spec: unknown;
	inputs: unknown[];
	outputAlias?: string;
};

type PackageBuild = {
	buildString: string;
};

type PackageVersion = {
	packageVersion: string;
	packageBuilds: PackageBuild[];
	isCustom?: boolean;
};

type PackageInfo = {
	packageName: string;
	packageVersions: PackageVersion[];
};

type DataNodeInfo = {
	datasetRid: string;
	shouldCache: boolean;
	shouldPreview: boolean;
	shouldRowCount: boolean;
	shouldSever: boolean;
	shouldPersist: string;
};

type DataNode = {
	id: string;
	alias?: string;
	info: DataNodeInfo;
};

type DisplayNode = {
	id: string;
	options: unknown;
	percents?: { logicNodePercent: number; dataNodePercent: number };
	showDescription?: boolean;
};

type ColorGroup = { id: string; title: string; description?: string; color: string };

type TemplateGroup = Record<string, unknown> & {
	id: string;
	childNodes: Record<string, { logicNode: string }>;
};

type NodeBuild = { type: "vector"; vector: { buildRid: string } };

type Branch = {
	name: string;
	colorGroups?: ColorGroup[];
	templateGroups?: Record<string, TemplateGroup>;
	nodeBuilds?: Record<string, NodeBuild>;
	protectionSettings: { isProtected: boolean };
	logicNodes: Map<string, Node>;
	displayNodes: Map<string, DisplayNode>;
	dataNodes: Map<string, DataNode>;
	settings: Record<string, unknown>;
};
type ManualPreview = {
	type: "table";
	table: { header: string[]; rows: string[][]; rowCount: number; foundryFields: unknown[] };
};

const sessionPreviews = new WeakMap<Branch, Map<string, ManualPreview>>();
const nodeResults = new WeakMap<Branch, Map<string, { table?: WorkbookTable; stdout: string; stderr: string; error?: string }>>();

type Workbook = {
	rid: string;
	name: string;
	parentFolderRid: string;
	createdBy: string;
	outputFolderRid: string;
	comparisonParentFolderRid?: string;
	shouldAutoLayout?: boolean;
	useProjectScope?: boolean;
	branches: Map<string, Branch>;
};
export const workbooks = new Map<string, Workbook>();

type StoredBranch = Omit<Branch, "logicNodes" | "displayNodes" | "dataNodes"> & {
	logicNodes: [string, Node][];
	displayNodes: [string, DisplayNode][];
	dataNodes: [string, DataNode][];
};
type StoredWorkbook = Omit<Workbook, "branches"> & {
	branches: [string, StoredBranch][];
};

const serialize = (workbook: Workbook): StoredWorkbook => ({
	...workbook,
	branches: [...workbook.branches].map(([name, branch]) => [
		name,
		{
			...branch,
			logicNodes: [...branch.logicNodes],
			displayNodes: [...branch.displayNodes],
			dataNodes: [...branch.dataNodes],
		},
	]),
});

for (const row of (await pg`select value from kv where namespace = 'vector-workbook'`) as {
	value: StoredWorkbook;
}[])
	workbooks.set(row.value.rid, {
		...row.value,
		branches: new Map(
			row.value.branches.map(([name, branch]) => [
				name,
				{
					...branch,
					logicNodes: new Map(branch.logicNodes),
					displayNodes: new Map(branch.displayNodes),
					dataNodes: new Map(branch.dataNodes ?? []),
				},
			]),
		),
	});

const workbookDetail = ({ branches, ...detail }: Workbook) => ({
	workbook: {
		...detail,
		repositoryRid: detail.rid.replace("ri.vector.main.workbook.", "ri.stemma.main.repository."),
		useProjectScope: detail.useProjectScope ?? false,
	},
	defaultBranch: { name: [...branches.keys()][0] },
});

const branchDetail = (branch: Branch) => ({
	detail: {
		colorGroups: branch.colorGroups ?? [],
		environmentSettings: {},
		globalCodePerLanguage: {},
		openLocation: { left: 0, top: 0, scale: 1 },
		parameters: [],
		...branch.settings,
		name: branch.name,
		branch: branch.name,
		type: "WORKBOOK",
		parent: branch.name === "master" ? undefined : "master",
		protectionSettings: branch.protectionSettings,
	},
	permission: { canEdit: true, canMerge: true, canDelete: branch.name !== "master" },
});

export const saveWorkbook = (rid: string) => {
	const workbook = workbooks.get(rid);
	if (!workbook) return;
	return kvSet("vector-workbook", rid, serialize(workbook));
};
const missing = (service: string, thing: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `${service}:${thing}NotFound` },
		{ status: 404 },
	);
const invalid = () =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
		{ status: 400 },
	);

const projectMissing = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
		{ status: 404 },
	);

const availablePackages: PackageInfo[] = [
	{
		packageName: "python",
		packageVersions: [
			{ packageVersion: "3.11", packageBuilds: [], isCustom: false },
			{ packageVersion: "", packageBuilds: [] },
			{ packageVersion: "custom", packageBuilds: [], isCustom: true },
		],
	},
	{
		packageName: "pandas",
		packageVersions: [
			{ packageVersion: "2.2.3", packageBuilds: [], isCustom: false },
			{ packageVersion: "", packageBuilds: [] },
			{ packageVersion: "custom", packageBuilds: [], isCustom: true },
		],
	},
	{
		packageName: "numpy",
		packageVersions: [
			{ packageVersion: "2.1.2", packageBuilds: [], isCustom: false },
			{ packageVersion: "", packageBuilds: [] },
			{ packageVersion: "custom", packageBuilds: [], isCustom: true },
		],
	},
];

const packageCatalog = async () => {
	const repositories = await pg`select distinct repository_rid from artifacts_objects where layout = 'conda' and recalled_reason is null`;
	const readable = (await Promise.all(repositories.map(async ({ repository_rid: rid }) => (await authorize(rid)).allowed ? [rid as string] : []))).flat();
	const rows = await pg`select path from artifacts_objects where layout = 'conda' and recalled_reason is null and repository_rid = any(${readable}::text[]) order by path`;
	const packages = structuredClone(availablePackages);
	for (const row of rows) {
		const stem = String(row.path).split("/").at(-1)?.replace(/\.(tar\.bz2|conda)$/, "") ?? "";
		const parts = stem.split("-");
		if (parts.length < 3) continue;
		const name = parts.slice(0, -2).join("-");
		const version = parts.at(-2);
		if (!name || !version) continue;
		let info = packages.find((item) => item.packageName === name);
		if (!info) {
			info = { packageName: name, packageVersions: [] };
			packages.push(info);
		}
		if (!info.packageVersions.some((item) => item.packageVersion === version))
			info.packageVersions.push({ packageVersion: version, packageBuilds: [], isCustom: false });
	}
	return packages;
};

const environmentForProfile = (profile: Profile) => ({
	vectorEnvironmentByProfileSubtype: profile.config?.vectorEnvironmentByProfileSubtype ?? {
		DEFAULT: {
			condaEnvironmentDefinition: { bootstrapPackageMatchSpecs: [], packageMatchSpecs: [], ...(profile.config?.condaEnvironmentDefinition as object ?? {}) },
			bootstrapCondaDependencies: (profile.config?.condaEnvironmentDefinition as { bootstrapPackageMatchSpecs?: string[] } | undefined)?.bootstrapPackageMatchSpecs ?? [],
			requestedCondaDependencies: (profile.config?.condaEnvironmentDefinition as { packageMatchSpecs?: string[] } | undefined)?.packageMatchSpecs ?? [],
			javaDependencyCoordinates: profile.config?.javaDependencyCoordinates ?? [],
			sharedChannelNames: profile.config?.sharedChannelNames ?? [],
			artifactsSource: profile.config?.artifactsSource,
		},
	},
});

const profilesForWorkbook = async (workbook: Workbook) => {
	let parent = byRid(workbook.parentFolderRid);
	const seen = new Set<string>();
	while (parent?.parent && parent.type !== "compass-project" && !seen.has(parent.rid)) {
		seen.add(parent.rid);
		parent = byRid(parent.parent);
	}
	return (await listProfiles()).map((row) => row.value).filter((profile) =>
		(!profile.enrollmentRid || profile.enrollmentRid === knownEnrollmentRid) &&
		(!profile.projectRid || profile.projectRid === parent?.rid || profile.importedProjectRids?.includes(parent?.rid ?? "")),
	);
};

const branchEnvironment = async (branch: Branch, override?: Profile) => {
	if (!override && (branch.settings.vectorEnvironment || branch.settings.environment)) {
		const value = (branch.settings.vectorEnvironment ?? branch.settings.environment) as { backingRepositoryRids?: string[]; bootstrapCondaDependencies?: string[]; condaDependencies?: string[]; condaEnvironmentDefinition?: unknown };
		return value.condaEnvironmentDefinition ? value : {
			condaEnvironmentDefinition: { bootstrapPackageMatchSpecs: value.bootstrapCondaDependencies ?? [], packageMatchSpecs: value.condaDependencies ?? [] },
			artifactsSource: { type: "artifacts", artifacts: { backingRepositoryRids: value.backingRepositoryRids ?? [] } },
		};
	}
	const selection = branch.settings.profile as { profileRid?: string; profileSubType?: string } | undefined;
	const profile = override ?? (selection?.profileRid ? await getProfile(selection.profileRid) : undefined);
	if (!profile) return { condaEnvironmentDefinition: { bootstrapPackageMatchSpecs: [], packageMatchSpecs: [] } };
	const environments = environmentForProfile(profile).vectorEnvironmentByProfileSubtype as Record<string, unknown>;
	return environments[selection?.profileSubType ?? "DEFAULT"] ?? environments.DEFAULT;
};

const resolvedEnvironment = async (branch: Branch) => {
	if (branch.settings.pinnedEnvironment && typeof branch.settings.pinnedEnvironment === "object") return branch.settings.pinnedEnvironment;
	if (!branch.settings.profile && !branch.settings.vectorEnvironment && !branch.settings.environment)
		return branch.settings.resolvedEnvironment ?? null;
	const environment = await branchEnvironment(branch) as { condaEnvironmentDefinition?: { packageMatchSpecs?: string[]; bootstrapPackageMatchSpecs?: string[] } };
	const specs = [...(environment?.condaEnvironmentDefinition?.bootstrapPackageMatchSpecs ?? []), ...(environment?.condaEnvironmentDefinition?.packageMatchSpecs ?? [])];
	const packages = await packageCatalog();
	return {
		packages: specs.map((spec) => {
			const [name, requestedVersion] = spec.trim().split(/[=<>!\s]+/);
			const info = packages.find((item) => item.packageName === name);
			const version = requestedVersion || info?.packageVersions.find((item) => item.packageVersion && !item.isCustom)?.packageVersion;
			return { name, version: version ?? "unknown" };
		}),
	};
};

const makeDataNodeId = (logicNodeId: string) => `${logicNodeId}-data`;

const defaultShouldPersist = "USE_WORKBOOK_OUTPUT_FOLDER";

const placeholderDataNode = (logicNode: Node): DataNode => ({
	id: makeDataNodeId(logicNode.id),
	alias: logicNode.outputAlias,
	info: {
		datasetRid: "",
		shouldCache: false,
		shouldPreview: false,
		shouldRowCount: false,
		shouldSever: false,
		shouldPersist: defaultShouldPersist,
	},
});

type NodeEvaluation = { table?: WorkbookTable; stdout: string; stderr: string; error?: string };

const logicNodeView = (node: Node) => ({ ...node, output: makeDataNodeId(node.id) });

const displayNodeView = ({ id, options, percents, showDescription }: DisplayNode) => ({
	id,
	options: { position: { left: 0, top: 0 }, dimensions: { width: 300, height: 200 }, ...(options as object) },
	displaySpec: {
		type: "collapsed",
		collapsed: {
			logicNode: { logicNodeId: id, percent: percents?.logicNodePercent ?? 100 },
			dataNode: { dataNodeId: makeDataNodeId(id), percent: percents?.dataNodePercent ?? 0, showDescription: showDescription ?? true },
		},
	},
});

const dataNodeView = (branch: Branch, dataNode: DataNode) => {
	const spec = branch.logicNodes.get(dataNode.id.slice(0, -"-data".length))?.spec as {
		type?: string;
		importedDataset?: { datasetRid?: string };
		board?: { boardRefRid?: string };
	} | null | undefined;
	const { info } = dataNode;
	if (spec?.type === "importedDataset")
		return { ...dataNode, info: { ...info, type: "importedDataset", importedDataset: { datasetRid: spec.importedDataset?.datasetRid ?? "" } } };
	if (spec?.type === "board")
		return { ...dataNode, info: { ...info, type: "derivedContourDataset", derivedContourDataset: { datasetRid: info.datasetRid || (spec.board?.boardRefRid ?? "") } } };
	return { ...dataNode, info: { ...info, type: "derivedVectorDataset", derivedVectorDataset: info } };
};

const nodeViews = (branch: Branch, node: Node) => {
	const dataNode = branch.dataNodes.get(makeDataNodeId(node.id));
	const displayNode = branch.displayNodes.get(node.id);
	return {
		logicNode: logicNodeView(node),
		dataNode: dataNode && dataNodeView(branch, dataNode),
		displayNode: displayNode && displayNodeView(displayNode),
	};
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

const displayOptionsAfter = (current: unknown, request: Record<string, unknown>) =>
	isObject(request.options) ? request.options : { ...(current as object), ...request };

const resolveAliases = (branch: Branch, nodes: Node[]) => {
	const ids = new Map<string, string>();
	for (const node of [...branch.logicNodes.values(), ...nodes]) if (node.outputAlias) ids.set(node.outputAlias, makeDataNodeId(node.id));
	const resolve = (reference: string) =>
		branch.logicNodes.has(reference) || branch.dataNodes.has(reference) ? reference : (ids.get(reference) ?? reference);
	for (const node of nodes) {
		node.inputs = node.inputs.map((input) => (typeof input === "string" ? resolve(input) : input));
		const spec = node.spec as { type?: string; unresolvedCode?: { code?: string; language?: string; inputSpecMap?: Record<string, unknown> } } | null;
		if (spec?.type !== "unresolvedCode" || !spec.unresolvedCode) continue;
		const { inputSpecMap, ...code } = spec.unresolvedCode;
		node.spec = {
			type: "code",
			code: { ...code, inputSpecs: Object.fromEntries(Object.entries(inputSpecMap ?? {}).map(([alias, value]) => [resolve(alias), value])) },
		};
	}
};

const evaluateNode = async (branch: Branch, nodeId: string, memo: Map<string, Promise<NodeEvaluation>>, trail: string[] = []): Promise<NodeEvaluation> => {
	const cached = memo.get(nodeId);
	if (cached) return cached;
	const pending = (async (): Promise<NodeEvaluation> => {
		const node = branch.logicNodes.get(nodeId);
		if (!node) return { stdout: "", stderr: "", error: `Node ${nodeId} does not exist` };
		if (trail.includes(nodeId)) return { stdout: "", stderr: "", error: "The workbook has a cycle" };
		const spec = node.spec as { type?: string; manualEntryDataset?: { columnNames?: unknown[]; data?: unknown[] }; importedDataset?: { datasetRid?: string }; code?: { code?: string; language?: string } } | null;
		if (spec?.type === "manualEntryDataset") {
			const columns = (spec.manualEntryDataset?.columnNames ?? []).map(String);
			return { table: { columns, rows: (spec.manualEntryDataset?.data ?? []).filter(Array.isArray) as unknown[][] }, stdout: "", stderr: "" };
		}
		if (spec?.type === "importedDataset") {
			const datasetRid = spec.importedDataset?.datasetRid;
			if (!datasetRid || byRid(datasetRid)?.type !== "dataset") return { stdout: "", stderr: "", error: "The imported dataset does not exist" };
			if (!(await authorize(datasetRid)).allowed) return { stdout: "", stderr: "", error: "The imported dataset is not readable" };
			const result = await execute(limit(scan(datasetRid), 100000));
			return { table: { columns: result.columns.map((column) => column.name), rows: result.rows as unknown[][] }, stdout: "", stderr: "" };
		}
		if (spec?.type !== "code" || typeof spec.code?.code !== "string") return { stdout: "", stderr: "", error: "This node cannot be evaluated" };
		const inputs: Record<string, WorkbookTable> = {};
		for (const reference of node.inputs) {
			const raw = typeof reference === "string" ? reference : (reference as { nodeId?: string })?.nodeId;
			if (!raw) continue;
			const id = raw.endsWith("-data") ? raw.slice(0, -5) : raw;
			const source = branch.logicNodes.get(id);
			if (!source?.outputAlias) return { stdout: "", stderr: "", error: `Input ${raw} has no alias` };
			const evaluated = await evaluateNode(branch, id, memo, [...trail, nodeId]);
			if (!evaluated.table) return { stdout: evaluated.stdout, stderr: evaluated.stderr, error: evaluated.error ?? `Input ${source.outputAlias} produced no table` };
			inputs[source.outputAlias] = evaluated.table;
		}
		if (!node.outputAlias) return { stdout: "", stderr: "", error: "A code node needs an output alias" };
		try {
			return await runWorkbookCode((spec.code.language ?? "PYTHON").toUpperCase(), spec.code.code, node.outputAlias, inputs);
		} catch (error) {
			return { stdout: "", stderr: "", error: error instanceof Error ? error.message : String(error) };
		}
	})();
	memo.set(nodeId, pending);
	return pending;
};

const persistNodeOutput = (workbook: Workbook, branch: Branch, node: Node, table: WorkbookTable) => {
	const dataNode = branch.dataNodes.get(makeDataNodeId(node.id));
	if (!dataNode) return;
	let datasetRid = dataNode.info.datasetRid;
	if (!datasetRid || byRid(datasetRid)?.type !== "dataset") {
		datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
		const stamp = now();
		resources.push({ rid: datasetRid, name: node.outputAlias ?? node.id, type: "dataset", parent: workbook.outputFolderRid, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
		datasetBranches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: null, createdAt: stamp });
		dataNode.info.datasetRid = datasetRid;
	}
	const kinds = table.columns.map((_, index) => {
		const values = table.rows.map((row) => row[index]).filter((value) => value != null);
		if (values.length && values.every((value) => typeof value === "number")) return values.every(Number.isInteger) ? "LONG" : "DOUBLE";
		if (values.length && values.every((value) => typeof value === "boolean")) return "BOOLEAN";
		return foundryTypeOfDuck("VARCHAR");
	});
	commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(table.columns, table.rows), table.columns.map((name, index) => ({ name, type: kinds[index], nullable: true })));
};

const objectBody = async (ctx: Ctx) => {
	const request = await ctx.body();
	if (!request || typeof request !== "object" || Array.isArray(request)) {
		return undefined;
	}
	return request as Record<string, unknown>;
};

const validateProject = (request: Record<string, unknown>) => {
	if (typeof request.projectRid !== "string" || !request.projectRid)
		return true;
	return byRid(request.projectRid)?.type === "compass-project";
};

const readOnlyBranchPosts = new Set([
	"get-staleness",
	"paths-batchGet",
	"templateGroup-batchGet",
	"get-running",
	"logicNodes-batchGet",
	"displayNodes-batchGet",
	"dataNodes-batchGet",
	"logicNodes/buildOutputs-batchGet",
	"logicNodes-jobSpecUpdateStatus",
	"pollPython3CodeMigration",
	"pingSession",
	"duplicate",
	"duplicate-no-import",
	"duplicate/imports",
]);

const workbookWriteTarget = (path: string, method: string) => {
	if (method === "GET") return undefined;
	const match = /^\/workbooks\/([^/]+)(?:\/(.*))?$/.exec(path.slice("/vector/api".length));
	if (!match) return undefined;
	const tail = match[2] ?? "";
	if (method === "POST" && tail === "profilesIneligibleForCondaDocker") return undefined;
	const route = /^branches\/[^/]+\/(.+)$/.exec(tail)?.[1];
	if (method === "POST" && route && readOnlyBranchPosts.has(route)) return undefined;
	return decodeURIComponent(match[1]);
};

const vector = {
	name: "vector",
	prefix: "/vector/api",
	async handle(ctx: Ctx) {
		const target = workbookWriteTarget(ctx.path, ctx.method);
		if (target && workbooks.has(target)) {
			const decision = await authorize(target, WRITE);
			if (!decision.allowed) return deniedResponse(decision);
		}
		const response = await handleVector(ctx);
		const touched = ctx.path.match(/\/workbooks\/([^/]+)/)?.[1];
		if (touched && ctx.method !== "GET" && response?.ok && !ctx.path.endsWith("/duplicate/imports"))
			await saveWorkbook(decodeURIComponent(touched));
		return response;
	},
} satisfies Service;

export default vector;

export const workbookEditingBridge: Service = {
	name: "workbook-editing",
	prefix: "/ai-fde/api/workbooks",
	handle: (ctx) => {
		const path = ctx.path.slice("/ai-fde/api".length);
		if (!/^\/workbooks\/[^/]+\/branches\/[^/]+\/(?:parameters(?:\/[^/]+)?|paths(?:-batchGet|-pathOrdering|\/[^/]+(?:\/(?:addNode|removeNode))?)?)$/.test(path)) return undefined;
		return vector.handle({ ...ctx, path: `/vector/api${path}` });
	},
};

export const colorGroupsBridge: Service = {
	name: "color-groups-v2",
	prefix: "/ai-fde/api/workbooks",
	handle: (ctx) => {
		const path = ctx.path.slice("/ai-fde/api".length);
		if (!/^\/workbooks\/[^/]+\/branches\/[^/]+\/(?:colorGroups(?:-sort|\/[^/]+)?|templateGroup(?:-batchGet|\/[^/]+(?:\/delete)?)?)$/.test(path))
			return undefined;
		return vector.handle({ ...ctx, path: `/vector/api${path}` });
	},
};

const sparkSessionResponse = (branch: Branch, route: string, method: string) => {
	const cache = sessionPreviews.get(branch);
	if (route === "cachedDataNodes" && method === "GET") return json({ cachedDataNodes: [...(cache?.keys() ?? [])] });
	if (route === "invalidateSparkModule" && method === "POST") {
		cache?.clear();
		delete branch.settings.activeSessionRid;
		return new Response(null, { status: 204 });
	}
};

export const sparkSession: Service = {
	name: "spark-session",
	prefix: "/ai-fde/api/workbooks",
	async handle({ path, method }) {
		const match = /^\/ai-fde\/api\/workbooks\/([^/]+)\/branches\/([^/]+)\/(cachedDataNodes|invalidateSparkModule)$/.exec(path);
		if (!match) return;
		const [, rawRid, rawBranch, route] = match;
		if (method !== (route === "cachedDataNodes" ? "GET" : "POST")) return;
		try {
			const workbook = workbooks.get(decodeURIComponent(rawRid));
			if (!workbook) return missing("WorkbookService", "Workbook");
			const branch = workbook.branches.get(decodeURIComponent(rawBranch));
			if (!branch) return missing("WorkbookBranchService", "Branch");
			const response = sparkSessionResponse(branch, route, method);
			if (route === "invalidateSparkModule") await saveWorkbook(workbook.rid);
			return response;
		} catch (error) {
			if (error instanceof URIError) return invalid();
			throw error;
		}
	},
};

export const workbookBuildBridge: Service = {
	name: "workbook-build-v2",
	prefix: "/ai-fde/api/workbooks",
	handle: (ctx) => {
		const path = ctx.path.slice("/ai-fde/api".length);
		if (ctx.method !== "POST" || !/^\/workbooks\/[^/]+\/branches\/[^/]+\/(?:run-build|cancel-build|get-running)$/.test(path))
			return undefined;
		return vector.handle({ ...ctx, path: `/vector/api${path}` });
	},
};

export const workbookDuplicateBridge: Service = {
	name: "workbook-duplicate",
	prefix: "/ai-fde/api/workbooks",
	handle: (ctx) => {
		const path = ctx.path.slice("/ai-fde/api".length);
		if (ctx.method !== "POST" || !/^\/workbooks\/[^/]+\/branches\/[^/]+\/(?:duplicate|duplicate-no-import|duplicate\/imports)$/.test(path))
			return undefined;
		return vector.handle({ ...ctx, path: `/vector/api${path}` });
	},
};

const projectRidFor = (rid: string | undefined) => {
	const seen = new Set<string>();
	for (let cur = rid ? byRid(rid) : undefined; cur && !seen.has(cur.rid); cur = cur.parent ? byRid(cur.parent) : undefined) {
		seen.add(cur.rid);
		if (cur.type === "compass-project") return cur.rid;
	}
	return undefined;
};

const importsForBranch = (branch: Branch, targetFolderRid: string) => {
	const targetProjectRid = projectRidFor(targetFolderRid);
	const imported = new Set(targetProjectRid ? (compassState.imports[targetProjectRid] ?? []) : []);
	const rids = new Set<string>();
	for (const node of branch.logicNodes.values()) {
		const spec = node.spec as {
			type?: string;
			importedDataset?: { datasetRid?: string };
			template?: { templateRid?: string; paramMap?: Record<string, { datasetRid?: string }> };
		} | null;
		const candidates = [
			spec?.importedDataset?.datasetRid,
			spec?.template?.templateRid,
			...Object.values(spec?.template?.paramMap ?? {}).map((entry) => entry?.datasetRid),
		];
		for (const rid of candidates) {
			if (typeof rid !== "string" || !rid || !byRid(rid)) continue;
			if (!targetProjectRid || projectRidFor(rid) === targetProjectRid || imported.has(rid)) continue;
			rids.add(rid);
		}
	}
	return { targetProjectRid, rids: [...rids] };
};

const handleColorGroups = async (ctx: Ctx, branch: Branch, route: string) => {
	const match = /^colorGroups(?:\/([^/]+))?$/.exec(route);
	const groups = branch.colorGroups ?? [];
	if (route === "colorGroups-sort" && ctx.method === "POST") {
		const { orderedIds } = (await ctx.body()) ?? {};
		if (!Array.isArray(orderedIds) || new Set(orderedIds).size !== groups.length || orderedIds.length !== groups.length)
			return invalid();
		const ordered = orderedIds.map((id) => groups.find((group) => group.id === id));
		if (ordered.some((group) => !group)) return invalid();
		branch.colorGroups = ordered as ColorGroup[];
		return new Response(null, { status: 204 });
	}
	if (!match) return undefined;
	const id = match[1];
	if (!id && ctx.method === "GET") return json({ colorGroups: groups });
	const index = id ? groups.findIndex((group) => group.id === id) : -1;
	if (id && index < 0) return missing("ColorGroupV2Service", "ColorGroup");
	if (id && ctx.method === "DELETE") {
		groups.splice(index, 1);
		return new Response(null, { status: 204 });
	}
	if (ctx.method !== "POST") return undefined;
	const { title, description, color } = (await ctx.body()) ?? {};
	if (typeof title !== "string" || !title.trim() || typeof color !== "string" || !color ||
		(description != null && typeof description !== "string")) return invalid();
	const colorGroup: ColorGroup = { id: id ?? crypto.randomUUID(), title, description: description ?? undefined, color };
	if (id) groups.splice(index, 1, colorGroup);
	else groups.push(colorGroup);
	branch.colorGroups = groups;
	return json({ colorGroup });
};

const decode = (value: string) => decodeURIComponent(value);

const escapeSvg = (value: unknown) => String(value ?? "").slice(0, 80)
	.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const reportWidgetRoute = async (ctx: Ctx, path: string) => {
	const create = /^\/report\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
	if (!create && path !== "/report/preview") return undefined;
	const request = await ctx.body();
	const workbookRid = create ? decode(create[1]) : request?.widgetState?.workbookRid;
	const parentBranch = create ? decode(create[2]) : request?.widgetState?.parentBranch;
	const logicNodeId = create ? decode(create[3]) : request?.widgetState?.logicNodeId;
	if (typeof workbookRid !== "string" || typeof parentBranch !== "string" || typeof logicNodeId !== "string") return invalid();
	if (!(await authorize(workbookRid)).allowed) return conjureErrorResponse("PERMISSION_DENIED");
	const workbook = workbooks.get(workbookRid);
	const branch = workbook?.branches.get(parentBranch);
	const node = branch?.logicNodes.get(logicNodeId);
	if (!node || !branch) return missing("LogicNodeService", "LogicNode");
	const spec = node.spec as { importedDataset?: { datasetRid?: string } } | null;
	const datasetRid = spec?.importedDataset?.datasetRid;
	if (create) {
		return json({ parameters: [], widgetState: {
			version: "1.0.0", workbookRid, parentBranch, logicNodeId,
			tableId: makeDataNodeId(logicNodeId), provenance: datasetRid ? { [datasetRid]: {} } : {},
		} });
	}
	const source = `/vector/api/workbooks/${encodeURIComponent(workbookRid)}/branches/${encodeURIComponent(parentBranch)}/logicNodes/${encodeURIComponent(logicNodeId)}/buildOutputs`;
	const url = new URL(`${source}?includeFoundryPreview=true`, ctx.url);
	const response = await handleVector({ ...ctx, path: source, method: "GET", url });
	const output = await response?.json();
	if (output?.type === "redacted") return conjureErrorResponse("PERMISSION_DENIED");
	const table = output?.unredacted?.dataNodeOutput?.preview?.table as { header: string[]; rows: string[][]; rowCount: number } | undefined;
	if (!table) return json({ status: "FAILED", visualizations: [] });
	const lines = [table.header, ...table.rows.slice(0, 12)].map((row, index) => {
		const text = row.slice(0, 6).map(escapeSvg).join(" | ");
		return `<text x="12" y="${20 * (index + 1)}">${text}</text>`;
	});
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="${20 * lines.length + 12}"><g font-family="monospace" font-size="13">${lines.join("")}</g></svg>`;
	return json({ status: "FINISHED", preview: { rowCount: table.rowCount }, visualizations: [{ type: "base64Svg", base64Svg: Buffer.from(svg).toString("base64") }] });
};

async function handleVector(ctx: Ctx): Promise<Response | undefined> {
		const path = ctx.path.slice("/vector/api".length);
		const { method } = ctx;
		if (path.startsWith("/report/") && method === "POST") return reportWidgetRoute(ctx, path);
		if (path === "/profiles" && method === "GET") {
			return page(await readableProfiles((await listProfiles()).map((row) => row.value)));
		}
		if (path === "/profiles" && method === "POST") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			if (!validateProject(request)) return projectMissing();
			if (!(await canManageProfile(request))) return permissionDenied();
			const profile = profileFromRequest(request);
			await saveProfile(profile);
			return json(profile);
		}
		const projectMatch = /^\/profiles-for-project\/([^/]+)$/.exec(path);
		if (projectMatch && method === "GET") {
			const projectRid = decode(projectMatch[1]);
			if (byRid(projectRid)?.type !== "compass-project")
				return projectMissing();
			const available = (await listProfiles())
				.map((row) => row.value)
				.filter((profile) => profile.projectRid === projectRid || profile.importedProjectRids?.includes(projectRid));
			return json({ values: available, profiles: available.map(baseProfile), nextPageToken: null });
		}
		const enrollmentMatch = /^\/enrollment-profiles\/([^/]+)(?:\/(.*))?$/.exec(
			path,
		);
		if (enrollmentMatch) {
			const enrollmentRid = decode(enrollmentMatch[1]);
			const suffix = enrollmentMatch[2] ?? "";
			if (!suffix && method === "GET") {
				const enrolled = await readableProfiles(
					(await listProfiles())
						.map((row) => row.value)
						.filter((profile) => profile.enrollmentRid === enrollmentRid),
				);
				return json({ values: enrolled, decoratedProfiles: enrolled.map(decoratedProfile), nextPageToken: null });
			}
			if (!suffix && method === "POST") {
				if (!currentUser().isAdmin) return permissionDenied();
				const request = await objectBody(ctx);
				if (!request) return invalid();
				if (!validateProject(request)) return projectMissing();
				const profile = profileFromRequest(request, { enrollmentRid });
				await saveProfile(profile);
				return json(profile);
			}
			if (suffix === "default-new-profile" && method === "PUT") {
				if (!currentUser().isAdmin) return permissionDenied();
				const request = await objectBody(ctx);
				if (!request || typeof request.rid !== "string") return invalid();
				const profile = await getProfile(request.rid);
				if (!profile) return missing("ProfileService", "Profile");
				await kvSet(defaultNamespace, enrollmentRid, { rid: profile.rid });
				return json(profile);
			}
			if (suffix === "default-new-profile" && method === "GET") {
				const [row] = (await pg`
					select value from kv
					where namespace = ${defaultNamespace} and key = ${enrollmentRid}
				`) as { value: { rid?: string } }[];
				const rid = row?.value.rid;
				const profile =
					typeof rid === "string" ? await getProfile(rid) : undefined;
				return profile ? json(profile) : new Response(null, { status: 204 });
			}
		}
		const versionMatch = /^\/profile\/([^/]+)\/versions$/.exec(path);
		if (versionMatch && method === "POST") {
			const rid = decode(versionMatch[1]);
			const profile = await getProfile(rid);
			if (!profile) return missing("ProfileService", "Profile");
			if (!(await mayReadProfile(profile))) return permissionDenied();
			return page((await profileVersions(rid)).map((row) => row.value));
		}
		const profileMatch = /^\/profiles\/([^/]+)(?:\/(.*))?$/.exec(path);
		if (profileMatch) {
			const rid = decode(profileMatch[1]);
			const suffix = profileMatch[2] ?? "";
			const profile = await getProfile(rid);
			if (!profile) return missing("ProfileService", "Profile");
			if (!(await mayReadProfile(profile))) return permissionDenied();
			if (!suffix && method === "GET") return json(decoratedProfile(profile));
			const importing = suffix === "importToProjects" && method === "POST";
			if (method !== "GET" && !(await (importing ? canImportProfile : canManageProfile)(profile))) return permissionDenied();
			if (!suffix && method === "DELETE") {
				await deleteProfile(rid);
				return new Response(null, { status: 204 });
			}
			if (!suffix && method === "PUT") {
				const request = await objectBody(ctx);
				if (!request) return invalid();
				if (!validateProject(request)) return projectMissing();
				if (!(await canManageProfile({ projectRid: request.projectRid ?? profile.projectRid }))) return permissionDenied();
				const updated = {
					...profile,
					...request,
					rid,
					createdBy: profile.createdBy,
					createdAt: profile.createdAt,
					updatedAt: now(),
				};
				await saveProfile(updated);
				return json(updated);
			}
			if (suffix === "config" && method === "POST") {
				const request = await objectBody(ctx);
				if (!request) return invalid();
				const updated = {
					...profile,
					config: { ...(profile.config ?? {}), ...request },
					...(request.sparkProfilesConfig ? { sparkConfig: { type: "profiles", profiles: request.sparkProfilesConfig } } : {}),
					updatedAt: now(),
				};
				await saveProfile(updated);
				return json(decoratedProfile(updated));
			}
			if (suffix === "permissions" && method === "POST") {
				const request = await objectBody(ctx);
				if (!request) return invalid();
				const updated = { ...profile, permissions: request, updatedAt: now() };
				await saveProfile(updated);
				return json(decoratedProfile(updated));
			}
			if (importing) {
				const request = await objectBody(ctx);
				if (!request) return invalid();
				const projectRids = request.targetProjects ?? request.projectRids ?? request.projects;
				if (!Array.isArray(projectRids) || !projectRids.length) return invalid();
				const missingRid = projectRids.find(
					(projectRid) =>
						typeof projectRid !== "string" ||
						byRid(projectRid)?.type !== "compass-project",
				);
				if (missingRid) return projectMissing();
				const allowed = await Promise.all(projectRids.map((projectRid) => authorize(projectRid, WRITE)));
				if (allowed.some((decision) => !decision.allowed)) return permissionDenied();
				const importedProjectRids = [...new Set([...(profile.importedProjectRids ?? []), ...projectRids])];
				await saveProfile({ ...profile, importedProjectRids, updatedAt: now() });
				return page(
					projectRids.map((projectRid) => ({ projectRid, profileRid: rid })),
				);
			}
			if (
				suffix === "projects-without-import-permissions" &&
				method === "GET"
			) {
				const candidates = [...new Set([
					...(profile.projectRid ? [profile.projectRid] : []),
					...(profile.importedProjectRids ?? []),
				])];
				const denied = (await Promise.all(
					candidates.map(async (projectRid) => (await can(currentUser().id, projectRid, "compass:edit")) ? [] : [projectRid]),
				)).flat();
				return json({ projects: denied });
			}
			return undefined;
		}
		const accessMatch = /^\/access\/([^/]+)\/enrollment-profile-manager$/.exec(path);
		if (accessMatch && method === "GET") {
			const principal = await resolvePrincipal();
			return json(decode(accessMatch[1]) === knownEnrollmentRid && principal.isAdmin);
		}
		if (method === "GET" && path === "/useProfileV2") return json((await listProfiles()).length > 0);
		if (method === "GET" && path === "/artifacts-backed-profiles-enabled") {
			const [repo] = await pg`select rid from artifacts_repositories limit 1`;
			return json(Boolean(repo));
		}
		if ((path === "/getUnpinnableCondaPackages" && method === "GET") || (path === "/unpinnableCondaPackages" && method === "POST")) {
			const request = method === "POST" ? await objectBody(ctx) : {};
			if (!request) return invalid();
			const specs = [...new Set((await listProfiles()).flatMap(({ value }) => {
				if (Array.isArray(request.languages) && !request.languages.includes(value.language ?? "PYTHON")) return [];
				return (value.config?.condaEnvironmentDefinition as { bootstrapPackageMatchSpecs?: string[] } | undefined)?.bootstrapPackageMatchSpecs ?? [];
			}))];
			return json({ specs: specs.map((spec) => ({ packageName: spec.split(/[=<>!\s]+/)[0], matchConditions: [] })), unpinnableCondaPackages: specs.map((spec) => spec.split(/[=<>!\s]+/)[0]) });
		}
		if ((path === "/packages" && method === "GET") || (path === "/packagesV2" && method === "POST")) {
			const request = method === "POST" ? await objectBody(ctx) : {};
			if (!request) return invalid();
			const packages = await packageCatalog();
			return json({ packageInfos: packages.filter((item) => !Array.isArray(request.packageNames) || request.packageNames.includes(item.packageName)) });
		}
		if (path === "/required-backing-repos" && method === "GET") {
			const rows = (await pg`select rid from artifacts_repositories order by rid`) as { rid: string }[];
			return json({ repositories: rows.map((r) => r.rid) });
		}
		if (path === "/getDefaultPins" && method === "GET") {
			const profiles = await listProfiles();
			return json({ packageMatchSpecs: Object.assign({}, ...profiles.map(({ value }) => value.config?.defaultPins ?? {})) });
		}
		if (path === "/workbooks" && method === "POST") {
			const body = await ctx.body();
			if (
				typeof body?.name !== "string" ||
				typeof body?.parentFolderRid !== "string"
			)
				return invalid();
			const parent = byRid(body.parentFolderRid);
			if (!parent) return missing("WorkbookV2Service", "Folder");
			if (!["compass-folder", "compass-project"].includes(parent.type))
				return invalid();
			const rid = `ri.vector.main.workbook.${crypto.randomUUID()}`;
			const branch: Branch = {
				name: "master",
				protectionSettings: { isProtected: false },
				logicNodes: new Map(),
				displayNodes: new Map(),
				dataNodes: new Map(),
				settings: {},
			};
			const workbook: Workbook = {
				rid,
				name: body.name,
				parentFolderRid: parent.rid,
				outputFolderRid: parent.rid,
				createdBy: me.id,
				branches: new Map([["master", branch]]),
			};
			workbooks.set(rid, workbook);
			await saveWorkbook(rid);
			const stamp = now();
			resources.push({
				rid,
				name: body.name,
				type: "vector-workbook",
				parent: parent.rid,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
			});
			scheduleFlush();
			return json(workbookDetail(workbook));
		}
		if (["/templates", "/template"].includes(path) && method === "GET")
			return json(await templateRows());
		if (["/template/recent", "/templates-getRecent"].includes(path) && method === "GET") {
			const rows = await pg`select t.value from kv h join kv t on t.key = h.key and t.namespace = ${templateNamespace} where h.namespace = ${recentUser()} order by h.updated_at desc, h.key`;
			return json((await readableTemplates(rows.map(row => row.value))).slice(0, 50));
		}
		if (path === "/template/can-export" && method === "GET") {
			const principal = await resolvePrincipal(currentUser().id);
			const rows = await templateRows();
			const canExport = !principal.disabled && rows.some(row => currentUser().isAdmin || row.createdBy === currentUser().id);
			return json({ canExport });
		}
		if (["/templates", "/templatev2", "/templatev2/import/from-file/json"].includes(path) && method === "POST") {
			const body = await objectBody(ctx);
			if (!body) return invalid();
			const importing = path.endsWith("/json");
			const request = importing ? importedTemplate(body) : body;
			const parent = ctx.url.searchParams.get("parent");
			const filename = ctx.url.searchParams.get("filename");
			const claimedRid = request.templateRid ?? request.rid;
			const previous = !importing
				? undefined
				: typeof claimedRid === "string"
					? await templateByRid(claimedRid)
					: !parent && typeof request.externalId === "string"
						? (await templateRows()).find((template) => template.externalId === request.externalId)
						: undefined;
			if (!ownsTemplate(previous)) return permissionDenied();
			const rid = previous ? String(previous.rid) : `ri.vector.main.template.${crypto.randomUUID()}`;
			const merged = { ...request, ...(parent ? { parent, parentFolderRid: parent } : {}), ...(filename && typeof request.title !== "string" ? { title: filename.replace(/\.json$/i, "") } : {}) };
			if (!(await canSaveTemplateIn(merged, previous))) return permissionDenied();
			return saveTemplateVersion(rid, merged, Boolean(previous));
		}
		const profileSessions = /^\/sessions\/profiles\/([^/]+)$/.exec(path);
		if (profileSessions && method === "POST") {
			const rid = decode(profileSessions[1]);
			if (!(await getProfile(rid))) return missing("ProfileService", "Profile");
			const rows = await pg`select value from kv where namespace = ${sessionNamespace} and value->>'profileRid' = ${rid} order by value->>'sessionStartTime' desc, key desc` as { value: VectorSession }[];
			const visible = await Promise.all(rows.map(async (row) => (await authorize(row.value.workbookRid)).allowed));
			const page = sessionPage(rows.filter((_, index) => visible[index]).map((row) => row.value), await ctx.body(), ctx.url.searchParams.get("pageSize"));
			return page ? json({ profileSessions: page.values, nextPageToken: page.nextPageToken }) : invalid();
		}
		const history = /^\/sessions\/workbooks\/([^/]+)\/branches\/([^/]+)(?:\/session\/([^/]+))?$/.exec(path);
		if (history) {
			const workbook = workbooks.get(decode(history[1]));
			if (!workbook) return missing("WorkbookV2Service", "Workbook");
			const branch = workbook.branches.get(decode(history[2]));
			if (!branch) return missing("WorkbookBranchService", "Branch");
			if (history[3] && method === "GET") {
				const session = await kvGet<VectorSession>(sessionNamespace, decode(history[3]));
				if (!session || session.workbookRid !== workbook.rid || session.branch !== branch.name) return missing("SessionHistoryService", "Session");
				return json({ session });
			}
			if (!history[3] && method === "POST") {
				const rows = await pg`select value from kv where namespace = ${sessionNamespace} and value->>'workbookRid' = ${workbook.rid} and value->>'branch' = ${branch.name} order by value->>'sessionStartTime' desc, key desc` as { value: VectorSession }[];
				const page = sessionPage(rows.map((row) => row.value), await ctx.body(), ctx.url.searchParams.get("pageSize"));
				return page ? json({ workbookBranchSessions: page.values, nextPageToken: page.nextPageToken }) : invalid();
			}
		}
		const pinned = path.match(
			/^\/sessions\/workbooks\/([^/]+)\/branches\/([^/]+)\/(getPinnedSession|pinSession|unpinSession)$/,
		);
		if (pinned) {
			const workbook = workbooks.get(decode(pinned[1]));
			if (!workbook) return missing("WorkbookV2Service", "Workbook");
			const branch = workbook.branches.get(decode(pinned[2]));
			if (!branch) return missing("WorkbookBranchService", "Branch");
			if (pinned[3] === "getPinnedSession" && method === "GET")
				return json(branch.settings.pinnedSessionRid ? { rollbackSession: { sessionRid: branch.settings.pinnedSessionRid, pinnedSessionRid: branch.settings.pinnedSessionRid } } : {});
			if (pinned[3] === "pinSession" && method === "POST") {
				const body = await objectBody(ctx);
				if (typeof body?.pinnedSessionRid !== "string" || !body.pinnedSessionRid) return invalid();
				const session = await kvGet<VectorSession>(sessionNamespace, body.pinnedSessionRid);
				if (!session || session.workbookRid !== workbook.rid || session.branch !== branch.name) return missing("SessionHistoryService", "Session");
				branch.settings.pinnedSessionRid = body.pinnedSessionRid;
				await saveWorkbook(workbook.rid);
				return json({ rollbackSession: { sessionRid: body.pinnedSessionRid, pinnedSessionRid: body.pinnedSessionRid } });
			}
			if (pinned[3] === "unpinSession" && method === "DELETE") {
				delete branch.settings.pinnedSessionRid;
				await saveWorkbook(workbook.rid);
				return new Response(null, { status: 204 });
			}
		}
		if (["/templates-batchGetVersions", "/template/versions"].includes(path) && method === "POST") {
			const request = await ctx.body();
			const wanted = request?.templateVersions ?? {};
			const templates: Record<string, Record<string, unknown>> = {};
			for (const [rid, versions] of Object.entries(wanted)) {
				if (!Array.isArray(versions)) continue;
				const found: Record<string, unknown> = {};
				for (const version of versions) {
					const record = await versionByRid(rid, String(version));
					if (record) found[String(version)] = record;
				}
				templates[rid] = found;
			}
			return json({ templates });
		}
		const render = /^\/template\/([^/]+)\/([^/]+)\/render$/.exec(path);
		if (render && method === "POST") {
			const rid = decode(render[1]);
			const record = await versionByRid(rid, decode(render[2]));
			if (!record) return templateMissing();
			const code = renderTemplate(record, (await ctx.body()) ?? {});
			if (code === undefined) return invalid();
			await recordRecentTemplate(rid);
			return json({ code });
		}
		const statuses = /^\/template\/([^/]+)\/status$/.exec(path);
		if (statuses && method === "GET") {
			const rid = decode(statuses[1]);
			const records = await pg`select value from kv where namespace = ${templateVersionNamespace} and key like ${`${rid}:%`}`;
			const template = await templateByRid(rid);
			if (!template) return templateMissing();
			return json({
				defaultVersion: template.version,
				statuses: records.map(({ value }) => ({
					version: value.version,
					status: value.status ?? "RELEASED",
					createdAt: value.updatedAt ?? value.createdAt,
					createdBy: value.updatedBy ?? value.createdBy,
					commitMessage: value.commitMessage,
				})),
			});
		}
		const updateStatus = /^\/template\/([^/]+)\/([^/]+)\/status$/.exec(path);
		if (updateStatus && method === "POST") {
			const rid = decode(updateStatus[1]);
			const version = decode(updateStatus[2]);
			const existing = await versionByRid(rid, version);
			if (!existing) return templateMissing();
			if (!ownsTemplate(await templateByRid(rid))) return permissionDenied();
			const body = await ctx.body();
			if (!TEMPLATE_STATUSES.includes(body?.status)) return invalid();
			const updated = { ...existing, status: body.status };
			await kvSet(templateVersionNamespace, `${rid}:${version}`, updated);
			if ((await templateByRid(rid))?.version === existing.version)
				await kvSet(templateNamespace, rid, updated);
			return json(updated);
		}
		const setDefault = /^\/template\/([^/]+)\/([^/]+)\/default$/.exec(path);
		if (setDefault && method === "POST") {
			const rid = decode(setDefault[1]);
			const target = await versionByRid(rid, decode(setDefault[2]));
			if (!target) return templateMissing();
			const current = await templateByRid(rid);
			if (!ownsTemplate(current)) return permissionDenied();
			const updated = { ...target, isDefault: true, parentFolderRid: current?.parentFolderRid, parent: current?.parent };
			await transaction(async () => {
				await clearDefaultVersion(rid);
				await kvSet(templateNamespace, rid, updated);
				await kvSet(templateVersionNamespace, `${rid}:${decode(setDefault[2])}`, updated);
			});
			return json(updated);
		}
		const byVersion = /^\/(?:template|templates)\/([^/]+)\/(?:versions\/)?([^/]+)$/.exec(path);
		if (byVersion && method === "GET") {
			const record = await versionByRid(decode(byVersion[1]), decode(byVersion[2]));
			return record ? json(record) : templateMissing();
		}
		const templateRoute = /^\/(?:template|templates|templateV2)\/([^/]+)$/.exec(path);
		if (templateRoute && method === "GET") {
			const template = await templateByRid(decode(templateRoute[1]));
			return template ? json(template) : templateMissing();
		}
		if (templateRoute && method === "POST") {
			const rid = decode(templateRoute[1]);
			const request = await objectBody(ctx);
			if (!request) return invalid();
			const previous = await templateByRid(rid);
			if (!previous) return templateMissing();
			if (!ownsTemplate(previous) || !(await canSaveTemplateIn(request, previous))) return permissionDenied();
			return saveTemplateVersion(rid, request, true);
		}
		if (templateRoute && method === "DELETE") {
			const rid = decode(templateRoute[1]);
			const template = await templateByRid(rid);
			if (!template) return templateMissing();
			if (!ownsTemplate(template)) return permissionDenied();
			await transaction(async () => {
				await pg`delete from kv where namespace = ${templateNamespace} and key = ${rid}`;
				await pg`delete from kv where starts_with(namespace, ${`${templateRecentNamespace}:`}) and key = ${rid}`;
				await pg`delete from kv where namespace = ${templateVersionNamespace} and key like ${`${rid}:%`}`;
			});
			return json({});
		}
		const match = path.match(/^\/workbooks\/([^/]+)(?:\/(.*))?$/);
		if (!match) return undefined;
		const workbook = workbooks.get(decode(match[1]));
		if (!workbook) return missing("WorkbookV2Service", "Workbook");
		const tail = match[2] ?? "";
		if (!tail && method === "GET") return json(workbookDetail(workbook));
		if (tail === "projectScopeMigrationStatus" && method === "GET")
			return json({ status: workbook.useProjectScope ? "ALREADY_MIGRATED" : "SHOULD_NOT_MIGRATE" });
		if (tail === "enableProjectScope" && method === "POST") {
			const parent = byRid(workbook.parentFolderRid);
			const seen = new Set<string>();
			let project = parent;
			while (project && project.type !== "compass-project" && project.parent && !seen.has(project.rid)) {
				seen.add(project.rid);
				project = byRid(project.parent);
			}
			if (project?.type !== "compass-project") return invalid();
			workbook.useProjectScope = true;
			await saveWorkbook(workbook.rid);
			return json({ enabled: true, branchesWithErrors: {} });
		}
		if (tail === "pathAutoLayout" && method === "POST") {
			const input = await ctx.body();
			if (typeof input?.shouldAutoLayout !== "boolean") return invalid();
			workbook.shouldAutoLayout = input.shouldAutoLayout;
			await saveWorkbook(workbook.rid);
			return new Response(null, { status: 204 });
		}
		if (tail === "comparisonParentFolder" && method === "POST") {
			const input = await ctx.body();
			const folder = typeof input?.folderRid === "string" ? byRid(input.folderRid) : undefined;
			if (!folder) return missing("WorkbookV2Service", "Folder");
			if (!["compass-folder", "compass-project"].includes(folder.type)) return invalid();
			workbook.comparisonParentFolderRid = folder.rid;
			await saveWorkbook(workbook.rid);
			return new Response(null, { status: 204 });
		}
		if (tail === "merges" && method === "GET") return json({ merges: await listWorkbookMerges(workbook.rid, ctx.url.searchParams.getAll("status")) });
		if (tail === "canEnableOptionalPersistence" && method === "GET")
			return json(Boolean(workbook.useProjectScope) && [...workbook.branches.values()].some((branch) => branch.settings.enableOptionalPersistence !== true));
		if (tail === "profilesIneligibleForCondaDocker" && method === "POST") {
			const request = await objectBody(ctx);
			if (!Array.isArray(request?.profiles)) return invalid();
			const eligible = await profilesForWorkbook(workbook);
			return json(request.profiles.filter((rid) => !eligible.some((profile) => profile.rid === rid && profile.config?.condaDockerEnabled !== false)));
		}
		if (
			["availableVectorEnvironments", "availableVectorEnvironmentsV2"].includes(tail) &&
			method === "GET"
		)
			return json({ profilesAndEnvironments: Object.fromEntries((await profilesForWorkbook(workbook)).map((profile) => [profile.name ?? profile.rid, environmentForProfile(profile)])) });
		if (tail === "defaultVectorEnvironment" && method === "GET") {
			const selected = await kvGet<{ rid: string }>(defaultNamespace, knownEnrollmentRid);
			const profiles = await profilesForWorkbook(workbook);
			const profile = profiles.find((item) => item.rid === selected?.rid) ?? profiles[0];
			return json(profile ? environmentForProfile(profile) : { vectorEnvironmentByProfileSubtype: {} });
		}
		if (tail === "outputFolder" && method === "POST") {
			const body = await ctx.body();
			const folder =
				typeof body?.folderRid === "string" ? byRid(body.folderRid) : undefined;
			if (!folder) return missing("WorkbookV2Service", "Folder");
			if (!["compass-folder", "compass-project"].includes(folder.type))
				return invalid();
			workbook.outputFolderRid = folder.rid;
			await saveWorkbook(workbook.rid);
			return new Response(null, { status: 204 });
		}
		if (tail === "branches" && method === "GET")
			return json({
				decoratedBranchDetails: [...workbook.branches.values()].map(branchDetail),
				values: [...workbook.branches.values()].map((branch) => ({
						name: branch.name,
					protectionSettings: branch.protectionSettings,
				})),
				nextPageToken: null,
			});
		if (tail === "branches" && method === "POST") {
			const body = await ctx.body();
			if (typeof body?.name !== "string" || !body.name) return invalid();
			if (workbook.branches.has(body.name))
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "WorkbookBranchService:BranchAlreadyExists",
					},
					{ status: 409 },
				);
			const fromBranchName =
				typeof body?.fromBranchName === "string" && body.fromBranchName
					? body.fromBranchName
					: "master";
			const from = workbook.branches.get(fromBranchName);
			const cloned: Branch | undefined = from
				? {
						name: body.name,
						protectionSettings: { ...from.protectionSettings },
						logicNodes: new Map(
							[...from.logicNodes].map(([id, node]) => [
								id,
								{
									...node,
									inputs: structuredClone(node.inputs),
									spec: structuredClone(node.spec),
								},
							]),
						),
						displayNodes: new Map(
							[...from.displayNodes].map(([id, display]) => [
								id,
								{
									...display,
									options: structuredClone(display.options),
								},
							]),
						),
						dataNodes: new Map(
							[...from.dataNodes].map(([id, dataNode]) => [
								id,
								structuredClone(dataNode),
							]),
						),
						settings: Object.fromEntries(Object.entries(structuredClone(from.settings)).filter(([key]) => key !== "activeSessionRid" && key !== "pinnedSessionRid")),
						colorGroups: structuredClone(from.colorGroups ?? []),
						templateGroups: structuredClone(from.templateGroups ?? {}),
				  }
				: undefined;
			if (fromBranchName !== "master" && !from)
				return missing("WorkbookBranchService", "Branch");
			workbook.branches.set(
				body.name,
				cloned ?? {
					name: body.name,
					protectionSettings: { isProtected: false },
					logicNodes: new Map(),
					displayNodes: new Map(),
					dataNodes: new Map(),
					settings: {},
				},
			);
			return json({ name: body.name });
		}
		const branchMatch = tail.match(/^branches\/([^/]+)(?:\/(.*))?$/);
		if (!branchMatch) return undefined;
		const branch = workbook.branches.get(decodeURIComponent(branchMatch[1]));
		if (!branch) return missing("WorkbookBranchService", "Branch");
		const route = branchMatch[2] ?? "";
		if (route === "get-staleness" && method === "POST") {
			const request = await objectBody(ctx);
			if (!request || (request.nodeIdsFilter !== undefined && !Array.isArray(request.nodeIdsFilter))) return invalid();
			const ids = request.nodeIdsFilter ?? [...branch.dataNodes.keys()];
			return json(Object.fromEntries(ids.flatMap((id: string) => {
				const node = branch.dataNodes.get(id) ?? branch.dataNodes.get(makeDataNodeId(id));
				if (!node) return [];
				const own = datasetHead(node.info.datasetRid, branch.name);
				const logicId = id.endsWith("-data") ? id.slice(0, -5) : id;
				const logic = branch.logicNodes.get(logicId);
				const inputHeads = (logic?.inputs ?? []).flatMap((input) => {
					const ref = typeof input === "string" ? input : (input as { nodeId?: string })?.nodeId;
					const source = ref && (branch.dataNodes.get(ref) ?? branch.dataNodes.get(makeDataNodeId(ref)));
					const head = source && datasetHead(source.info.datasetRid, branch.name);
					return head ? [head] : [];
				});
				const isDataStale = !own || inputHeads.some((head) => (head.closedAt ?? head.startedAt) > (own.closedAt ?? own.startedAt));
				return [[id, { isDataStale }]];
			})));
		}
		if (/^colorGroups(?:-sort|\/[^/]+)?$/.test(route))
			return handleColorGroups(ctx, branch, route);
		if (route === "authoringPushEvents" && (method === "GET" || method === "POST")) {
			const { handleAuthoringPush } = await import("./authoring-push");
			return handleAuthoringPush(ctx, workbook.rid, branch.name);
		}
		if (!route && method === "GET")
			return json({ decoratedBranchDetail: branchDetail(branch) });
		if (route === "environmentv2" && method === "GET")
			return json(await branchEnvironment(branch));
		const sparkResponse = sparkSessionResponse(branch, route, method);
		if (sparkResponse) return sparkResponse;
		if (route === "pingSession" && method === "POST") {
			let sessionRid = branch.settings.activeSessionRid as string | undefined;
			if (!sessionRid) {
				sessionRid = `ri.vector.main.session.${crypto.randomUUID()}`;
				const profile = branch.settings.profile as { profileRid?: unknown } | undefined;
				const session: VectorSession = {
					sessionRid,
					workbookRid: workbook.rid,
					branch: branch.name,
					profileRid: typeof profile?.profileRid === "string" ? profile.profileRid : null,
					sessionStartTime: now(),
				};
				branch.settings.activeSessionRid = sessionRid;
				try {
					await kvSet(sessionNamespace, sessionRid, session);
				} catch (error) {
					if (branch.settings.activeSessionRid === sessionRid) delete branch.settings.activeSessionRid;
					throw error;
				}
			}
			return json({ frontendPingTimeoutInSeconds: 30, statusDetailByLanguage: {}, sparkModuleRid: sessionRid });
		}
		if (route === "lock") {
			const key = JSON.stringify([workbook.rid, branch.name]);
			const locks = "vector-branch-locks";
			const user = currentUser();
			if (method === "GET") {
				const lock = await kvGet<{ owner: string; username: string; expiresAt: number }>(locks, key);
				if (!lock || lock.expiresAt <= Date.now()) return json({ lockStatus: "UNLOCKED" });
				if (lock.owner === user.id) return json({ lockStatus: "LOCKED_BY_ME" });
				return json({ lockStatus: "LOCKED", lockOwner: lock.username });
			}
			if (method === "PUT") {
				const rows = await pg`
					insert into kv (namespace, key, value) values (${locks}, ${key}, ${pg.json({ owner: user.id, username: user.username, expiresAt: Date.now() + 60_000 })})
					on conflict (namespace, key) do update set value = excluded.value
					where kv.value->>'owner' = ${user.id} or (kv.value->>'expiresAt')::bigint <= ${Date.now()}
					returning key`;
				return rows.length ? new Response(null, { status: 204 }) : json({ errorCode: "CONFLICT", errorName: "WorkbookBranchService:BranchLocked" }, 409);
			}
			if (method === "DELETE") {
				await pg`delete from kv where namespace = ${locks} and key = ${key} and value->>'owner' = ${user.id}`;
				return new Response(null, { status: 204 });
			}
		}
		const paths = (branch.settings.paths ?? []) as Array<{ id: string; name?: string; description?: string; logicNodeIds: string[] }>;
		const pathMatch = /^paths\/([^/]+)(?:\/(addNode|removeNode))?$/.exec(route);
		if (route === "paths-batchGet" && method === "POST") {
			const input = await ctx.body();
			const ids = Array.isArray(input) ? input : input?.pathIds ?? input?.ids;
			return json({ paths: Array.isArray(ids) && ids.length ? paths.filter((entry) => ids.includes(entry.id)) : paths });
		}
		if (route === "paths" && method === "POST") {
			const input = await objectBody(ctx);
			if (!input || typeof input.name !== "string" || (input.nodes !== undefined && (!Array.isArray(input.nodes) || input.nodes.some((node) => typeof node !== "string")))) return invalid();
			const path = { ...input, id: crypto.randomUUID(), logicNodeIds: Array.isArray(input.nodes) ? input.nodes.map(String) : [] };
			paths.push(path);
			branch.settings.paths = paths;
			branch.settings.pathOrdering = paths.map((entry) => entry.id);
			return json({ path });
		}
		if (route === "paths-pathOrdering" && method === "POST") {
			const input = await objectBody(ctx);
			const order = input?.pathOrdering;
			if (!Array.isArray(order) || order.length !== paths.length || new Set(order).size !== paths.length || order.some((id) => !paths.some((entry) => entry.id === id))) return invalid();
			branch.settings.paths = order.map((id) => paths.find((entry) => entry.id === id));
			branch.settings.pathOrdering = order;
			return json({ pathOrdering: order });
		}
		if (pathMatch) {
			const path = paths.find((entry) => entry.id === decodeURIComponent(pathMatch[1]));
			if (!path) return missing("PathV2Service", "Path");
			if (!pathMatch[2] && method === "DELETE") {
				branch.settings.paths = paths.filter((entry) => entry !== path);
				branch.settings.pathOrdering = paths.filter((entry) => entry !== path).map((entry) => entry.id);
				return json(null);
			}
			if (method === "POST") {
				const input = await objectBody(ctx);
				if (!input || (input.nodes !== undefined && (!Array.isArray(input.nodes) || input.nodes.some((node) => typeof node !== "string")))) return invalid();
				if (!pathMatch[2]) {
					if (typeof input.name === "string") path.name = input.name;
					if (typeof input.description === "string") path.description = input.description;
					if (Array.isArray(input.nodes)) path.logicNodeIds = input.nodes.map(String);
				} else {
					if (typeof input.node !== "string") return invalid();
					if (pathMatch[2] === "removeNode") path.logicNodeIds = path.logicNodeIds.filter((node) => node !== input.node);
					else if (!path.logicNodeIds.includes(input.node)) path.logicNodeIds.splice(Math.min(path.logicNodeIds.length, Math.max(0, Number(input.index) || 0)), 0, input.node);
				}
				return json({ path });
			}
		}
		const parameters = (branch.settings.parameters ?? []) as Array<Record<string, unknown> & { id: string }>;
		const parameterMatch = /^parameters\/([^/]+)$/.exec(route);
		if (route === "parameters" && method === "POST") {
			const input = await objectBody(ctx);
			if (!input?.parameter || typeof input.parameter !== "object" || Array.isArray(input.parameter)) return invalid();
			const parameter = input.parameter as Record<string, unknown> & { id: string };
			if (typeof parameter.id !== "string" || parameters.some((entry) => entry.id === parameter.id)) return invalid();
			parameters.push(parameter);
			branch.settings.parameters = parameters;
			return json({ parameter });
		}
		if (parameterMatch) {
			const id = decodeURIComponent(parameterMatch[1]);
			const parameter = parameters.find((entry) => entry.id === id);
			if (!parameter) return missing("ParameterService", "Parameter");
			if (method === "DELETE") {
				branch.settings.parameters = parameters.filter((entry) => entry !== parameter);
				return json(null);
			}
			if (method === "GET") {
				const references = (value: unknown): boolean => value === id || (Array.isArray(value) ? value.some(references) : !!value && typeof value === "object" && Object.values(value).some(references));
				return json({ tableUsages: [...branch.logicNodes.values()].filter((node) => references(node.spec) || references(node.inputs)).map((node) => ({ logicNodeId: node.id })) });
			}
			if (method === "POST") {
				const input = await objectBody(ctx);
				if (!input?.parameter || typeof input.parameter !== "object" || Array.isArray(input.parameter)) return invalid();
				Object.assign(parameter, input.parameter, { id });
				return json({ parameter });
			}
		}
		if (route === "templateGroup-batchGet" && method === "POST") {
			const body = await ctx.body();
			const groups = branch.templateGroups ?? {};
			return json({ templateGroups: Object.values(groups).filter((group) => !Array.isArray(body?.templateGroupIds) || body.templateGroupIds.includes(group.id)) });
		}
		const running = branch.nodeBuilds ?? {};
		if (method === "POST" && (route === "run-build" || route === "cancel-build")) {
			const decision = await authorize(workbook.rid, WRITE);
			if (!decision.allowed) return deniedResponse(decision);
		}
		if (route === "get-running" && method === "POST")
			return json({ nodeBuilds: running });
		if (route === "run-build" && method === "POST") {
			const input = await objectBody(ctx);
			const seeds = Array.isArray(input?.nodeIdsFilter)
				? input.nodeIdsFilter.filter((id): id is string => typeof id === "string" && branch.logicNodes.has(id))
				: [...branch.logicNodes.keys()];
			const includeDescendants = Boolean(input?.shouldBuildDescendants || input?.shouldBuildEphemeralDescendants);
			const savedOnly = Boolean(input?.shouldBuildDescendants && !input?.shouldBuildEphemeralDescendants);
			const selected = new Set(seeds);
			const staleNodes: string[] = [];
			for (const queue = [...seeds]; queue.length; ) {
				const current = queue.shift() as string;
				const currentDataId = makeDataNodeId(current);
				for (const [id, candidate] of branch.logicNodes) {
					if (!candidate.inputs.some((entry) => entry === current || entry === currentDataId)) continue;
					const persisted = branch.dataNodes.get(makeDataNodeId(id))?.info.shouldPersist !== "DO_NOT_PERSIST";
					if (includeDescendants && (!savedOnly || persisted)) {
						if (!selected.has(id)) {
							selected.add(id);
							queue.push(id);
						}
					} else if (!selected.has(id) && !staleNodes.includes(id)) staleNodes.push(id);
				}
			}
			const buildRid = `ri.foundry.main.build.${crypto.randomUUID()}`;
			const started = Object.fromEntries([...selected].map((id) => [id, { type: "vector" as const, vector: { buildRid } }]));
			branch.nodeBuilds = { ...running, ...started };
			const memo = new Map<string, Promise<NodeEvaluation>>();
			const results = nodeResults.get(branch) ?? new Map();
			nodeResults.set(branch, results);
			const order = [...selected];
			const evaluated = await Promise.all(order.map((id) => evaluateNode(branch, id, memo)));
			order.forEach((id, index) => {
				const node = branch.logicNodes.get(id);
				const result = evaluated[index];
				results.set(id, result);
				if (node && result.table && (node.spec as { type?: string })?.type === "code" && branch.dataNodes.get(makeDataNodeId(id))?.info.shouldPersist !== "DO_NOT_PERSIST") persistNodeOutput(workbook, branch, node, result.table);
			});
			return json({ nodeBuilds: started, staleNodes });
		}
		if (route === "cancel-build" && method === "POST") {
			const input = await objectBody(ctx);
			const filter = Array.isArray(input?.nodeIdsFilter)
				? new Set(input.nodeIdsFilter.filter((id): id is string => typeof id === "string"))
				: Array.isArray(input?.logicNodeIds)
					? new Set(input.logicNodeIds.filter((id): id is string => typeof id === "string"))
					: undefined;
			const buildRids = Array.isArray(input?.buildRids)
				? new Set(input.buildRids.filter((id): id is string => typeof id === "string"))
				: undefined;
			const canceledNodeIds: string[] = [];
			for (const [id, entry] of Object.entries(running)) {
				if ((filter && !filter.has(id)) || (buildRids && !buildRids.has(entry?.vector?.buildRid))) continue;
				delete running[id];
				canceledNodeIds.push(id);
			}
			branch.nodeBuilds = running;
			return json({ nodeBuilds: running, canceledNodeIds });
		}
		if (!route && method === "DELETE") {
			workbook.branches.delete(branch.name);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && (route === "duplicate/imports" || route === "duplicate-no-import" || route === "duplicate")) {
			const input = await objectBody(ctx);
			const parentFolderRid = typeof input?.parentFolderRid === "string" && input.parentFolderRid ? input.parentFolderRid : workbook.parentFolderRid;
			const parent = byRid(parentFolderRid);
			if (!parent) return missing("WorkbookV2Service", "Folder");
			if (!["compass-folder", "compass-project"].includes(parent.type)) return invalid();
			const decision = await authorize(parent.rid, route === "duplicate/imports" ? undefined : WRITE);
			if (!decision.allowed) return deniedResponse(decision);
			const { targetProjectRid, rids } = importsForBranch(branch, parent.rid);
			if (route === "duplicate/imports" || route === "duplicate") {
				for (const rid of rids) {
					const access = await authorize(rid);
					if (!access.allowed) return deniedResponse(access);
				}
			}
			if (route === "duplicate/imports") return json({ rids });
			if (route === "duplicate" && targetProjectRid && rids.length) {
				const current = compassState.imports[targetProjectRid] ?? [];
				compassState.imports[targetProjectRid] = [...new Set([...current, ...rids])];
				await saveState();
			}
			const rid = `ri.vector.main.workbook.${crypto.randomUUID()}`;
			const name = typeof input?.name === "string" && input.name.trim() ? input.name.trim() : `${workbook.name} (Copy)`;
			const clonedBranch: Branch = {
				name: branch.name,
				protectionSettings: { isProtected: false },
				logicNodes: new Map([...branch.logicNodes].map(([id, node]) => [id, structuredClone(node)])),
				displayNodes: new Map([...branch.displayNodes].map(([id, display]) => [id, structuredClone(display)])),
				dataNodes: new Map(
					[...branch.dataNodes].map(([id, dataNode]) => {
						const copy = structuredClone(dataNode);
						copy.info.datasetRid = "";
						return [id, copy];
					}),
				),
				settings: structuredClone(branch.settings),
				colorGroups: structuredClone(branch.colorGroups ?? []),
				templateGroups: structuredClone(branch.templateGroups ?? {}),
			};
			const duplicated: Workbook = {
				rid,
				name,
				parentFolderRid: parent.rid,
				outputFolderRid: parent.rid,
				createdBy: me.id,
				shouldAutoLayout: workbook.shouldAutoLayout,
				useProjectScope: Boolean(targetProjectRid),
				branches: new Map([[branch.name, clonedBranch]]),
			};
			workbooks.set(rid, duplicated);
			await saveWorkbook(rid);
			const stamp = now();
			resources.push({
				rid,
				name,
				type: "vector-workbook",
				parent: parent.rid,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
			});
			scheduleFlush();
			return json({ workbookRid: rid, ...workbookDetail(duplicated) });
		}
		if (
			method === "POST" &&
			[
				"globalCode",
				"openLocation",
				"workbookInputs",
				"protectionSettings",
			].includes(route)
		) {
			const body = await objectBody(ctx);
			if (route === "protectionSettings") {
				if (typeof body?.isProtected !== "boolean") return invalid();
				branch.protectionSettings = { isProtected: body.isProtected };
			} else if (route === "openLocation") {
				branch.settings.openLocation = body?.openLocation ?? body;
			} else if (route === "globalCode") {
				if (typeof body?.language === "string") {
					const existing = (branch.settings.globalCodePerLanguage ?? {}) as Record<string, unknown>;
					branch.settings.globalCodePerLanguage = { ...existing, [body.language]: body.code ?? "" };
				}
				branch.settings.globalCode = body;
			} else if (route === "workbookInputs") {
				branch.settings.workbookInputs = body?.workbookInputs ?? body;
			}
			return new Response(null, { status: 204 });
		}
		if (route === "python3CodeMigration" && method === "POST") {
			const requestId = crypto.randomUUID();
			const python3Branch = `${branch.name}-python3-${requestId.slice(0, 8)}`;
			const copied = structuredClone(branch);
			copied.name = python3Branch;
			delete copied.nodeBuilds;
			const codes = [...copied.logicNodes.values()].flatMap((node) => {
				const spec = node.spec as { type?: string; code?: { code?: string; language?: string } };
				return spec?.type === "code" && spec.code &&
					(!spec.code.language || spec.code.language.toUpperCase().startsWith("PYTHON")) &&
					typeof spec.code.code === "string" ? [{ id: node.id, code: spec.code.code }] : [];
			});
			const globals = (copied.settings.globalCodePerLanguage ?? {}) as Record<string, unknown>;
			const globalCodes = Object.entries(globals).filter(([language, code]) => language.toUpperCase().startsWith("PYTHON") && typeof code === "string");
			const sources = [...codes.map((item) => item.code), ...globalCodes.map(([, code]) => code)];
			const script = "import json,sys\nfrom lib2to3.refactor import RefactoringTool,get_fixers_from_package\ntool=RefactoringTool(get_fixers_from_package('lib2to3.fixes'))\nprint(json.dumps([str(tool.refactor_string(code if code.endswith('\\n') else code+'\\n','workbook')) for code in json.load(sys.stdin)]))";
			const uvPython = "/usr/local/share/uv/python/cpython-3.12-linux-x86_64-gnu/bin/python3";
			const python = globalThis.process.env.FOSSANTIR_VECTOR_MIGRATION_PYTHON ?? Bun.which("python3.12") ?? (existsSync(uvPython) ? uvPython : "python3");
			const process = Bun.spawn([python, "-c", script], { stdin: new Blob([JSON.stringify(sources)]), stdout: "pipe", stderr: "pipe" });
			const [stdout, stderr, exit] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
			const result = exit === 0
				? { type: "success", success: { python3Branch }, requestId }
				: { type: "failure", failure: { errorMessage: stderr.trim() }, requestId };
			if (exit === 0) {
				const converted = JSON.parse(stdout) as string[];
				codes.forEach((item, index) => {
					const node = copied.logicNodes.get(item.id);
					if (node) {
						const spec = node.spec as { code: { code: string } };
						spec.code.code = converted[index];
					}
				});
				globalCodes.forEach(([language], index) => { globals[language] = converted[codes.length + index]; });
				workbook.branches.set(python3Branch, copied);
			}
			await kvSet("vector:python3-migrations", `${workbook.rid}:${branch.name}:${requestId}`, result);
			return json(result);
		}
		if (route === "pollPython3CodeMigration" && method === "POST") {
			const body = await objectBody(ctx);
			if (typeof body?.requestId !== "string") return invalid();
			const result = await kvGet("vector:python3-migrations", `${workbook.rid}:${branch.name}:${body.requestId}`);
			return result ? json(result) : missing("WorkbookBranchService", "Migration");
		}
		if (
			method === "POST" &&
			[
				"logicNodes-batchGet",
				"displayNodes-batchGet",
				"dataNodes-batchGet",
			].includes(route)
		) {
			const body = await ctx.body();
			const key = route.split("-")[0];
			const values =
				key === "logicNodes"
					? [...branch.logicNodes.values()]
					: key === "displayNodes"
						? [...branch.displayNodes.values()]
						: [...branch.dataNodes.values()];
			const selected = Array.isArray(body?.nodeIds)
				? values.filter((node) => body.nodeIds.includes(node.id))
				: values;
			if (key === "displayNodes") return json({ displayNodes: (selected as DisplayNode[]).map(displayNodeView) });
			const nodes = key === "logicNodes"
				? (selected as Node[]).map(logicNodeView)
				: (selected as DataNode[]).map((node) => dataNodeView(branch, node));
			return json({ nodes, [key]: nodes });
		}
		const createNode = (request: {
			spec: unknown;
			inputs: unknown[];
			outputAlias?: string;
			displayOptions?: unknown;
		}) => {
			const id = crypto.randomUUID();
			const node: Node = {
				id,
				spec: request.spec,
				inputs: request.inputs,
				outputAlias: request.outputAlias,
			};
			branch.logicNodes.set(id, node);
			branch.displayNodes.set(id, { id, options: request.displayOptions ?? {} });
			const dataNode = placeholderDataNode(node);
			branch.dataNodes.set(dataNode.id, dataNode);
			return node;
		};
		const createNodes = (requests: Parameters<typeof createNode>[0][]) => {
			const nodes = requests.map(createNode);
			resolveAliases(branch, nodes);
			return nodes.map((node) => nodeViews(branch, node));
		};
		const validNode = (request: unknown): request is {
			spec: unknown;
			inputs: unknown[];
			outputAlias?: string;
			displayOptions?: unknown;
		} =>
			typeof request === "object" &&
			request !== null &&
			"spec" in request &&
			Array.isArray((request as { inputs?: unknown }).inputs);
		const removeNode = (id: string) => {
			branch.logicNodes.delete(id);
			branch.displayNodes.delete(id);
			branch.dataNodes.delete(makeDataNodeId(id));
			sessionPreviews.get(branch)?.delete(makeDataNodeId(id));
			if (branch.nodeBuilds) delete branch.nodeBuilds[id];
		};
		const updateNode = (node: Node, request: { spec: unknown; inputs: unknown[]; outputAlias?: string }) => {
			Object.assign(node, {
				spec: request.spec,
				inputs: request.inputs,
				outputAlias: request.outputAlias ?? node.outputAlias,
			});
			const dataNode = branch.dataNodes.get(makeDataNodeId(node.id));
			if (dataNode) {
				dataNode.alias = node.outputAlias;
				sessionPreviews.get(branch)?.delete(dataNode.id);
			}
		};
		const groupMatch = route.match(/^templateGroup(?:\/([^/]+)(\/delete)?)?$/);
		if (groupMatch && (method === "POST" || method === "PUT")) {
			const body = await objectBody(ctx);
			if (!body) return invalid();
			const groups = branch.templateGroups ?? {};
			const id = groupMatch[1] ? decodeURIComponent(groupMatch[1]) : crypto.randomUUID();
			const previous = Object.hasOwn(groups, id) ? groups[id] : undefined;
			if (groupMatch[1] && !previous) return missing("TemplateGroupService", "TemplateGroup");
			if (groupMatch[2] && previous) {
				if (method !== "POST" || !Array.isArray(body.deletedNodes) || !body.deletedNodes.every((id: unknown) => typeof id === "string")) return invalid();
				const owned = new Set(Object.values(previous.childNodes).map((child) => child.logicNode));
				if (body.deletedNodes.some((id: string) => !owned.has(id))) return invalid();
				for (const nodeId of body.deletedNodes) removeNode(nodeId);
				delete groups[id];
				branch.templateGroups = groups;
				return new Response(null, { status: 204 });
			}
			if ((previous && method !== "PUT") || (!previous && method !== "POST")) return undefined;
			if (!previous && (typeof body.templateRid !== "string" || !Number.isInteger(body.templateVersion))) return invalid();
			const nodes = previous ? body.nodes ?? {} : body;
			const added = nodes.addedNodes ?? {};
			const updated = nodes.updatedNodes ?? {};
			const anchors = nodes.anchorNodes ?? [];
			const deleted = nodes.deletedNodes ?? [];
			const orphaned = nodes.orphanedNodes ?? [];
			const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
			if (!record(nodes) || !record(added) || !record(updated) || !Object.values(added).every(validNode) || !Array.isArray(anchors) || !anchors.every(validNode) || !Array.isArray(deleted) || !Array.isArray(orphaned) || ![...deleted, ...orphaned].every((id) => typeof id === "string")) return invalid();
			if (!Object.values(updated).every((request) => validNode(request) && "logicNodeId" in request && typeof request.logicNodeId === "string" && branch.logicNodes.has(request.logicNodeId))) return invalid();
			const owned = new Set(Object.values(previous?.childNodes ?? {}).map((child) => child.logicNode));
			if ([...deleted, ...orphaned].some((nodeId) => !owned.has(nodeId))) return invalid();
			const group: TemplateGroup = { ...previous, id, childNodes: Object.assign(Object.create(null), previous?.childNodes) };
			for (const field of ["templateRid", "templateVersion", "displayName", "paramMap", "workbookParamMap"]) {
				if (Object.hasOwn(body, field)) group[field] = body[field];
			}
			for (const [key, child] of Object.entries(group.childNodes)) {
				if (deleted.includes(child.logicNode) || orphaned.includes(child.logicNode)) delete group.childNodes[key];
			}
			for (const nodeId of deleted) removeNode(nodeId);
			const addedKeys = Object.keys(added);
			const addedNodes = createNodes([...Object.values(added).filter(validNode), ...anchors]);
			addedKeys.forEach((key, index) => {
				group.childNodes[key] = { logicNode: addedNodes[index].logicNode.id };
			});
			const updatedNodes = Object.entries(updated).flatMap(([key, request]) => {
				const patch = request as { spec: unknown; inputs: unknown[]; logicNodeId: string };
				const node = branch.logicNodes.get(patch.logicNodeId);
				if (!node) return [];
				updateNode(node, patch);
				if (!orphaned.includes(node.id)) group.childNodes[key] = { logicNode: node.id };
				return [nodeViews(branch, node)];
			});
			groups[id] = group;
			branch.templateGroups = groups;
			return json({ templateGroup: group, addedNodes, updatedNodes });
		}
		if (route === "logicNodes" && method === "POST") {
			const body = await ctx.body();
			if (!validNode(body)) return invalid();
			return json(createNodes([body])[0]);
		}
		if (route === "logicNodes-batchCreate" && method === "POST") {
			const body = await ctx.body();
			const requests: unknown[] = Array.isArray(body?.requests) ? body.requests : [];
			if (!Array.isArray(body?.requests) || !requests.every(validNode)) return invalid();
			return json({ responses: createNodes(requests) });
		}
		if (route === "logicNodes-batchDelete" && method === "POST") {
			const body = await ctx.body();
			if (!Array.isArray(body?.nodeIds)) return invalid();
			for (const id of body.nodeIds) if (typeof id === "string") removeNode(id);
			return new Response(null, { status: 204 });
		}
		if (route === "logicNodes-batchUpdate" && method === "POST") {
			const body = await ctx.body();
			const requests = body?.requests;
			if (typeof requests !== "object" || requests === null || Array.isArray(requests))
				return invalid();
			const entries = Object.entries(requests as Record<string, unknown>);
			if (!entries.every(([, request]) => validNode(request))) return invalid();
			const nodes: Record<string, ReturnType<typeof logicNodeView>> = {};
			for (const [id, request] of entries) {
				const node = branch.logicNodes.get(id);
				if (!node || !validNode(request)) continue;
				updateNode(node, request);
				nodes[id] = logicNodeView(node);
			}
			return json({ logicNodes: nodes });
		}
		const displayMatch = route.match(/^displayNodes\/([^/]+)\/(displayOptions|percents|show-descriptions)$/);
		if (displayMatch && (method === "PUT" || method === "POST")) {
			const display = branch.displayNodes.get(displayMatch[1]);
			if (!display) return missing("DisplayNodeService", "DisplayNode");
			const body = await ctx.body();
			if (displayMatch[2] === "show-descriptions") {
				const showDescription = isObject(body) ? body.showDescription : body;
				if (typeof showDescription !== "boolean") return invalid();
				display.showDescription = showDescription;
				return json(displayNodeView(display));
			}
			if (!isObject(body)) return invalid();
			if (displayMatch[2] === "percents") {
				const { logicNodePercent, dataNodePercent } = body;
				const percent = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 100;
				if (!percent(logicNodePercent) || !percent(dataNodePercent)) return invalid();
				display.percents = { logicNodePercent, dataNodePercent };
				return json(displayNodeView(display));
			}
			display.options = displayOptionsAfter(display.options, body);
			return json(displayNodeView(display));
		}
		if (route === "displayNodes-batchUpdateDisplayOptions" && method === "POST") {
			const body = await ctx.body();
			const requests = body?.requests;
			if (typeof requests !== "object" || requests === null || Array.isArray(requests))
				return invalid();
			for (const [id, request] of Object.entries(requests as Record<string, unknown>)) {
				const display = branch.displayNodes.get(id);
				if (display && isObject(request)) display.options = displayOptionsAfter(display.options, request);
			}
			return new Response(null, { status: 204 });
		}
		if (route === "environment" && method === "GET") return json(await branchEnvironment(branch));
		if (route === "resolvedEnvironment" && method === "GET")
			return json({ resolvedCondaEnvironment: await resolvedEnvironment(branch) });
		if (route === "artifactsBackingRepoStatuses" && method === "GET") {
			const overrideRid = ctx.url.searchParams.get("overrideProfileRid");
			const override = overrideRid ? (await profilesForWorkbook(workbook)).find((profile) => profile.rid === overrideRid) : undefined;
			if (overrideRid && !override) return missing("ProfileService", "Profile");
			const environment = await branchEnvironment(branch, override) as { artifactsSource?: { artifacts?: { backingRepositoryRids?: string[] } } };
			const rids = environment?.artifactsSource?.artifacts?.backingRepositoryRids ?? [];
			const rows = await pg`select rid from artifacts_repositories where rid = any(${rids})`;
			return json({ statuses: Object.fromEntries(rids.map((rid) => [rid, rows.some((row) => row.rid === rid) ? "AVAILABLE" : "MISSING"])) });
		}
		if (route === "logicNodes-jobSpecUpdateStatus" && method === "POST") {
			const body = await objectBody(ctx);
			const selected = Array.isArray(body?.nodeIdsFilter) ? body.nodeIdsFilter : [...branch.logicNodes.keys()];
			return json({ status: Object.fromEntries(selected.filter((id): id is string => typeof id === "string" && branch.logicNodes.has(id)).map((id) => [id, { type: "succeeded", succeeded: {} }])) });
		}
		if (
			method === "POST" &&
			[
				"sparkProfile",
				"profile",
				"vectorEnvironment",
				"environment",
				"toggleCondaDocker",
				"enableOptionalPersistence",
			].includes(route)
		) {
			const request = await ctx.body();
			if (request === null || request === undefined) return invalid();
			if (route === "profile") {
				if (typeof request.profileRid !== "string") return invalid();
				if (!(await profilesForWorkbook(workbook)).some((profile) => profile.rid === request.profileRid)) return missing("ProfileService", "Profile");
				if (JSON.stringify(branch.settings.profile) !== JSON.stringify(request)) delete branch.settings.activeSessionRid;
				delete branch.settings.vectorEnvironment;
				delete branch.settings.environment;
			}
			if (route === "environment") delete branch.settings.vectorEnvironment;
			if (["profile", "vectorEnvironment", "environment"].includes(route)) delete branch.settings.pinnedEnvironment;
			branch.settings[route] = request;
			return new Response(null, { status: 204 });
		}
		if (
			method === "POST" &&
			["resetSparkProfile", "resetEnvironment", "pinResolvedEnvironment"].includes(route)
		) {
			if (route === "pinResolvedEnvironment") {
				branch.settings.pinnedEnvironment = await resolvedEnvironment(branch);
				return json({ resolvedCondaEnvironment: branch.settings.pinnedEnvironment });
			}
			if (route === "resetSparkProfile") delete branch.settings.sparkProfile;
			else {
				delete branch.settings.vectorEnvironment;
				delete branch.settings.environment;
				if (branch.settings.profile) delete branch.settings.activeSessionRid;
				delete branch.settings.profile;
				delete branch.settings.pinnedEnvironment;
			}
			return new Response(null, { status: 204 });
		}
		const dataNodeMatch = route.match(
			/^dataNodes\/([^/]+)\/(shouldSever|shouldPreview|shouldRowCount|shouldCache|shouldPersist)$/,
		);
		if (dataNodeMatch && method === "POST") {
			const dataNode = branch.dataNodes.get(dataNodeMatch[1]);
			if (!dataNode) return missing("DataNodeService", "DataNode");
			const raw = await ctx.body();
			const key = dataNodeMatch[2];
			const body = typeof raw === "boolean" ? { [key]: raw } : raw;
			if (key === "shouldPersist") {
				if (typeof body?.shouldPersist !== "string") return invalid();
				dataNode.info.shouldPersist = body.shouldPersist;
				return new Response(null, { status: 204 });
			}
			if (typeof body?.[key] !== "boolean") return invalid();
			dataNode.info[key] = body[key] as boolean;
			if (key === "shouldCache" && !dataNode.info.shouldCache) sessionPreviews.get(branch)?.delete(dataNode.id);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && route === "dataNodes-batchSetShouldPersist") {
			const body = await objectBody(ctx);
			if (!body || !Array.isArray(body.nodeIds)) return invalid();
			const shouldPersist =
				typeof body.shouldPersist === "string"
					? body.shouldPersist
					: defaultShouldPersist;
			for (const nodeId of body.nodeIds) {
				if (typeof nodeId !== "string") continue;
				const dataNode = branch.dataNodes.get(nodeId);
				if (dataNode) dataNode.info.shouldPersist = shouldPersist;
			}
			return new Response(null, { status: 204 });
		}
		const buildOutput = async (node: Node, includePreview: boolean) => {
			const spec = node.spec as { type?: string; manualEntryDataset?: { columnNames?: unknown; data?: unknown; schema?: unknown }; importedDataset?: { datasetRid?: string } } | null;
			const manual = spec?.type === "manualEntryDataset" ? spec.manualEntryDataset : undefined;
			const datasetRid = spec?.type === "importedDataset" ? spec.importedDataset?.datasetRid : undefined;
			let preview: unknown = { type: "unknown", unknown: {} };
			let outputDataType = "NONE";
			if (manual && Array.isArray(manual.columnNames) && Array.isArray(manual.data)) {
				const id = makeDataNodeId(node.id);
				const cache = sessionPreviews.get(branch) ?? new Map<string, ManualPreview>();
				const cached = cache.get(id);
				if (cached) preview = cached;
				else {
					const header = manual.columnNames.map(String);
					const rows = manual.data.filter(Array.isArray);
					const table: ManualPreview = { type: "table", table: {
						header,
						rows: rows.slice(0, 1000).map((row) => header.map((_, index) => row[index] == null ? "" : String(row[index]))),
						rowCount: rows.length,
						foundryFields: Array.isArray(manual.schema) ? manual.schema : [],
					} };
					preview = table;
					if (branch.dataNodes.get(id)?.info.shouldCache) {
						if (cache.size >= 32) {
							const oldest = cache.keys().next().value;
							if (oldest !== undefined) cache.delete(oldest);
						}
						cache.set(id, table);
						sessionPreviews.set(branch, cache);
					}
				}
				outputDataType = "PANDAS_DATAFRAME";
			} else if (datasetRid && byRid(datasetRid)?.type === "dataset") {
				if (!(await authorize(datasetRid)).allowed) return { type: "redacted", redacted: {} };
				outputDataType = "PANDAS_DATAFRAME";
				if (includePreview) {
					try {
						const data = await previewRows(datasetRid, 1000);
						preview = { type: "table", table: { header: data.columns, rows: data.rows, rowCount: await rowCountOf(datasetRid), foundryFields: [] } };
					} catch (error) {
						preview = { type: "failed", failed: { error: error instanceof Error ? error.message : String(error) } };
					}
				}
			}
			const computed = nodeResults.get(branch)?.get(node.id);
			if (computed && spec?.type === "code") {
				outputDataType = "PANDAS_DATAFRAME";
				if (computed.error) preview = { type: "failed", failed: { error: computed.error } };
				else if (computed.table && includePreview)
					preview = { type: "table", table: { header: computed.table.columns, rows: computed.table.rows.slice(0, 1000).map((row) => row.map((value) => value == null ? "" : String(value))), rowCount: computed.table.rows.length, foundryFields: [] } };
			}
			return { type: "unredacted", unredacted: {
				isRedacted: false,
				buildBranch: branch.name,
				logicNodeOutput: { streams: { stderr: computed?.stderr ?? "", stdout: computed?.stdout ?? "" } },
				dataNodeOutput: { preview },
				outputDataType,
			} };
		};
		if (route === "logicNodes/buildOutputs-batchGet" && method === "POST") {
			const input = await objectBody(ctx);
			if (!input || !Array.isArray(input.logicNodeIds)) return invalid();
			const entries = await Promise.all(input.logicNodeIds.map(async (id) => {
				if (typeof id !== "string") return [];
				const node = branch.logicNodes.get(id);
				return node ? [[id, await buildOutput(node, input.includeFoundryPreviews === true)]] : [];
			}));
			return json({ responses: Object.fromEntries(entries.flat()) });
		}
		const nodeMatch = route.match(
			/^logicNodes\/([^/]+)(?:\/(getCode|buildOutputs))?$/,
		);
		if (!nodeMatch) return undefined;
		const node = branch.logicNodes.get(nodeMatch[1]);
		if (!node) return missing("LogicNodeService", "LogicNode");
		if (!nodeMatch[2] && method === "DELETE") {
			removeNode(node.id);
			return new Response(null, { status: 204 });
		}
		if (!nodeMatch[2] && method === "PUT") {
			const body = await ctx.body();
			if (!validNode(body)) return invalid();
			updateNode(node, body);
			return json({ logicNode: logicNodeView(node) });
		}
		if (nodeMatch[2] === "buildOutputs" && method === "GET") return json(await buildOutput(node, ctx.url.searchParams.get("includeFoundryPreview") === "true"));
		if (nodeMatch[2] === "getCode" && method === "GET") {
			const spec = node.spec as { code?: { code?: string } } | undefined;
			return json({ code: spec?.code?.code ?? "" });
		}
		return undefined;
}
