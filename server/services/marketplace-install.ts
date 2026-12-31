import { defaultProjectRid } from "../lib/demo-data";
import exampleGraph from "../data/example-graph.json";
import { claim, requireWrite, visibilityFor } from "../lib/access";
import exampleMap from "../data/example-map.json";
import { kvGet, kvSet } from "../db";
import { resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { sha256 } from "../lib/marketplace-package";
import { modifyOntology } from "../lib/ontology-changes";
import {
	branches,
	byRid,
	childrenOf,
	datasetSources,
	type Field,
	fileLocation,
	files,
	linkTypeDefs,
	objectTypeDefs,
	me,
	notifyTransactionCommit,
	now,
	type Resource,
	resources,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import {
	allMarketplaceProducts,
	type InstallPackage,
} from "./marketplace-data";
import { isTrashed } from "./compass";
import { createNotepad } from "./notepad";
import opusServer from "./opus-server";
import vertex from "./vertex";

export type BlockStatus =
	| "pending"
	| "installed"
	| "updated"
	| "failed"
	| "rolledBack"
	| "skipped";

export type BlockSpec =
	| { kind: "dataset"; name: string; schema: Field[]; parent?: string }
	| { kind: "folder"; name: string; parent?: string }
	| {
			kind: "objectType";
			apiName: string;
			dataset: string;
			primaryKey: string;
			titleProperty?: string;
			displayName?: string;
	  }
	| {
			kind: "action";
			apiName: string;
			displayName?: string;
			objectType?: string;
	  }
	| {
			kind: "map";
			name: string;
			definition: Record<string, unknown>;
			parent?: string;
	  }
	| {
			kind: "graph";
			name: string;
			subGraphs: Record<string, unknown>;
			graphState: Record<string, unknown>;
			parent?: string;
	  };

export type Block = {
	id: string;
	sourceRid?: string;
	dependsOn?: string[];
	spec: BlockSpec;
};

export type BlockSetInput = { kind: "dataset" | "folder"; sourceRid: string };

export type BlockSetVersion = {
	versionId: string;
	inputs: Record<string, BlockSetInput>;
	blocks: Block[];
};

export type BlockRecord = {
	status: BlockStatus;
	kind: BlockSpec["kind"];
	hash: string;
	rid?: string;
	spec?: BlockSpec;
};

export type EngineState = {
	versionId: string;
	inputs: Record<string, string>;
	remaps: Record<string, string>;
	order: string[];
	blocks: Record<string, BlockRecord>;
	detached: string[];
};

export type EngineResult = {
	ok: boolean;
	installationRid?: string;
	jobRid?: string;
	blocks: Record<string, BlockStatus>;
	created: { blockId: string; kind: BlockSpec["kind"]; rid: string }[];
	remaps: Record<string, string>;
	removed: string[];
	detached: string[];
	error?: { name: string; message: string; blockId?: string };
};

export type EngineOptions = {
	inject?: (block: Block) => void;
	storeRid?: string;
	installSuffix?: string | null;
};

export type Installation = {
	rid: string;
	productId: string;
	storeRid: string;
	projectRid: string;
	versionId: string;
	jobRid: string;
	createdAt: string;
	createdBy: string;
	installSuffix?: string | null;
	ontologyRid?: string | null;
	isDraftOnly?: boolean;
	engine?: EngineState;
	jobStatus?: "running" | "success" | "canceled" | "failed";
};

export type JobDraftInstallationEntry = {
	installationRid: string;
	targetVersion?: {
		marketplaceRid: string;
		blockSetVersionId: string;
	};
	targetInputShapes?: Record<string, unknown>;
	targetOutputShapesToAttach?: Record<string, unknown>;
	resolvedOutputShapesToAttach?: Record<string, unknown>;
	targetInputGroups?: Record<string, unknown>;
	overrides?: Record<string, unknown>;
};

export type JobDraft = {
	rid: string;
	name: string;
	createdAt: string;
	lastModified: string;
	createdBy: string;
	installations: JobDraftInstallationEntry[];
	jobSettings?: Record<string, unknown>;
};

const claimInstallation = (projectRid: string) => {
	const rid = `ri.marketplace.main.installation.${crypto.randomUUID()}`;
	claim(rid, "installation", me, projectRid);
	return rid;
};

export const installations: Installation[] =
	(await kvGet<Installation[]>("fossantir", "marketplace-installs")) ?? [];

const jobDrafts: JobDraft[] =
	(await kvGet<JobDraft[]>("fossantir", "marketplace-job-drafts")) ?? [];
const projectImmutability =
	(await kvGet<Record<string, Record<string, unknown>>>("fossantir", "marketplace-project-immutability")) ?? {};
const installationImmutability =
	(await kvGet<Record<string, Record<string, unknown>>>("fossantir", "marketplace-installation-immutability")) ?? {};

export const installationsOf = (productId: string) =>
	installations.filter(
		(item) => item.productId === productId && byRid(item.projectRid),
	);

export const allInstallations = () =>
	installations.filter((item) => byRid(item.projectRid));

export const installationByRid = (rid: string) =>
	installations.find((item) => item.rid === rid);

export const clearPreallocatedOntologyDescriptors = async (ontologyRid: string, installationRid: string) => {
	const stored = await kvGet<Installation[]>("fossantir", "marketplace-installs");
	const installation = stored?.find((item) => item.rid === installationRid);
	if (!installation || !mayUse(installation) || (installation.ontologyRid ?? "ri.ontology.main.ontology.fossantir") !== ontologyRid) return false;
	const engine = installation.engine;
	if (!engine) return true;
	const removed = new Set(Object.entries(engine.blocks).filter(([, record]) => record.status === "pending" && (record.kind === "objectType" || record.kind === "action")).map(([id]) => id));
	if (!removed.size) return true;
	for (const id of removed) delete engine.blocks[id];
	engine.order = engine.order.filter((id) => !removed.has(id));
	const live = installationByRid(installationRid);
	if (live) live.engine = installation.engine;
	await kvSet("fossantir", "marketplace-installs", stored);
	return true;
};

export const allJobDrafts = () =>
	jobDrafts.filter((draft) =>
		draft.installations.every((entry) => installationByRid(entry.installationRid)),
	);

export const jobDraftByRid = (rid: string) =>
	jobDrafts.find((draft) => draft.rid === rid);

export const installationResource = (rid: string): Resource | undefined => {
	const item = installationByRid(rid);
	if (!item || !byRid(item.projectRid)) return undefined;
	const product = allMarketplaceProducts.find(
		(entry) => entry.id === item.productId,
	);
	const title = product?.latestVersion.about.fallbackTitle ?? item.productId;
	return {
		rid: item.rid,
		name: item.installSuffix ? `${title} (${item.installSuffix})` : title,
		type: "compass-folder",
		parent: item.projectRid,
		createdBy: item.createdBy,
		createdAt: item.createdAt,
		updatedAt: item.createdAt,
	};
};

export const removeInstallation = async (rid: string) => {
	const index = installations.findIndex((item) => item.rid === rid);
	if (index === -1) return false;
	installations.splice(index, 1);
	await kvSet("fossantir", "marketplace-installs", installations);
	return true;
};

export const removeJobDraft = async (rid: string) => {
	const index = jobDrafts.findIndex((draft) => draft.rid === rid);
	if (index === -1) return false;
	jobDrafts.splice(index, 1);
	await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
	return true;
};

const slug = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

const uniqueName = (parent: string, wanted: string) => {
	const taken = new Set(
		resources.filter((item) => item.parent === parent).map((item) => item.name),
	);
	if (!taken.has(wanted)) return wanted;
	let index = 2;
	while (taken.has(`${wanted} (${index})`)) index += 1;
	return `${wanted} (${index})`;
};

const objectRecord = (value: unknown) =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;

const prefixFromResolvedShape = (value: unknown): string | undefined => {
	const shape = objectRecord(value);
	if (!shape) return undefined;
	if (shape.type === "installPrefix") {
		const installPrefix = objectRecord(shape.installPrefix);
		return typeof installPrefix?.prefix === "string" && installPrefix.prefix.trim()
			? installPrefix.prefix.trim()
			: undefined;
	}
	const wrapped = objectRecord(shape.value);
	const manual = objectRecord(wrapped?.manuallyProvided);
	const manualPrefix = prefixFromResolvedShape(manual?.resolvedShape);
	if (manualPrefix) return manualPrefix;
	const fromDefault = objectRecord(wrapped?.fromDefault);
	const defaultPrefix = prefixFromResolvedShape(fromDefault?.expectedResolvedShape);
	if (defaultPrefix) return defaultPrefix;
	const input = objectRecord(shape.input);
	const resolvedOrRef = objectRecord(input?.resolvedOrRef);
	if (
		resolvedOrRef?.type === "resolvedInputShape" ||
		resolvedOrRef?.type === "default"
	)
		return prefixFromResolvedShape(resolvedOrRef.resolvedInputShape);
	return undefined;
};

const installPrefixOf = (targetState: unknown) => {
	const state = objectRecord(targetState);
	if (!state) return undefined;
	for (const key of ["resolvedInputShapesV2", "resolvedInputShapes"]) {
		const shapes = objectRecord(state[key]);
		if (!shapes) continue;
		for (const shape of Object.values(shapes)) {
			const prefix = prefixFromResolvedShape(shape);
			if (prefix) return prefix;
		}
	}
	return undefined;
};

const cloneDataset = (sourceName: string, parent: string, name: string) => {
	const source = resources.find(
		(item) => item.type === "dataset" && item.name === sourceName,
	);
	if (!source) return undefined;
	const id = crypto.randomUUID();
	const rid = `ri.foundry.main.dataset.${id}`;
	const stamp = now();
	resources.push({
		...source,
		rid,
		name,
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	const transactionRids = new Map<string, string>();
	for (const transaction of transactions.filter(
		(item) => item.datasetRid === source.rid,
	)) {
		const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
		transactionRids.set(transaction.rid, transactionRid);
		transactions.push({
			...transaction,
			rid: transactionRid,
			datasetRid: rid,
			startedAt: stamp,
			closedAt: transaction.closedAt ? stamp : null,
		});
	}
	for (const branch of branches.filter(
		(item) => item.datasetRid === source.rid,
	))
		branches.push({
			...branch,
			rid: `ri.foundry-catalog.main.branch.${id}-${branch.id}`,
			datasetRid: rid,
			transactionRid:
				(branch.transactionRid && transactionRids.get(branch.transactionRid)) ??
				branch.transactionRid,
			createdAt: stamp,
		});
	for (const file of files.filter((item) => item.datasetRid === source.rid)) {
		const transactionRid = transactionRids.get(file.transactionRid);
		if (!transactionRid) continue;
		const cloned = {
			...file,
			datasetRid: rid,
			transactionRid,
			location: undefined as string | undefined,
		};
		cloned.location = fileLocation(cloned);
		files.push(cloned);
	}
	for (const schema of schemas.filter((item) => item.datasetRid === source.rid))
		schemas.push({ ...schema, datasetRid: rid, fields: [...schema.fields] });
	notifyTransactionCommit(rid);
	return rid;
};

const callService = async (
	service: Service,
	path: string,
	payload: unknown,
	method = "POST",
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} satisfies Ctx);
	return (await response?.json().catch(() => undefined)) as
		| Record<string, string>
		| undefined;
};

const install = async (
	pack: InstallPackage,
	projectName: string,
	namespaceRid: string,
	installPrefix?: string,
	existingFolder?: Resource,
) => {
	const stamp = now();
	const project = existingFolder ?? {
		rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
		name: uniqueName(namespaceRid, projectName),
		description: pack.description,
		type: "compass-project" as const,
		parent: namespaceRid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	};
	if (!existingFolder) resources.push(project);
	const prefix = slug(installPrefix || project.name) || slug(project.name);
	for (const dataset of pack.datasets)
		cloneDataset(dataset, project.rid, uniqueName(project.rid, `${prefix}-${dataset}`));
	for (const notepad of pack.notepads ?? [])
		createNotepad(
			uniqueName(project.rid, notepad.name),
			project.rid,
			JSON.stringify(notepad.contents),
		);
	await callService(vertex, "/opus-server/api/graph/v2/graph", {
		parentFolderRid: project.rid,
		name: uniqueName(project.rid, `${project.name} graph`),
		...structuredClone(exampleGraph),
	});
	await callService(opusServer, "/opus-server/api/map-v2", {
		parentFolderRid: project.rid,
		name: uniqueName(project.rid, `${project.name} map`),
		map: structuredClone(exampleMap),
	});
	return project;
};

const blockSetVersions = new Map<string, Map<string, BlockSetVersion>>();

let loadBlockSetVersions: (() => Promise<void>) | undefined;

export const setBlockSetVersionLoader = (loader: () => Promise<void>) => {
	loadBlockSetVersions = loader;
};

export const registerBlockSetVersion = (
	productId: string,
	version: BlockSetVersion,
) => {
	const versions = blockSetVersions.get(productId) ?? new Map();
	versions.set(version.versionId, version);
	blockSetVersions.set(productId, versions);
};

export const blockSetVersionOf = (productId: string, versionId: string) =>
	blockSetVersions.get(productId)?.get(versionId);

class EngineError extends Error {
	constructor(
		readonly errorName: string,
		message: string,
		readonly blockId?: string,
	) {
		super(message);
	}
}

type Undo = (() => Promise<void> | void)[];

const referencesOf = (spec: BlockSpec) =>
	[
		"parent" in spec ? spec.parent : undefined,
		"dataset" in spec ? spec.dataset : undefined,
		"objectType" in spec ? spec.objectType : undefined,
	].filter((item): item is string => typeof item === "string");

const resolveSpec = (spec: BlockSpec, remaps: Record<string, string>) => {
	const resolved = structuredClone(spec) as Record<string, unknown>;
	for (const key of ["parent", "dataset", "objectType"])
		if (typeof resolved[key] === "string")
			resolved[key] = remaps[resolved[key] as string] ?? resolved[key];
	return resolved as BlockSpec;
};

const orderBlocks = (version: BlockSetVersion) => {
	const byId = new Map(version.blocks.map((block) => [block.id, block]));
	if (byId.size !== version.blocks.length)
		throw new EngineError("DuplicateBlockId", "block ids must be unique");
	const owner = new Map<string, string>();
	for (const block of version.blocks)
		if (block.sourceRid) owner.set(block.sourceRid, block.id);
	const inputRids = new Set(
		Object.values(version.inputs).map((input) => input.sourceRid),
	);
	const dependencies = new Map<string, string[]>();
	for (const block of version.blocks) {
		const deps = new Set<string>();
		for (const dep of block.dependsOn ?? []) {
			if (!byId.has(dep))
				throw new EngineError(
					"UnknownDependency",
					`${block.id} depends on unknown block ${dep}`,
					block.id,
				);
			deps.add(dep);
		}
		for (const ref of referencesOf(block.spec)) {
			if (inputRids.has(ref)) continue;
			const dep = owner.get(ref);
			if (!dep)
				throw new EngineError(
					"UnresolvedReference",
					`${block.id} references ${ref} which is neither an input nor a block`,
					block.id,
				);
			deps.add(dep);
		}
		dependencies.set(block.id, [...deps]);
	}
	const order: string[] = [];
	const marks = new Map<string, "visiting" | "done">();
	const visit = (id: string) => {
		if (marks.get(id) === "done") return;
		if (marks.get(id) === "visiting")
			throw new EngineError("DependencyCycle", `dependency cycle at ${id}`, id);
		marks.set(id, "visiting");
		for (const dep of dependencies.get(id) ?? []) visit(dep);
		marks.set(id, "done");
		order.push(id);
	};
	for (const block of version.blocks) visit(block.id);
	return order;
};

const resolveInputs = (
	version: BlockSetVersion,
	provided: Record<string, string>,
) => {
	const remaps: Record<string, string> = {};
	for (const [name, input] of Object.entries(version.inputs)) {
		const rid = provided[name];
		if (!rid)
			throw new EngineError("InputNotProvided", `input ${name} was not mapped`);
		const target = byRid(rid);
		const valid =
			input.kind === "dataset"
				? target?.type === "dataset"
				: target?.type === "compass-folder" ||
					target?.type === "compass-project";
		if (!target || !valid)
			throw new EngineError(
				"InputInvalid",
				`input ${name} must map to an existing ${input.kind}`,
			);
		remaps[input.sourceRid] = target.rid;
	}
	return remaps;
};

const mergeFields = (existing: Field[], wanted: Field[]) => {
	const merged = existing.map(
		(field) => wanted.find((item) => item.name === field.name) ?? field,
	);
	for (const field of wanted)
		if (!existing.some((item) => item.name === field.name))
			merged.push({ ...field });
	return merged;
};

const dropWhere = <T,>(list: T[], match: (item: T) => boolean) => {
	for (let index = list.length - 1; index >= 0; index -= 1)
		if (match(list[index])) list.splice(index, 1);
};

const dropDataset = (rid: string) => {
	dropWhere(resources, (item) => item.rid === rid);
	dropWhere(branches, (item) => item.datasetRid === rid);
	dropWhere(transactions, (item) => item.datasetRid === rid);
	dropWhere(files, (item) => item.datasetRid === rid);
	dropWhere(schemas, (item) => item.datasetRid === rid);
	dropWhere(datasetSources, (item) => item.datasetRid === rid);
};

const actionRequest = (spec: Extract<BlockSpec, { kind: "action" }>) => ({
	apiName: spec.apiName,
	displayMetadata: {
		displayName: spec.displayName ?? spec.apiName,
		description: spec.objectType ? `applies to ${spec.objectType}` : "",
		typeClasses: [],
		icon: null,
	},
	parameters: {},
	logic: { rules: [] },
});

const masterSchema = (datasetRid: string) =>
	schemas.find(
		(item) => item.datasetRid === datasetRid && item.branchId === "master",
	);

const createBlock = async (
	spec: BlockSpec,
	projectRid: string,
	undo: Undo,
) => {
	const stamp = now();
	if (spec.kind === "dataset" || spec.kind === "folder") {
		const parent = ("parent" in spec ? spec.parent : undefined) ?? projectRid;
		if (spec.kind === "dataset" && !spec.schema?.length)
			throw new EngineError("SchemaInvalid", `${spec.name} has no schema`);
		const rid =
			spec.kind === "dataset"
				? `ri.foundry.main.dataset.${crypto.randomUUID()}`
				: `ri.compass.main.folder.${crypto.randomUUID()}`;
		resources.push({
			rid,
			name: uniqueName(parent, spec.name),
			type: spec.kind === "dataset" ? "dataset" : "compass-folder",
			parent,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
		});
		undo.push(() => dropDataset(rid));
		if (spec.kind === "dataset") {
			branches.push({
				id: "master",
				rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
				datasetRid: rid,
				parentBranchId: null,
				createdAt: stamp,
			});
			schemas.push({
				datasetRid: rid,
				branchId: "master",
				fields: spec.schema.map((field) => ({ ...field })),
			});
		}
		return rid;
	}
	if (spec.kind === "map") {
		const parent = spec.parent ?? projectRid;
		const created = await callService(opusServer, "/opus-server/api/map-v2", {
			parentFolderRid: parent,
			name: uniqueName(parent, spec.name),
			map: structuredClone(spec.definition),
		});
		const rid = created?.mapRid;
		if (!rid) throw new EngineError("MapNotCreated", spec.name);
		undo.push(() => dropWhere(resources, (item) => item.rid === rid));
		return rid;
	}
	if (spec.kind === "graph") {
		const parent = spec.parent ?? projectRid;
		const created = await callService(
			vertex,
			"/opus-server/api/graph/v2/graph",
			{
				parentFolderRid: parent,
				name: uniqueName(parent, spec.name),
				subGraphs: structuredClone(spec.subGraphs),
				graphState: structuredClone(spec.graphState),
			},
		);
		const rid = created?.graphRid;
		if (!rid) throw new EngineError("GraphNotCreated", spec.name);
		undo.push(() => dropWhere(resources, (item) => item.rid === rid));
		return rid;
	}
	if (spec.kind === "objectType") {
		if (objectTypeDefs.some((item) => item.id === spec.apiName))
			throw new EngineError(
				"ObjectTypeAlreadyExists",
				`object type ${spec.apiName} already exists`,
			);
		const fields = masterSchema(spec.dataset)?.fields;
		if (!fields?.some((field) => field.name === spec.primaryKey))
			throw new EngineError(
				"PrimaryKeyNotInSchema",
				`${spec.primaryKey} is not a column of the backing dataset`,
			);
		const def = {
			id: spec.apiName,
			rid: `ri.ontology.main.object-type.${crypto.randomUUID()}`,
			datasetRid: spec.dataset,
			primaryKey: spec.primaryKey,
			titleProperty: spec.titleProperty ?? null,
			displayName: spec.displayName ?? spec.apiName,
			pluralDisplayName: spec.displayName ?? spec.apiName,
			properties: fields.map((field) => ({ ...field })),
		};
		objectTypeDefs.push(def);
		undo.push(() => dropWhere(objectTypeDefs, (item) => item.rid === def.rid));
		return def.rid;
	}
	const created = (await modifyOntology({
		actionTypesToCreate: { install: actionRequest(spec) },
	})) as { createdActionTypeRids?: Record<string, string> };
	const rid = created.createdActionTypeRids?.install;
	if (!rid) throw new EngineError("ActionNotCreated", spec.apiName);
	undo.push(async () => {
		await modifyOntology({ actionTypesToDelete: [rid] });
	});
	return rid;
};

const updateBlock = async (
	record: BlockRecord,
	spec: BlockSpec,
	undo: Undo,
) => {
	const rid = record.rid;
	const previous = record.spec;
	if (!rid || !previous) return;
	if (spec.kind === "dataset" || spec.kind === "folder") {
		const resource = byRid(rid);
		if (!resource) return;
		const before = { name: resource.name, updatedAt: resource.updatedAt };
		const previousName =
			previous.kind === "dataset" || previous.kind === "folder"
				? previous.name
				: undefined;
		if (resource.name === previousName) resource.name = spec.name;
		resource.updatedAt = now();
		const schema = spec.kind === "dataset" ? masterSchema(rid) : undefined;
		const fields = schema?.fields;
		if (schema && spec.kind === "dataset")
			schema.fields = mergeFields(schema.fields, spec.schema);
		undo.push(() => {
			Object.assign(resource, before);
			if (schema && fields) schema.fields = fields;
		});
		return;
	}
	if (spec.kind === "map") {
		if (previous.kind !== "map") return;
		const current = await kvGet<Record<string, unknown>>("opus-map", rid);
		if (sha256(current) !== sha256(previous.definition)) return;
		await kvSet("opus-map", rid, structuredClone(spec.definition));
		undo.push(async () => {
			await kvSet("opus-map", rid, current);
		});
		return;
	}
	if (spec.kind === "graph") {
		const path = `/opus-server/api/graph/v2/graph/${rid}`;
		await callService(
			vertex,
			path,
			{ subGraphs: spec.subGraphs, graphState: spec.graphState },
			"PUT",
		);
		undo.push(async () => {
			if (previous.kind !== "graph") return;
			await callService(
				vertex,
				path,
				{ subGraphs: previous.subGraphs, graphState: previous.graphState },
				"PUT",
			);
		});
		return;
	}
	if (spec.kind === "objectType") {
		const def = objectTypeDefs.find((item) => item.rid === rid);
		if (!def) return;
		const before = structuredClone(def);
		const fields = masterSchema(def.datasetRid)?.fields;
		def.primaryKey = spec.primaryKey;
		def.titleProperty = spec.titleProperty ?? null;
		def.displayName = spec.displayName ?? def.displayName;
		if (fields) def.properties = mergeFields(def.properties, fields);
		undo.push(() => {
			Object.assign(def, before);
		});
		return;
	}
	await modifyOntology({ actionTypesToUpdate: { [rid]: actionRequest(spec) } });
	undo.push(async () => {
		if (previous.kind !== "action") return;
		await modifyOntology({
			actionTypesToUpdate: { [rid]: actionRequest(previous) },
		});
	});
};

const failureOf = (error: unknown): NonNullable<EngineResult["error"]> =>
	error instanceof EngineError
		? { name: error.errorName, message: error.message, blockId: error.blockId }
		: {
				name: "BlockInstallFailed",
				message: error instanceof Error ? error.message : String(error),
			};

const statusOf = (state: EngineState) =>
	Object.fromEntries(
		Object.entries(state.blocks).map(([id, record]) => [id, record.status]),
	);

const applyVersion = async (
	version: BlockSetVersion,
	projectRid: string,
	previous: EngineState | undefined,
	provided: Record<string, string>,
	options: EngineOptions,
) => {
	const order = orderBlocks(version);
	const remaps: Record<string, string> = {
		...(previous?.remaps ?? {}),
		...resolveInputs(version, provided),
	};
	const byId = new Map(version.blocks.map((block) => [block.id, block]));
	const next: EngineState = {
		versionId: version.versionId,
		inputs: provided,
		remaps,
		order,
		blocks: structuredClone(previous?.blocks ?? {}),
		detached: [...(previous?.detached ?? [])],
	};
	for (const id of order) {
		const record = next.blocks[id];
		if (record) record.status = "installed";
		else
			next.blocks[id] = {
				status: "pending",
				kind: (byId.get(id) as Block).spec.kind,
				hash: "",
			};
	}
	const undo: Undo = [];
	const created: EngineResult["created"] = [];
	const touched = new Set<string>();
	let currentId: string | undefined;
	try {
		for (const id of order) {
			const block = byId.get(id) as Block;
			currentId = id;
			const spec = resolveSpec(block.spec, remaps);
			const hash = JSON.stringify(spec);
			const record = next.blocks[id];
			if (record.rid && record.hash === hash) continue;
			options.inject?.(block);
			touched.add(id);
			if (record.rid) {
				await updateBlock(record, spec, undo);
				record.status = "updated";
			} else {
				const rid = await createBlock(spec, projectRid, undo);
				record.rid = rid;
				record.status = "installed";
				created.push({ blockId: id, kind: spec.kind, rid });
				if (block.sourceRid) remaps[block.sourceRid] = rid;
			}
			record.hash = hash;
			record.spec = spec;
			record.kind = spec.kind;
		}
	} catch (error) {
		for (const step of undo.reverse()) await step();
		const statuses = Object.fromEntries(
			order.map((id) => [
				id,
				id === currentId
					? "failed"
					: touched.has(id)
						? "rolledBack"
						: previous?.blocks[id]
							? "installed"
							: "skipped",
			]),
		) as Record<string, BlockStatus>;
		return {
			ok: false as const,
			statuses,
			error: { ...failureOf(error), blockId: currentId },
		};
	}
	const removed: string[] = [];
	for (const [id, record] of Object.entries(next.blocks)) {
		if (byId.has(id)) continue;
		const rid = record.rid;
		delete next.blocks[id];
		if (!rid) continue;
		if (record.kind === "objectType") {
			dropWhere(objectTypeDefs, (item) => item.rid === rid);
			removed.push(rid);
		} else if (record.kind === "action") {
			await modifyOntology({ actionTypesToDelete: [rid] });
			removed.push(rid);
		} else next.detached.push(rid);
	}
	return { ok: true as const, next, created, removed };
};

const noOutcome = {
	blocks: {},
	created: [],
	remaps: {},
	removed: [],
	detached: [],
};

export const installBlockSet = async (
	productId: string,
	versionId: string,
	projectRid: string,
	inputs: Record<string, string> = {},
	options: EngineOptions = {},
): Promise<EngineResult> => {
	await loadBlockSetVersions?.();
	const version = blockSetVersionOf(productId, versionId);
	if (!version)
		return {
			ok: false,
			...noOutcome,
			error: { name: "BlockSetVersionNotFound", message: versionId },
		};
	const project = byRid(projectRid);
	if (project?.type !== "compass-project" && project?.type !== "compass-folder")
		return {
			ok: false,
			...noOutcome,
			error: { name: "ProjectNotFound", message: projectRid },
		};
	const outcome = await applyVersion(
		version,
		project.rid,
		undefined,
		inputs,
		options,
	).catch((error) => ({ ok: false as const, statuses: {}, error: failureOf(error) }));
	if (!outcome.ok)
		return {
			ok: false,
			...noOutcome,
			blocks: outcome.statuses,
			error: outcome.error,
		};
	const installation: Installation = {
		rid: claimInstallation(project.rid),
		productId,
		storeRid: options.storeRid ?? "ri.marketplace.main.marketplace.engine",
		projectRid: project.rid,
		versionId,
		jobRid: `ri.marketplace.main.job.${crypto.randomUUID()}`,
		createdAt: now(),
		createdBy: me.id,
		installSuffix: options.installSuffix ?? null,
		isDraftOnly: false,
		engine: outcome.next,
	};
	installations.push(installation);
	await kvSet("fossantir", "marketplace-installs", installations);
	return {
		ok: true,
		installationRid: installation.rid,
		jobRid: installation.jobRid,
		blocks: statusOf(outcome.next),
		created: outcome.created,
		remaps: outcome.next.remaps,
		removed: [],
		detached: [],
	};
};

export const upgradeInstallation = async (
	installationRid: string,
	versionId: string,
	options: EngineOptions & { inputs?: Record<string, string> } = {},
): Promise<EngineResult> => {
	const installation = installationByRid(installationRid);
	const previous = installation?.engine;
	if (!installation || !previous)
		return {
			ok: false,
			...noOutcome,
			error: { name: "InstallationNotFound", message: installationRid },
		};
	await loadBlockSetVersions?.();
	const version = blockSetVersionOf(installation.productId, versionId);
	if (!version)
		return {
			ok: false,
			...noOutcome,
			error: { name: "BlockSetVersionNotFound", message: versionId },
		};
	const outcome = await applyVersion(
		version,
		installation.projectRid,
		previous,
		{ ...previous.inputs, ...(options.inputs ?? {}) },
		options,
	).catch((error) => ({ ok: false as const, statuses: {}, error: failureOf(error) }));
	if (!outcome.ok)
		return {
			ok: false,
			...noOutcome,
			blocks: Object.keys(outcome.statuses).length
				? outcome.statuses
				: statusOf(previous),
			remaps: previous.remaps,
			error: outcome.error,
		};
	installation.engine = outcome.next;
	installation.versionId = versionId;
	await kvSet("fossantir", "marketplace-installs", installations);
	return {
		ok: true,
		installationRid,
		jobRid: installation.jobRid,
		blocks: statusOf(outcome.next),
		created: outcome.created,
		remaps: outcome.next.remaps,
		removed: outcome.removed,
		detached: outcome.next.detached.filter(
			(rid) => !previous.detached.includes(rid),
		),
	};
};

const planUninstall = (state: EngineState) => {
	const records = [...state.order]
		.reverse()
		.map((id) => state.blocks[id])
		.filter((record) => record?.rid);
	const ownedRids = new Set(records.map((record) => record.rid as string));
	const remove = new Set(
		records
			.filter(
				(record) => record.kind === "objectType" || record.kind === "action",
			)
			.map((record) => record.rid as string),
	);
	const detach: string[] = [];
	for (const record of records) {
		const rid = record.rid as string;
		if (record.kind !== "dataset") continue;
		const userData =
			txnsOf(rid).length > 0 ||
			files.some((item) => item.datasetRid === rid) ||
			objectTypeDefs.some(
				(item) => item.datasetRid === rid && !remove.has(item.rid),
			) ||
			linkTypeDefs.some(
				(link) =>
					!ownedRids.has(link.rid) &&
					objectTypeDefs.some(
						(def) =>
							def.datasetRid === rid &&
							(def.id === link.fromObjectType || def.id === link.toObjectType),
					),
			);
		if (userData) detach.push(rid);
		else remove.add(rid);
	}
	for (const record of records)
		if (record.kind === "map" || record.kind === "graph")
			remove.add(record.rid as string);
	for (const record of records) {
		const rid = record.rid as string;
		if (record.kind !== "folder") continue;
		if (childrenOf(rid).some((child) => !remove.has(child.rid))) detach.push(rid);
		else remove.add(rid);
	}
	return { remove: [...remove], detach };
};

export const previewUninstall = (installationRid: string) => {
	const state = installationByRid(installationRid)?.engine;
	if (!state) return undefined;
	const plan = planUninstall(state);
	return { resourcesToDelete: plan.remove, resourcesToDetach: plan.detach };
};

export const uninstallInstallation = async (installationRid: string) => {
	const state = installationByRid(installationRid)?.engine;
	if (!state) return undefined;
	const plan = planUninstall(state);
	const wanted = new Set(plan.remove);
	for (const id of [...state.order].reverse()) {
		const record = state.blocks[id];
		const rid = record?.rid;
		if (!rid || !wanted.has(rid)) continue;
		if (record.kind === "objectType")
			dropWhere(objectTypeDefs, (item) => item.rid === rid);
		else if (record.kind === "action")
			await modifyOntology({ actionTypesToDelete: [rid] });
		else dropDataset(rid);
	}
	await removeInstallation(installationRid);
	return { deleted: plan.remove, detached: plan.detach };
};

const draftMetadata = (draft: JobDraft) => ({
	jobDraftRid: draft.rid,
	name: draft.name,
	createdAt: draft.createdAt,
	lastModified: draft.lastModified,
	lastUpdatedAt: draft.lastModified,
	createdBy: draft.createdBy,
	createdByUser: draft.createdBy,
	installations: draft.installations.map((entry) => entry.installationRid),
	jobSettings: draft.jobSettings ?? {},
});

const targetLocationOf = (entry: JobDraftInstallationEntry) => {
	const chosen = objectRecord(entry.overrides?.targetLocation);
	return {
		...chosen,
		compass: { projectRid: installationByRid(entry.installationRid)?.projectRid, ...objectRecord(chosen?.compass) },
	};
};

const targetVersionOf = (entry: JobDraftInstallationEntry) => {
	const installation = installationByRid(entry.installationRid);
	const blockSetVersionId = entry.targetVersion?.blockSetVersionId ?? installation?.versionId;
	const marketplaceRid = entry.targetVersion?.marketplaceRid ?? installation?.storeRid;
	return blockSetVersionId && marketplaceRid ? { marketplaceRid, blockSetVersionId } : undefined;
};

const unresolvedDraft = (draft: JobDraft) => ({
	...draft,
	installations: draft.installations.map((entry) => ({
		...entry,
		targetVersion: targetVersionOf(entry),
		targetLocation: targetLocationOf(entry),
	})),
});

const resolveDraftEntry = (entry: JobDraftInstallationEntry) => {
	const installation = installationByRid(entry.installationRid);
	const versionId = entry.targetVersion?.blockSetVersionId ?? installation?.versionId;
	const storeRid = entry.targetVersion?.marketplaceRid ?? installation?.storeRid;
	const product = allMarketplaceProducts.find((item) =>
		item.id === installation?.productId && item.marketplace.rid === storeRid &&
		item.latestVersion.versionId === versionId,
	);
	const version = installation && versionId && storeRid === installation.storeRid
		? blockSetVersionOf(installation.productId, versionId) : undefined;
	const inputShapes: Record<string, unknown> = {
		...product?.latestVersion.shapes_Conjure.inputShapes,
		...version?.inputs,
	};
	const outputShapes: Record<string, unknown> = {
		...product?.latestVersion.shapes_Conjure.outputShapes,
		...Object.fromEntries((version?.blocks ?? []).map((block) => [block.id, block.spec])),
	};
	const resolvedInputShapes = Object.fromEntries(Object.entries(entry.targetInputShapes ?? {}).flatMap(([id, value]) => {
		const shape = objectRecord(value);
		if (!shape) return [];
		const resolved = objectRecord(shape.resolvedShape) ?? (typeof shape.type === "string" ? shape : undefined);
		if (!resolved) return [];
		const rid = objectRecord(resolved.compassResource)?.rid ?? resolved.rid;
		if (typeof rid === "string") {
			const resource = byRid(rid);
			const expected = version?.inputs[id]?.kind;
			if (!resource || (expected === "dataset" && resource.type !== "dataset") ||
				(expected === "folder" && !["compass-folder", "compass-project"].includes(resource.type))) return [];
		}
		return [[id, resolved]];
	}));
	const missingInputs = Object.keys(inputShapes).filter((id) => !Object.hasOwn(resolvedInputShapes, id));
	return {
		entry: {
			...entry,
			targetVersion: targetVersionOf(entry),
			targetLocation: targetLocationOf(entry),
			appliedRecommendations: [] as unknown[],
			resolvedInputShapes,
			resolvedInputShapesAndProvenance: Object.fromEntries(
				Object.entries(resolvedInputShapes).map(([id, resolvedInput]) => [id, [{ source: { type: "manuallyProvided", manuallyProvided: { resolvedInput } } }]]),
			),
		},
		inputShapes,
		outputShapes,
		inputGroups: { ...product?.latestVersion.shapes_Conjure.inputGroups, ...entry.targetInputGroups },
		shapeDependencies: version?.blocks.flatMap((block) => (block.dependsOn ?? []).map((dependency) => ({ shapeId: block.id, dependency }))) ?? [],
		missingInputs,
		error: !installation ? "InstallationNotFound" : !product && !version ? "BlockSetVersionNotFound" : undefined,
	};
};

const draftView = async (draft: JobDraft) => {
	await loadBlockSetVersions?.();
	const entries = draft.installations.map(resolveDraftEntry);
	const validations = Object.fromEntries(entries.map(({ entry, missingInputs, error }) => [entry.installationRid, { missingInputs, error }]));
	return {
		resolved: {
			...draft,
			installations: entries.map(({ entry }) => entry),
			ownerValidationErrors: {
				type: "validations",
				validations: {
					jobValidationErrors: [] as unknown[],
					blockSetValidationErrors: [] as unknown[],
					shapeValidationErrors: entries.flatMap(({ entry, missingInputs }) =>
						missingInputs.map((blockSetShapeId) => ({
							blockSetReference: { type: "existingBlockSet", existingBlockSet: entry.installationRid },
							blockSetShapeId,
							error: { type: "inputShapeNotSpecified", inputShapeNotSpecified: {} },
						})),
					),
				},
			},
		},
		entries,
		validations,
		isValid: entries.length > 0 && entries.every(({ missingInputs, error }) => !error && !missingInputs.length),
		statistics: {
			mandatory: {
				totalCount: entries.reduce((sum, { inputShapes }) => sum + Object.keys(inputShapes).length, 0),
				manualCount: entries.reduce((sum, { inputShapes, missingInputs }) => sum + Object.keys(inputShapes).length - missingInputs.length, 0),
				automappedCount: 0,
				defaultCount: 0,
			},
			optional: { totalCount: 0, manualCount: 0, automappedCount: 0, defaultCount: 0 },
			linked: { fulfilledCount: 0 },
		},
	};
};

const draftShapes = (entries: Awaited<ReturnType<typeof draftView>>["entries"], request: Record<string, unknown> = {}) => {
	const selected = entries.filter(({ entry }) => !request.installationRid || request.installationRid === entry.installationRid);
	const pick = (shapes: Record<string, unknown>, ids: unknown) => Object.fromEntries(
		Object.entries(shapes).filter(([id]) => !Array.isArray(ids) || ids.includes(id)),
	);
	const byInstallation = Object.fromEntries(selected.map(({ entry, inputShapes, outputShapes, inputGroups, shapeDependencies }) => [entry.installationRid, {
		inputShapes: pick(inputShapes, request.inputShapeIds ?? request.shapeIds),
		outputShapes: pick(outputShapes, request.outputShapeIds ?? request.shapeIds),
		inputGroups,
		shapeDependencies,
	}]));
	return {
		inputShapes: Object.assign({}, ...Object.values(byInstallation).map((value) => value.inputShapes)),
		outputShapes: Object.assign({}, ...Object.values(byInstallation).map((value) => value.outputShapes)),
		inputGroups: Object.assign({}, ...Object.values(byInstallation).map((value) => value.inputGroups)),
		shapeDependencies: Object.values(byInstallation).flatMap((value) => value.shapeDependencies),
		byInstallation,
	};
};

const mayUse = (item: { createdBy: string }) =>
	currentUser().isAdmin || item.createdBy === currentUser().id;

const ownedInstallation = (rid: unknown) => {
	const item = typeof rid === "string" ? installationByRid(rid) : undefined;
	return item && mayUse(item) ? item : undefined;
};

const installationNotFound = () =>
	json({ errorCode: "NOT_FOUND", errorName: "BlockSetInstallation:InstallationNotFound", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 404 });

const invalidDraft = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
const draftNotFound = () =>
	json({ errorCode: "NOT_FOUND", errorName: "Marketplace:JobDraftNotFound", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 404 });

const jobStatusOf = (item: Installation) => {
	if (item.jobStatus === "running") return { type: "inProgress", inProgress: { percentageCompleted: 0 } };
	if (item.jobStatus === "failed" || item.jobStatus === "canceled") return { type: "error", error: {} };
	return { type: "success", success: {} };
};

const jobView = (jobRid: string, items: Installation[]) => ({
	jobRid,
	rid: jobRid,
	status: jobStatusOf(items[0]),
	installationCreator: items[0].createdBy,
	submittedAt: items[0].createdAt,
	lastActivityAt: items[0].createdAt,
	blockSetInstallations: items.map((item) => item.rid),
});

const resolvedOutputsOf = (state: EngineState | undefined) =>
	Object.fromEntries(Object.entries(state?.blocks ?? {}).flatMap(([id, record]) =>
		record.rid ? [[id, { type: "compassResource", compassResource: { rid: record.rid } }]] : []));

const resolvedShapesOf = (state: EngineState | undefined) => ({
	resolvedInputs: Object.fromEntries(Object.entries(state?.inputs ?? {}).map(([id, rid]) => [
		id,
		{ source: { type: "manuallyProvided", manuallyProvided: { resolvedInput: { type: "compassResource", compassResource: { rid } } } } },
	])),
	resolvedOutputs: resolvedOutputsOf(state),
	resolvedInputGroups: {},
});

const uninstallPlan = (state: EngineState | undefined, body: unknown) => {
	const keepOutputs = objectRecord(objectRecord(body)?.uninstallMode)?.type === "detachDelete";
	const outputs = resolvedOutputsOf(state);
	const plan = state ? planUninstall(state) : { remove: [], detach: [] };
	const remove = keepOutputs ? [] : plan.remove;
	return {
		keepOutputs,
		remove,
		view: {
			resourcesToDelete: remove,
			resourcesToDetach: keepOutputs ? Object.values(outputs).map(({ compassResource }) => compassResource.rid) : plan.detach,
			outputShapePreviews: Object.fromEntries(Object.entries(outputs)
				.filter(([, shape]) => keepOutputs || remove.includes(shape.compassResource.rid))
				.map(([id, resolvedOutputShape]) => [id, { resolvedOutputShape }])),
		},
	};
};

const targetProduct = (request: unknown) => {
	const target = objectRecord(objectRecord(objectRecord(request)?.targetState)?.targetVersion);
	return allMarketplaceProducts.find((product) =>
		product.marketplace.rid === target?.marketplaceRid &&
		product.latestVersion.versionId === target?.blockSetVersionId);
};

const service: Service = {
	name: "marketplace-install",
	prefix: "/marketplace/api",
	handle: async (ctx) => {
		const rest = ctx.path.slice("/marketplace/api".length);
		const storedInstallations = ((ctx.method === "GET" && rest.startsWith("/block-set-installation/")) || rest === "/block-set-installation/get-installation-provenance"
			? await kvGet<Installation[]>("fossantir", "marketplace-installs") ?? installations
			: installations).filter(mayUse);
		const jobMatch = rest.match(
			/^\/block-set-installation\/jobs\/([^/]+)(?:\/details)?$/,
		);
		if (ctx.method === "GET" && jobMatch) {
			const jobRid = decodeURIComponent(jobMatch[1]);
			const items = storedInstallations.filter((item) => item.jobRid === jobRid);
			if (!items.length)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "BlockSetInstallation:JobNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 404 },
				);
			if (!rest.endsWith("/details")) return json(jobView(jobRid, items));
			return json({
				...jobView(jobRid, items),
				blockSetErrors: [],
				associatedInstallations: items.map((item) => ({
					rid: item.rid,
					cleanupUnusedShapesStatuses: {},
					shapeStatuses: Object.fromEntries(Object.entries(resolvedOutputsOf(item.engine)).map(([id, resolvedShape]) => [id, { type: "finished", finished: { resolvedShape } }])),
				})),
			});
		}
		if (
			ctx.method === "GET" &&
			(rest === "/block-set-installation/jobs" ||
				rest === "/block-installation/v2/jobs")
		) {
			const query = ctx.url.searchParams;
			const selected = storedInstallations.filter((item) =>
				(!query.get("marketplaceRid") || item.storeRid === query.get("marketplaceRid")) &&
				(!query.get("blockSetInstallationRid") || item.rid === query.get("blockSetInstallationRid")),
			);
			const offset = Math.max(0, Number.parseInt(query.get("pageToken") ?? "0", 10) || 0);
			const limit = Math.max(1, Math.min(500, Number.parseInt(query.get("limit") ?? "100", 10) || 100));
			const jobs = [...new Set(selected.map((item) => item.jobRid))].map(
				(jobRid) => jobView(jobRid, selected.filter((item) => item.jobRid === jobRid)),
			);
			const page = jobs.slice(offset, offset + limit);
			return json({
				jobs: page,
				values: page,
				nextPageToken: offset + limit < jobs.length ? String(offset + limit) : null,
			});
		}
		if (ctx.method === "POST" && rest === "/block-installation/v2/jobs/batchGet") {
			const payload = (await ctx.body()) as { jobRids?: unknown } | undefined;
			const requested = Array.isArray(payload?.jobRids)
				? payload.jobRids.filter((rid): rid is string => typeof rid === "string")
				: [];
			const found: Record<string, unknown> = {};
			for (const jobRid of requested) {
				const items = installations.filter((item) => item.jobRid === jobRid && mayUse(item));
				if (!items.length) continue;
				found[jobRid] = jobView(jobRid, items);
			}
			return json({ jobs: found });
		}
		if (ctx.method === "GET" && rest === "/block-installation/install-location") {
			const visible = await visibilityFor();
			return json({ installLocations: resources.filter((item) => (item.type === "compass-project" || item.type === "compass-folder") && !isTrashed(item) && visible(item.rid)).map((item) => ({ type: "compass", compass: { compassFolderRid: item.rid }, displayName: item.name })) });
		}
		const installationView = (item: Installation) => ({
			...item,
			blockSetInstallationRid: item.rid,
			marketplaceRid: item.storeRid,
			blockSetId: item.productId,
			blockSetVersionId: item.versionId,
			installLocation: { compass: { compassFolderRid: item.projectRid } },
			immutability: installationImmutability[item.rid]?.immutability ?? projectImmutability[item.projectRid]?.immutability ?? "MUTABLE",
			blockInstanceInstallationRids: Object.fromEntries(Object.entries(item.engine?.blocks ?? {}).map(([id]) => [id, `${item.rid}/${id}`])),
		});
		if (ctx.method === "GET" && rest === "/block-installation/v2/block-set-installations") {
			const query = ctx.url.searchParams;
			const filtered = installations.filter(mayUse).filter((item) => (!query.get("marketplaceRid") || item.storeRid === query.get("marketplaceRid")) && (!query.get("blockSetId") || item.productId === query.get("blockSetId")) && (!query.get("lastConsistentBlockSetVersionId") || item.versionId === query.get("lastConsistentBlockSetVersionId")));
			const offset = Math.max(0, Number(query.get("pageToken")) || 0);
			const limit = Math.max(1, Math.min(500, Number(query.get("limit")) || 100));
			return json({ blockSetInstallations: filtered.slice(offset, offset + limit).map(installationView), nextPageToken: offset + limit < filtered.length ? String(offset + limit) : null });
		}
		const installationMatch = rest.match(/^\/block-installation\/v2\/block-set-installations\/([^/]+)(?:\/(set-immutability|block-installations\/batch-get))?$/);
		if (installationMatch) {
			const rid = decodeURIComponent(installationMatch[1]);
			const item = ownedInstallation(rid);
			if (!item) return json({ errorCode: "NOT_FOUND", errorName: "BlockSetInstallation:InstallationNotFound" }, { status: 404 });
			if (ctx.method === "GET" && !installationMatch[2]) return json(installationView(item));
			if (ctx.method === "POST" && installationMatch[2] === "set-immutability") {
				const input = ((await ctx.body()) ?? {}) as Record<string, unknown>;
				if (input.immutability !== "IMMUTABLE" && input.immutability !== "MUTABLE") return invalidDraft();
				installationImmutability[rid] = input;
				await kvSet("fossantir", "marketplace-installation-immutability", installationImmutability);
				return json({});
			}
			if (ctx.method === "POST" && installationMatch[2] === "block-installations/batch-get") {
				const request = (await ctx.body()) as { blockInstallationRids?: string[] };
				const entries = Object.entries(item.engine?.blocks ?? {}).map(([id, block]) => [`${rid}/${id}`, { ...block, blockInstallationRid: `${rid}/${id}`, blockInstanceId: id, resourceRid: block.rid }] as const);
				return json({ blockInstallations: Object.fromEntries(entries.filter(([id]) => request?.blockInstallationRids?.includes(id))) });
			}
		}
		const projectCapabilities = rest.match(/^\/block-installation\/v2\/projects\/([^/]+)\/mutability-capabilities$/);
		if (ctx.method === "GET" && projectCapabilities) {
			const projectRid = decodeURIComponent(projectCapabilities[1]);
			if (!byRid(projectRid)) return resourceNotFound(undefined, { projectRid });
			return json({ canSetProjectMutability: { type: "allowed", allowed: {} }, mutability: projectImmutability[projectRid]?.immutability ?? "MUTABLE" });
		}
		if (ctx.method === "POST" && rest === "/block-installation/v2/project-immutability") {
			const body = ((await ctx.body()) ?? {}) as Record<string, unknown>;
			const projectRid = String(body.projectRid ?? "");
			if (!byRid(projectRid)) return resourceNotFound(undefined, { projectRid });
			projectImmutability[projectRid] = body;
			await kvSet("fossantir", "marketplace-project-immutability", projectImmutability);
			return json({});
		}
		const installationCapabilities = rest.match(/^\/block-installation\/v2\/block-set-installations\/([^/]+)\/(capabilities|job-capabilities)$/);
		if (ctx.method === "GET" && installationCapabilities) {
			const rid = decodeURIComponent(installationCapabilities[1]);
			const item = ownedInstallation(rid) ?? installations.find((entry) => entry.jobRid === rid && mayUse(entry));
			if (!item) return json({ errorCode: "NOT_FOUND", errorName: "BlockSetInstallation:InstallationNotFound" }, { status: 404 });
			const immutable = (installationImmutability[item.rid]?.immutability ?? projectImmutability[item.projectRid]?.immutability) === "IMMUTABLE";
			return json({
				canEditInstallation: immutable ? { type: "denied", denied: {} } : { type: "allowed", allowed: {} },
				canUninstall: immutable ? { type: "denied", denied: {} } : { type: "allowed", allowed: {} },
				canCancelJob: { type: "allowed", allowed: {} },
				canRetryJob: { type: "allowed", allowed: {} },
			});
		}
		if (
			ctx.method === "POST" &&
			(rest === "/block-set-installation/register" ||
				rest === "/installation-app-service/installations/v2/register")
		) {
			const body = (await ctx.body()) as Record<string, unknown> | undefined;
			const req = (body?.request as Record<string, unknown> | undefined) ?? body ?? {};
			const marketplaceRid =
				typeof req.marketplaceRid === "string"
					? req.marketplaceRid
					: "ri.marketplace.main.marketplace.demo";
			const blockSetId =
				typeof req.blockSetId === "string" ? req.blockSetId : "customer-orders";
			const product =
				allMarketplaceProducts.find(
					(entry) =>
						entry.id === blockSetId && entry.marketplace.rid === marketplaceRid,
				) ??
				allMarketplaceProducts.find((entry) => entry.id === blockSetId) ??
				allMarketplaceProducts[0];
			const installLocation = req.installLocation as
				| {
						compass?: { compassFolderRid?: string };
						ontology?: { ontologyRid?: string };
				  }
				| undefined;
			const folderRid =
				(typeof body?.folderRid === "string" ? body.folderRid : undefined) ??
				installLocation?.compass?.compassFolderRid ??
				defaultProjectRid();
			const suffix =
				typeof req.installationSuffix === "string" &&
				req.installationSuffix.trim()
					? req.installationSuffix.trim()
					: null;
			const installationRid = `ri.marketplace.main.installation.${crypto.randomUUID()}`;
			const jobRid = `ri.marketplace.main.job.${crypto.randomUUID()}`;
			const stamp = now();
			if (product.installPackage && byRid(folderRid)) {
				const prefix = slug(
					suffix
						? `${product.latestVersion.about.fallbackTitle}-${suffix}`
						: product.latestVersion.about.fallbackTitle,
				);
				for (const dataset of product.installPackage.datasets)
					cloneDataset(
						dataset,
						folderRid,
						uniqueName(folderRid, `${prefix}-${dataset}`),
					);
			}
			await loadBlockSetVersions?.();
			const version = blockSetVersionOf(product.id, product.latestVersion.versionId);
			const descriptors = version?.blocks.filter(({ spec }) => spec.kind === "objectType" || spec.kind === "action") ?? [];
			const engine: EngineState | undefined = descriptors.length ? {
				versionId: product.latestVersion.versionId,
				inputs: {},
				remaps: {},
				order: descriptors.map(({ id }) => id),
				blocks: Object.fromEntries(descriptors.map(({ id, spec }) => [id, { status: "pending", kind: spec.kind, hash: "" }])),
				detached: [],
			} : undefined;
			installations.push({
				rid: installationRid,
				productId: product.id,
				storeRid: product.marketplace.rid,
				projectRid: folderRid,
				versionId: product.latestVersion.versionId,
				jobRid,
				createdAt: stamp,
				createdBy: me.id,
				installSuffix: suffix,
				ontologyRid:
					installLocation?.ontology?.ontologyRid ??
					"ri.ontology.main.ontology.fossantir",
				isDraftOnly: true,
				engine,
			});
			await kvSet("fossantir", "marketplace-installs", installations);
			return json({ installationRid });
		}
		const installationAction = rest.match(
			/^\/block-set-installation\/([^/]+)\/(detach|cleanup-unused-shapes\/preview|uninstall\/preview\/v2)$/,
		);
		if (ctx.method === "POST" && installationAction) {
			const installation = ownedInstallation(decodeURIComponent(installationAction[1]));
			if (!installation) return installationNotFound();
			const action = installationAction[2];
			if (action === "uninstall/preview/v2") {
				const persisted = (await kvGet<Installation[]>("fossantir", "marketplace-installs"))?.find((item) => item.rid === installation.rid);
				return json({ ...uninstallPlan(persisted?.engine, await ctx.body()).view, installationRid: installation.rid });
			}
			const body = objectRecord(await ctx.body()) ?? {};
			const requested = Array.isArray(body.outputShapesToDetach) ? body.outputShapesToDetach.filter((id): id is string => typeof id === "string") : [];
			const persisted = action === "cleanup-unused-shapes/preview" ? (await kvGet<Installation[]>("fossantir", "marketplace-installs"))?.find((item) => item.rid === installation.rid) : undefined;
			const state = persisted?.engine ?? installation.engine;
			const resolved = requested.flatMap((id) => {
				const rid = state?.blocks[id]?.rid ?? state?.remaps[id];
				return rid ? [{ id, rid }] : [];
			});
			if (action === "cleanup-unused-shapes/preview") return json({ unusedShapes: resolved, resourcesToDetach: resolved.map(({ rid }) => rid) });
			if (state) for (const { id, rid } of resolved) {
				if (!state.detached.includes(rid)) state.detached.push(rid);
				if (state.blocks[id]) delete state.blocks[id];
			}
			await kvSet("fossantir", "marketplace-installs", installations);
			return json({ type: "success", success: { parentOutputShapes: resolved.map(({ id }) => id), childOutputShapes: [] }, detached: resolved });
		}
		const uninstallMatch = rest.match(
			/^\/block-set-installation\/([^/]+)\/uninstall(?:\/preview)?$/,
		);
		if (ctx.method === "POST" && uninstallMatch) {
			const installationRid = decodeURIComponent(uninstallMatch[1]);
			if (!ownedInstallation(installationRid)) return installationNotFound();
			if (rest.endsWith("/preview")) {
				const installation = (await kvGet<Installation[]>("fossantir", "marketplace-installs"))?.find((item) => item.rid === installationRid);
				if (!installation) return resourceNotFound(undefined, { installationRid });
				return json(uninstallPlan(installation.engine, await ctx.body()).view);
			}
			const installation = installationByRid(installationRid);
			const body = objectRecord(await ctx.body());
			const plan = uninstallPlan(installation?.engine, body);
			const location = body?.shouldDeleteCompassInstallLocation === true && !plan.keepOutputs ? installation?.projectRid : undefined;
			const childrenRids = location ? childrenOf(location).map(({ rid }) => rid).filter((rid) => !plan.remove.includes(rid)) : [];
			const forced = objectRecord(objectRecord(body?.uninstallMode)?.permanentlyDelete)?.forceDelete === true;
			if (childrenRids.length && !forced)
				return json({ type: "failure", failure: { errors: [], otherErrors: [{ type: "nonEmptyCompassInstallLocation", nonEmptyCompassInstallLocation: { childrenRids } }] } });
			if (location) await requireWrite(location);
			if (installation?.engine && !plan.keepOutputs) await uninstallInstallation(installationRid);
			else await removeInstallation(installationRid);
			if (location && !childrenRids.length) dropDataset(location);
			return json({ type: "success", success: {} });
		}
		if (ctx.method === "POST" && rest === "/block-set-installation/engine/install") {
			const body = (await ctx.body()) as Record<string, unknown> | undefined;
			const targetProjectRid = String(body?.projectRid ?? "");
			if (targetProjectRid) await requireWrite(targetProjectRid);
			const result = await installBlockSet(
				String(body?.productId ?? ""),
				String(body?.versionId ?? ""),
				targetProjectRid,
				(body?.inputs ?? {}) as Record<string, string>,
				{
					installSuffix:
						typeof body?.installationSuffix === "string"
							? body.installationSuffix
							: null,
				},
			);
			return json(result, { status: result.ok ? 200 : 400 });
		}
		const upgradeMatch = rest.match(
			/^\/block-set-installation\/([^/]+)\/engine\/upgrade$/,
		);
		if (ctx.method === "POST" && upgradeMatch) {
			const upgrading = ownedInstallation(decodeURIComponent(upgradeMatch[1]));
			if (!upgrading) return installationNotFound();
			await requireWrite(upgrading.projectRid);
			const body = (await ctx.body()) as Record<string, unknown> | undefined;
			const result = await upgradeInstallation(
				decodeURIComponent(upgradeMatch[1]),
				String(body?.versionId ?? ""),
				{ inputs: (body?.inputs ?? {}) as Record<string, string> },
			);
			return json(result, { status: result.ok ? 200 : 400 });
		}
		if (ctx.method === "POST" && rest === "/installation-job-draft") {
			const body = (await ctx.body()) as
				| { installations?: JobDraftInstallationEntry[]; name?: string }
				| undefined;
			if (Array.isArray(body?.installations) && body.installations.some((entry) => !ownedInstallation(entry?.installationRid))) return invalidDraft();
			const entries = Array.isArray(body?.installations)
				? body.installations.map((entry) => ({
						installationRid: entry.installationRid,
						targetVersion: entry.targetVersion,
						targetInputShapes: entry.targetInputShapes ?? {},
						targetOutputShapesToAttach: entry.targetOutputShapesToAttach ?? {},
						resolvedOutputShapesToAttach:
							entry.resolvedOutputShapesToAttach ?? {},
						targetInputGroups: entry.targetInputGroups ?? {},
				  }))
				: [];
			const firstInstall = entries[0]
				? installationByRid(entries[0].installationRid)
				: undefined;
			const firstProduct = firstInstall
				? allMarketplaceProducts.find(
						(item) => item.id === firstInstall.productId,
				  )
				: undefined;
			const stamp = now();
			const draft: JobDraft = {
				rid: `ri.marketplace.main.installation-job-draft.${crypto.randomUUID()}`,
				name:
					typeof body?.name === "string" && body.name.trim()
						? body.name.trim()
						: firstProduct?.latestVersion.about.fallbackTitle ??
							"Installation draft",
				createdAt: stamp,
				lastModified: stamp,
				createdBy: me.id,
				installations: entries,
			};
			jobDrafts.push(draft);
			await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
			return json({ jobDraftRid: draft.rid, draft });
		}
		if (ctx.method === "GET" && rest === "/installation-job-draft/list") {
			const blockSetId = ctx.url.searchParams.get("blockSetId");
			const installationRid = ctx.url.searchParams.get("installationRid");
			const offset = Math.max(0, Number(ctx.url.searchParams.get("pageToken")) || 0);
			const limit = Math.max(1, Math.min(500, Number(ctx.url.searchParams.get("limit")) || 100));
			const filtered = allJobDrafts().filter(mayUse).filter((draft) =>
				(!installationRid || draft.installations.some((entry) => entry.installationRid === installationRid)) &&
				(!blockSetId || draft.installations.some((entry) => installationByRid(entry.installationRid)?.productId === blockSetId)),
			);
			const values = filtered.slice(offset, offset + limit);
			return json({
				jobDrafts: values.map((draft) => draft.rid),
				values,
				nextPageToken: offset + limit < filtered.length ? String(offset + limit) : null,
			});
		}
		const draftMatch = rest.match(
			/^\/installation-job-draft\/([^/]+)(?:\/(unresolved|resolved|metadata(?:\/v2)?|status|shapes(?:\/inputs|\/outputs)?|validations|input-statistics|submit|copy|refresh|settings|v2|installations\/modify))?$/,
		);
		if (draftMatch) {
			const draftRid = decodeURIComponent(draftMatch[1]);
			const action = draftMatch[2] ?? "";
			const draft = ctx.method === "GET" || (ctx.method === "POST" && ["shapes/inputs", "shapes/outputs"].includes(action))
				? (await kvGet<JobDraft[]>("fossantir", "marketplace-job-drafts"))?.find((item) => item.rid === draftRid) ?? jobDraftByRid(draftRid)
				: jobDraftByRid(draftRid);
			if (draft && !mayUse(draft)) return draftNotFound();
			if (ctx.method === "DELETE" && !action) {
				await removeJobDraft(draftRid);
				return json({});
			}
			if (!draft)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Marketplace:JobDraftNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 404 },
				);
			if (ctx.method === "GET" && (action === "unresolved" || !action))
				return json({ draft: unresolvedDraft(draft), metadata: draftMetadata(draft) });
			if (ctx.method === "GET" && (action === "metadata" || action === "metadata/v2"))
				return json(draftMetadata(draft));
			if ((ctx.method === "GET" && ["resolved", "status", "shapes", "validations", "input-statistics"].includes(action)) ||
				(ctx.method === "POST" && ["shapes/inputs", "shapes/outputs", "refresh"].includes(action))) {
				const request = ctx.method === "POST" ? objectRecord(await ctx.body()) : undefined;
				const view = await draftView(draft);
				const { validations, isValid } = view;
				if (action === "resolved") return json({ draft: view.resolved, metadata: draftMetadata(draft) });
				if (action === "status") return json({ status: { type: "idle", idle: {} }, isValid, validations });
				if (action === "validations") return json({ validations, isValid });
				if (action === "input-statistics") return json({ statistics: view.statistics });
				if (action === "refresh") {
					draft.lastModified = now();
					await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
					return json({ draft: view.resolved, metadata: draftMetadata(draft), validations, isValid });
				}
				return json(draftShapes(view.entries, request));
			}
			if (ctx.method === "PUT" && action === "settings") {
				const settings = objectRecord((await ctx.body())?.jobSettings);
				if (!settings) return invalidDraft();
				draft.jobSettings = settings;
				draft.lastModified = now();
				await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
				return json({ jobSettings: draft.jobSettings, metadata: draftMetadata(draft) });
			}
			if ((ctx.method === "PUT" && (!action || action === "v2")) ||
				(ctx.method === "POST" && action === "installations/modify")) {
				const body = await ctx.body();
				const current = new Map(draft.installations.map((entry) => [entry.installationRid, entry]));
				const incoming = action === "installations/modify" ? body?.add : body?.installations;
				if (incoming !== undefined && (!Array.isArray(incoming) || incoming.some((entry) =>
					!entry || typeof entry.installationRid !== "string" || !ownedInstallation(entry.installationRid)))) return invalidDraft();
				const updated = new Map(action === "installations/modify" || incoming === undefined ? current : []);
				if (Array.isArray(body?.remove) && action === "installations/modify")
					for (const rid of body.remove) updated.delete(rid);
				for (const entry of incoming ?? []) updated.set(entry.installationRid, { ...current.get(entry.installationRid), ...entry });
				if (Array.isArray(body?.edit) && action === "installations/modify") {
					for (const edit of body.edit) {
						const entry = updated.get(edit?.installationRid);
						const installation = entry && installationByRid(entry.installationRid);
						if (!entry || !installation || typeof edit.targetVersionOverride !== "string") return invalidDraft();
						updated.set(entry.installationRid, { ...entry, targetVersion: { marketplaceRid: installation.storeRid, blockSetVersionId: edit.targetVersionOverride } });
					}
				}
				draft.installations = [...updated.values()];
				if (typeof body?.name === "string" && body.name.trim()) draft.name = body.name.trim();
				draft.lastModified = now();
				await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
				return json({ draft, metadata: draftMetadata(draft) });
			}
			if (ctx.method === "POST" && action === "submit") {
				const jobRid = draft.rid;
				for (const entry of draft.installations) {
					const inst = installationByRid(entry.installationRid);
					if (inst) {
						inst.jobRid = jobRid;
						inst.isDraftOnly = false;
					}
				}
				await kvSet("fossantir", "marketplace-installs", installations);
				await removeJobDraft(draft.rid);
				return json({ jobRid });
			}
			if (ctx.method === "POST" && action === "copy") {
				const copy: JobDraft = {
					...structuredClone(draft),
					rid: `ri.marketplace.main.installation-job-draft.${crypto.randomUUID()}`,
					name: `${draft.name} (Copy)`,
					createdAt: now(),
					lastModified: now(),
				};
				jobDrafts.push(copy);
				await kvSet("fossantir", "marketplace-job-drafts", jobDrafts);
				return json({ jobDraftRid: copy.rid, draft: copy });
			}
		}
		if (ctx.method === "POST" && ["/block-set-installation/placeholders", "/block-set-installation/placeholders/update"].includes(rest)) {
			const body = objectRecord(await ctx.body()) ?? {};
			const shapes = objectRecord(body.inputShapesToCreatePlaceholdersFor) ?? {};
			const location = objectRecord(body.location);
			const parent = typeof location?.compassFolder === "string" ? location.compassFolder : undefined;
			if (!parent || !byRid(parent)) return invalidDraft();
			const existing = objectRecord(body.resolvedInputShapes) ?? {};
			const resolvedInputShapes: Record<string, unknown> = {};
			for (const [id, value] of Object.entries(shapes)) {
				const shape = objectRecord(value) ?? {};
				const resolved = objectRecord(existing[id]);
				const existingRid = objectRecord(resolved?.compassResource)?.rid;
				const resource = typeof existingRid === "string" ? byRid(existingRid) : undefined;
				if (resource) {
					if (typeof shape.name === "string") resource.name = shape.name;
					resource.updatedAt = now();
					resolvedInputShapes[id] = resolved;
					continue;
				}
				const name = typeof shape.name === "string" ? shape.name : id;
				const rid = await createBlock({ kind: "folder", name }, parent, []);
				resolvedInputShapes[id] = { type: "compassResource", compassResource: { rid } };
			}
			await kvSet("marketplace-placeholders", parent, resolvedInputShapes);
			return json({ resolvedInputShapes });
		}
		if (ctx.method === "GET" && rest === "/block-set-installation/metadata") {
			const query = ctx.url.searchParams;
			const filtered = storedInstallations.filter((item) => (!query.get("marketplaceRid") || item.storeRid === query.get("marketplaceRid")) && (!query.get("blockSetId") || item.productId === query.get("blockSetId")) && (!query.get("lastConsistentBlockSetVersionId") || item.versionId === query.get("lastConsistentBlockSetVersionId")));
			const offset = Math.max(0, Number.parseInt(query.get("pageToken") ?? "0", 10) || 0);
			const limit = Math.max(1, Math.min(500, Number.parseInt(query.get("limit") ?? "100", 10) || 100));
			const values = filtered.slice(offset, offset + limit).map((item) => ({ blockSetInstallationRid: item.rid, marketplaceRid: item.storeRid, blockSetId: item.productId, targetVersion: item.versionId, createdByJobRid: item.jobRid }));
			return json({ values, installations: values, nextPageToken: offset + limit < filtered.length ? String(offset + limit) : null });
		}
		const retryMatch = rest.match(/^\/block-set-installation\/jobs\/([^/]+)\/retry(?:\/v2)?$/);
		const cancelMatch = rest.match(/^\/block-set-installation\/cancel-jobs\/([^/]+)$/);
		if (ctx.method === "POST" && (retryMatch || cancelMatch)) {
			const oldJobRid = decodeURIComponent((retryMatch ?? cancelMatch)?.[1] as string);
			const items = installations.filter((item) => item.jobRid === oldJobRid && mayUse(item));
			if (!items.length) return json({ errorCode: "NOT_FOUND", errorName: "BlockSetInstallation:JobNotFound", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 404 });
			if (cancelMatch) {
				for (const item of items) item.jobStatus = "canceled";
				await kvSet("fossantir", "marketplace-installs", installations);
				return json({ jobRid: oldJobRid, status: jobStatusOf(items[0]) });
			}
			const jobRid = `ri.marketplace.main.job.${crypto.randomUUID()}`;
			for (const item of items) {
				const outcome = item.engine ? await upgradeInstallation(item.rid, item.versionId) : undefined;
				item.jobRid = jobRid;
				item.jobStatus = outcome && !outcome.ok ? "failed" : "success";
			}
			await kvSet("fossantir", "marketplace-installs", installations);
			return json({ jobRid, retriedJobRid: oldJobRid });
		}
		if (ctx.method === "POST" && rest === "/block-set-installation/move") {
			const body = objectRecord(await ctx.body()) ?? {};
			const rids = Array.isArray(body.blockSetInstallationRids) ? body.blockSetInstallationRids : Array.isArray(body.installationRids) ? body.installationRids : [];
			const marketplaceRid = typeof body.marketplaceRid === "string" ? body.marketplaceRid : typeof body.targetMarketplaceRid === "string" ? body.targetMarketplaceRid : undefined;
			if (!marketplaceRid) return invalidDraft();
			const moved: string[] = [];
			for (const rid of rids) { const item = ownedInstallation(rid); if (item) { item.storeRid = marketplaceRid; moved.push(item.rid); } }
			await kvSet("fossantir", "marketplace-installs", installations);
			return json({ moved, marketplaceRid });
		}
		if (ctx.method === "POST" && rest === "/block-set-installation/get-installation-provenance") {
			const body = objectRecord(await ctx.body()) ?? {};
			const target = objectRecord(body.rid)?.rid ?? body.rid ?? objectRecord(body.resource)?.rid;
			const installation = storedInstallations.find((item) => item.rid === target || Object.values(item.engine?.remaps ?? {}).includes(String(target)) || Object.values(item.engine?.blocks ?? {}).some((record) => record.rid === target));
			return json(installation ? { blockSetInstallationRid: installation.rid, marketplaceRid: installation.storeRid, blockSetId: installation.productId, blockSetVersionId: installation.versionId } : {});
		}
		if (ctx.method === "GET" && rest.startsWith("/block-set-installation/resolved-entities/")) {
			const rid = decodeURIComponent(rest.slice("/block-set-installation/resolved-entities/".length));
			const installation = storedInstallations.find((item) => item.rid === rid);
			const shapes = resolvedShapesOf(installation?.engine);
			return json({
				...shapes,
				resolvedEntities: { ...installation?.engine?.remaps, ...Object.fromEntries(Object.entries(shapes.resolvedOutputs).map(([id, { compassResource }]) => [id, compassResource.rid])) },
			});
		}
		if (ctx.method === "POST" && rest === "/block-set-installation/validate-install-block-sets-request") {
			const existing = await kvGet<Installation[]>("fossantir", "marketplace-installs") ?? [];
			const body = objectRecord(await ctx.body()) ?? {};
			const requested = { ...objectRecord(body.createNewInstallations), ...objectRecord(body.modifyExistingInstallations) };
			const creates = objectRecord(body.createNewInstallations) ?? {};
			const blockSetValidationErrors = Object.entries(requested).flatMap(([id, target]) => {
				const isNew = id in creates;
				const blockSetReference = isNew ? { type: "newBlockSet", newBlockSet: id } : { type: "existingBlockSet", existingBlockSet: id };
				if (!isNew && !existing.some((item) => item.rid === id && mayUse(item)))
					return [{ blockSetReference, error: { type: "blockSetInstallationDoesNotExist", blockSetInstallationDoesNotExist: { blockSetInstallationRid: id } } }];
				const product = targetProduct(target);
				if (product && (!isNew || product.installPackage)) return [];
				const targetVersion = objectRecord(objectRecord(objectRecord(target)?.targetState)?.targetVersion);
				return [{ blockSetReference, error: { type: "blockSetVersionDoesNotExist", blockSetVersionDoesNotExist: { ...targetVersion } } }];
			});
			return json({ blockSetValidationErrors, shapeValidationErrors: [], jobValidationErrors: [] });
		}
		const metadataMatch = rest.match(
			/^\/block-set-installation\/metadata\/([^/]+)$/,
		);
		const resolvedShapesMatch = rest.match(
			/^\/block-set-installation\/([^/]+)\/resolved-shapes$/,
		);

		if (ctx.method === "GET" && resolvedShapesMatch) {
			const installation = storedInstallations.find((item) => item.rid === decodeURIComponent(resolvedShapesMatch[1]));
			return json({ ...resolvedShapesOf(installation?.engine), detached: installation?.engine?.detached ?? [] });
		}

		if (ctx.method === "GET" && metadataMatch) {
			const item = installations.find(
				(entry) => entry.rid === decodeURIComponent(metadataMatch[1]) && mayUse(entry),
			);
			const product = allMarketplaceProducts.find(
				(entry) => entry.id === item?.productId,
			);
			if (!item || !product)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "BlockSetInstallation:InstallationNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 404 },
				);
			return json({
				blockSetInstallationRid: item.rid,
				marketplaceRid: item.storeRid,
				blockSetId: item.productId,
				targetVersion: item.versionId,
				createdByJobRid: item.jobRid,
				installLocation: {
					compass: {
						projectRid: item.projectRid,
						namespaceRid: byRid(item.projectRid)?.parent ?? null,
					},
					ontology: item.ontologyRid ? { ontologyRid: item.ontologyRid } : undefined,
				},
				displayMetadata: {
					displayName: byRid(item.projectRid)?.name ?? "",
					description: product.latestVersion.about.fallbackDescription,
				},
			});
		}
		if (
			ctx.method === "POST" &&
			/^\/installation-app-service\/installable\/[^/]+\/blockSet\/version\/batchGet$/.test(
				rest,
			)
		) {
			const request = await ctx.body();
			const wanted: string[] = request?.blockSetVersionIds ?? [];
			return json({
				responses: Object.fromEntries(
					allMarketplaceProducts
						.filter((entry) => wanted.includes(entry.latestVersion.versionId))
						.map((entry) => [
							entry.latestVersion.versionId,
							{
								id: entry.id,
								versionId: entry.latestVersion.versionId,
								version: entry.latestVersion.displayVersion,
							},
						]),
				),
			});
		}
		if (ctx.method !== "POST" || rest !== "/block-set-installation/install")
			return undefined;
		const request = await ctx.body();
		const versionNotFound = () =>
			json({ errorCode: "NOT_FOUND", errorName: "BlockSetInstallation:BlockSetVersionNotFound", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 404 });
		const projects = objectRecord(request?.createProjects) ?? {};
		const creates: { entry: Record<string, unknown>; product: (typeof allMarketplaceProducts)[number]; pack: InstallPackage; folder?: Resource; newProject?: Record<string, unknown> }[] = [];
		for (const raw of Object.values(objectRecord(request?.createNewInstallations) ?? {})) {
			const entry = objectRecord(raw) ?? {};
			const product = targetProduct(entry);
			if (!product?.installPackage) return versionNotFound();
			const location = objectRecord(objectRecord(objectRecord(entry.targetLocation)?.compass)?.newProjectOrExistingFolder);
			const folderRid = objectRecord(location?.existingFolder)?.folderRid;
			const folder = typeof folderRid === "string" ? byRid(folderRid) : undefined;
			if (typeof folderRid === "string" && !["compass-project", "compass-folder"].includes(folder?.type ?? "")) return resourceNotFound(undefined, { folderRid });
			if (folder) await requireWrite(folder.rid);
			creates.push({ entry, product, pack: product.installPackage, folder, newProject: objectRecord(projects[String(objectRecord(location?.newProject)?.id)]) });
		}
		const modifies: { item: Installation; versionId: string }[] = [];
		for (const [rid, raw] of Object.entries(objectRecord(request?.modifyExistingInstallations) ?? {})) {
			const item = ownedInstallation(rid);
			if (!item) return installationNotFound();
			const product = targetProduct(raw);
			if (!product || product.id !== item.productId) return versionNotFound();
			await requireWrite(item.projectRid);
			modifies.push({ item, versionId: product.latestVersion.versionId });
		}
		const jobRid = `ri.marketplace.main.job.${crypto.randomUUID()}`;
		for (const { item, versionId } of modifies) {
			const outcome = item.engine ? await upgradeInstallation(item.rid, versionId) : undefined;
			if (!outcome) item.versionId = versionId;
			item.jobRid = jobRid;
			item.jobStatus = outcome && !outcome.ok ? "failed" : "success";
		}
		for (const { entry, product, pack, folder, newProject } of creates) {
			const project = await install(
				pack,
				(typeof newProject?.projectName === "string" ? newProject.projectName.trim() : "") || product.latestVersion.about.fallbackTitle,
				typeof newProject?.namespaceRid === "string" ? newProject.namespaceRid : "ri.compass.main.folder.home",
				installPrefixOf(entry.targetState),
				folder,
			);
			installations.push({
				rid: claimInstallation(project.rid),
				productId: product.id,
				storeRid: product.marketplace.rid,
				projectRid: project.rid,
				versionId: product.latestVersion.versionId,
				jobRid,
				createdAt: now(),
				createdBy: me.id,
			});
		}
		await kvSet("fossantir", "marketplace-installs", installations);
		return json({
			result: {
				type: "jobSubmitted",
				jobSubmitted: {
					jobRid,
				},
			},
		});
	},
};

export default service;
