import { createHash } from "node:crypto";

export type ResourceKind =
	| "dataset"
	| "objectType"
	| "linkType"
	| "action"
	| "function"
	| "workshopModule"
	| "pipeline"
	| "map"
	| "graph";

export type PackageResource = {
	rid: string;
	kind: ResourceKind;
	name?: string;
	external?: boolean;
	schema?: unknown;
	properties?: unknown;
	parameters?: unknown;
	returnType?: string;
	backingDatasets?: string[];
	linkTypes?: string[];
	actions?: string[];
	functions?: string[];
	objectTypes?: string[];
	datasets?: string[];
	inputDatasets?: string[];
	outputDatasets?: string[];
	[key: string]: unknown;
};

export type ShapeRef = { id: string; kind: ResourceKind; rid: string };

export type Block = {
	id: string;
	kind: ResourceKind;
	resourceRid: string;
	name: string;
	inputs: string[];
	outputs: string[];
	signature: Record<string, string>;
	contentHash: string;
	content: PackageResource;
};

export type Manifest = {
	blocks: Block[];
	inputShapes: ShapeRef[];
	outputShapes: ShapeRef[];
	hash: string;
};

export type PackagingError = {
	code:
		| "UNKNOWN_ROOT"
		| "MISSING_DEPENDENCY"
		| "UNKNOWN_KIND"
		| "DUPLICATE_RID"
		| "NO_ROOTS";
	rid: string;
	field?: string;
	dependency?: string;
	message: string;
};

export type PackageResult =
	| { ok: true; manifest: Manifest }
	| { ok: false; errors: PackagingError[] };

export type Change = "initial" | "major" | "minor" | "patch" | "none";

const dependencyFields: Record<ResourceKind, string[]> = {
	dataset: [],
	objectType: ["backingDatasets", "linkTypes", "actions", "functions"],
	linkType: ["objectTypes"],
	action: ["objectTypes", "functions"],
	function: ["objectTypes", "datasets"],
	workshopModule: ["objectTypes", "actions", "functions"],
	pipeline: ["inputDatasets", "outputDatasets"],
	map: [],
	graph: [],
};

export const resourceKinds = Object.keys(dependencyFields) as ResourceKind[];

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const canonical = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(canonical);
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => compare(a, b))
			.map(([key, entry]) => [key, canonical(entry)]),
	);
};

export const sha256 = (value: unknown) =>
	createHash("sha256")
		.update(JSON.stringify(canonical(value)))
		.digest("hex");

const typeName = (value: unknown) =>
	typeof value === "string"
		? value
		: ((value as { type?: string } | undefined)?.type ?? "unknown");

const fieldMap = (value: unknown) => {
	if (Array.isArray(value))
		return Object.fromEntries(
			value
				.filter((entry) => typeof entry?.name === "string")
				.map((entry) => [entry.name as string, typeName(entry.type)]),
		);
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).map(([name, entry]) => [
				name,
				typeName(entry),
			]),
		);
	return {};
};

const signatureOf = (resource: PackageResource) => {
	if (resource.kind === "dataset") return fieldMap(resource.schema);
	if (resource.kind === "objectType") return fieldMap(resource.properties);
	if (resource.kind === "action") return fieldMap(resource.parameters);
	if (resource.kind === "function")
		return {
			...fieldMap(resource.parameters),
			"": resource.returnType ?? "unknown",
		};
	return {};
};

const shapeId = (resource: PackageResource) =>
	`${resource.kind}:${resource.rid}`;

const dependenciesOf = (resource: PackageResource) =>
	dependencyFields[resource.kind].flatMap((field) =>
		(Array.isArray(resource[field]) ? (resource[field] as string[]) : []).map(
			(dependency) => ({ field, dependency }),
		),
	);

export const buildManifest = (
	resources: PackageResource[],
	roots: string[],
): PackageResult => {
	const errors: PackagingError[] = [];
	const pool = new Map<string, PackageResource>();
	for (const resource of resources) {
		if (!dependencyFields[resource.kind]) {
			errors.push({
				code: "UNKNOWN_KIND",
				rid: resource.rid,
				message: `unknown resource kind ${resource.kind}`,
			});
			continue;
		}
		if (pool.has(resource.rid)) {
			errors.push({
				code: "DUPLICATE_RID",
				rid: resource.rid,
				message: `resource ${resource.rid} is listed more than once`,
			});
			continue;
		}
		pool.set(resource.rid, resource);
	}
	if (roots.length === 0)
		errors.push({
			code: "NO_ROOTS",
			rid: "",
			message: "at least one root resource is required",
		});
	for (const root of roots)
		if (!pool.has(root))
			errors.push({
				code: "UNKNOWN_ROOT",
				rid: root,
				message: `root resource ${root} was not provided`,
			});

	const visited = new Set<string>();
	const stack = [...roots].reverse();
	while (stack.length) {
		const rid = stack.pop() as string;
		const resource = pool.get(rid);
		if (!resource || visited.has(rid)) continue;
		visited.add(rid);
		if (resource.external) continue;
		for (const { field, dependency } of dependenciesOf(resource)) {
			if (!pool.has(dependency)) {
				errors.push({
					code: "MISSING_DEPENDENCY",
					rid,
					field,
					dependency,
					message: `${resource.kind} ${rid} needs ${dependency} in ${field} but it was not provided`,
				});
				continue;
			}
			stack.push(dependency);
		}
	}
	if (errors.length) return { ok: false, errors };

	const blocks: Block[] = [];
	const inputShapes: ShapeRef[] = [];
	for (const rid of visited) {
		const resource = pool.get(rid) as PackageResource;
		if (resource.external) {
			inputShapes.push({ id: shapeId(resource), kind: resource.kind, rid });
			continue;
		}
		const content = canonical(resource) as PackageResource;
		blocks.push({
			id: `block:${resource.rid}`,
			kind: resource.kind,
			resourceRid: resource.rid,
			name: resource.name ?? resource.rid,
			inputs: [
				...new Set(
					dependenciesOf(resource).map(({ dependency }) =>
						shapeId(pool.get(dependency) as PackageResource),
					),
				),
			].sort(compare),
			outputs: [shapeId(resource)],
			signature: signatureOf(resource),
			contentHash: sha256(content),
			content,
		});
	}
	blocks.sort((a, b) => compare(a.id, b.id));
	inputShapes.sort((a, b) => compare(a.id, b.id));
	const outputShapes = blocks.map(
		(block): ShapeRef => ({
			id: block.outputs[0],
			kind: block.kind,
			rid: block.resourceRid,
		}),
	);
	const hash = sha256({
		inputShapes,
		blocks: blocks.map(({ content, ...block }) => block),
	});
	return { ok: true, manifest: { blocks, inputShapes, outputShapes, hash } };
};

export const classifyChange = (
	previous: Manifest | undefined,
	next: Manifest,
): Change => {
	if (!previous) return "initial";
	if (previous.hash === next.hash) return "none";
	const before = new Map(previous.blocks.map((block) => [block.id, block]));
	const previousInputs = new Set(previous.inputShapes.map((shape) => shape.id));
	const nextInputs = new Set(next.inputShapes.map((shape) => shape.id));
	let additive = false;
	for (const id of nextInputs) if (!previousInputs.has(id)) return "major";
	for (const id of previousInputs) if (!nextInputs.has(id)) additive = true;
	const after = new Set(next.blocks.map((block) => block.id));
	for (const id of before.keys()) if (!after.has(id)) return "major";
	for (const block of next.blocks) {
		const old = before.get(block.id);
		if (!old) {
			additive = true;
			continue;
		}
		for (const [field, type] of Object.entries(old.signature))
			if (block.signature[field] !== type) return "major";
		for (const input of block.inputs)
			if (!old.inputs.includes(input)) additive = true;
		for (const field of Object.keys(block.signature))
			if (!(field in old.signature)) additive = true;
	}
	return additive ? "minor" : "patch";
};

export const bumpVersion = (
	previousVersion: string | undefined,
	change: Change,
) => {
	if (change === "initial" || !previousVersion) return "1.0.0";
	if (change === "none") return previousVersion;
	const [major, minor, patch] = previousVersion.split(".").map(Number);
	if (change === "major") return `${major + 1}.0.0`;
	if (change === "minor") return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
};
