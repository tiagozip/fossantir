import { kvGet, kvSet, pg, transaction } from "../db";
import { authorize } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { buildManifest, type PackageResource, type Manifest, sha256 } from "../lib/marketplace-package";
import { byRid, schemas } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

export type Version = {
	id: string;
	blockSetId: string;
	marketplaceRid: string;
	status: "idle" | "finalized" | "aborted";
	metadata: Record<string, unknown>;
	specs: Record<string, unknown>;
	apis: unknown;
	documentation: unknown;
	changelog: unknown;
	shapes: Record<string, unknown>;
	inputAbout: Record<string, unknown>;
	inputMetadata: Record<string, unknown>;
	attachments: Record<string, { bytes: string; filename: string; mimeType: string }>;
	createdAt: string;
	updatedAt?: string;
	isHotfix?: boolean;
	createdBy?: string;
	groupRid?: string;
	isListable?: boolean;
	finalizedAt?: string;
	startingVersionId?: string;
	manifest?: Manifest;
	recommendations?: Record<string, Record<string, unknown>>;
};

export type State = {
	products: Record<string, { metadata: Record<string, unknown>; deprecated: boolean }>;
	versions: Record<string, Version>;
};

const emptyState = (): State => ({ products: {}, versions: {} });
export const loadBlockSets = async () => {
	const state = (await kvGet<State>("block-set-service", "state")) ?? emptyState();
	const packaged = await kvGet<Array<{ id: string; name: string; marketplaceRid: string; versions: Array<{ versionId: string; version: string; createdAt: string; manifest: Manifest }> }>>("marketplace-packaging", "products");
	for (const product of packaged ?? []) {
		if (!own(state.products, product.id)) state.products = { ...state.products, [product.id]: { metadata: { name: product.name }, deprecated: false } };
		for (const published of product.versions) {
			if (state.versions[published.versionId]) continue;
			state.versions[published.versionId] = {
				id: published.versionId, blockSetId: product.id, marketplaceRid: product.marketplaceRid,
				status: "finalized", metadata: { version: published.version }, specs: { blocks: Object.fromEntries(published.manifest.blocks.map((block) => [block.id, block])) },
				apis: null, documentation: {}, changelog: {}, shapes: { inputShapes: Object.fromEntries(published.manifest.inputShapes.map((shape) => [shape.id, shape])), outputShapes: Object.fromEntries(published.manifest.outputShapes.map((shape) => [shape.id, shape])) }, inputAbout: {}, inputMetadata: {}, attachments: {}, createdAt: published.createdAt, manifest: published.manifest,
			};
		}
	}
	return state;
};
const save = (state: State) => kvSet("block-set-service", "state", state);
const decode = (value: string) => {
	try { return decodeURIComponent(value); } catch { return value; }
};
const own = <T>(record: Record<string, T>, key: string) => Object.hasOwn(record, key) ? record[key] : undefined;
const object = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
const values = (value: unknown) =>
	Array.isArray(value) ? value : Object.values(object(value));
export const pendingShapes = (version: Version) => ({
	inputShapes: Object.fromEntries([...new Set([...Object.keys(object(version.shapes.inputShapes)), ...Object.keys(version.inputMetadata), ...Object.keys(version.inputAbout)])].map((id) => {
		const shape = object(object(version.shapes.inputShapes)[id]);
		const apiName = object(object(object(version.apis).generate).inputOverrides)[id];
		return [id, { ...shape, metadata: { ...object(shape.metadata), ...object(version.inputMetadata[id]), about: version.inputAbout[id] ?? object(shape.metadata).about, ...(apiName === undefined ? {} : { apiName }) } }];
	})), 
	outputShapes: object(version.shapes.outputShapes),
	inputGroups: object(version.shapes.inputGroups),
	shapeDependencies: version.shapes.shapeDependencies ?? [],
});
const draftShape = (value: unknown) => {
	const shape = object(value);
	const { shape: definition, resolvedShape, producedByBlockType } = shape;
	return { ...shape, isOptional: shape.isOptional === true, shapes: definition ? [{ shape: definition, resolvedShape, producedByBlockType }] : [] };
};
export const publishedShapes = (version: Version) => {
	const shapes = pendingShapes(version);
	const strip = (entries: Record<string, unknown>) => Object.fromEntries(Object.entries(entries).map(([id, shape]) => {
		const { resolvedShape: _resolvedShape, ...rest } = object(shape);
		return [id, rest];
	}));
	return { ...shapes, inputShapes: strip(shapes.inputShapes), outputShapes: strip(shapes.outputShapes) };
};
const draftShapes = (version: Version) => {
	const shapes = pendingShapes(version);
	const wrap = (entries: Record<string, unknown>) => Object.fromEntries(Object.entries(entries).map(([id, shape]) => [id, draftShape(shape)]));
	return { ...shapes, inputShapes: wrap(shapes.inputShapes), outputShapes: wrap(shapes.outputShapes) };
};
const error = (name: string) =>
	json(
		{ errorName: name, errorCode: "NOT_FOUND", parameters: {}, errorInstanceId: crypto.randomUUID() },
		{ status: 404 },
	);
const owns = (version: Version) => currentUser().isAdmin || !version.createdBy || version.createdBy === currentUser().id;
const visible = (version: Version | undefined) => (version && (version.status === "finalized" || owns(version)) ? version : undefined);
const ownsProduct = (state: State, blockSetId: string) => currentUser().isAdmin || Object.values(state.versions).some((version) => version.blockSetId === blockSetId && version.createdBy === currentUser().id);
const versionOf = (state: State, id: string) => visible(own(state.versions, decode(id)));
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "BlockSetService:PermissionDenied", parameters: {}, errorInstanceId: crypto.randomUUID() }, { status: 403 });
const conflict = (version: Pick<Version, "id">) => json({ errorCode: "CONFLICT", parameters: { blockSetVersionId: version.id } }, 409);
const metadataIds = (body: unknown) => {
	const input = object(body);
	const candidate = Array.isArray(body) ? body : input.blockSetVersionIds ?? input.versionIds ?? input.ids ?? input.requests;
	return values(candidate).map((entry) =>
		typeof entry === "string"
			? entry
			: String(object(entry).blockSetVersionId ?? object(entry).id ?? ""),
	).filter(Boolean);
};
const metadataValues = (body: unknown) => Object.fromEntries(Object.entries(object(body)).map(([key, value]) => {
	const update = object(value);
	return [key, update.type === "set" && "set" in update ? update.set : value];
}));
const touch = (version: Version) => {
	version.updatedAt = new Date().toISOString();
};
const mergeMetadata = (version: Version, body: unknown) => {
	version.metadata = { ...version.metadata, ...metadataValues(body) };
	touch(version);
};
type Semver = { major: number; minor: number; patch: number };
const parseSemver = (value: unknown): Semver | undefined => {
	const parts = typeof value === "string" ? value.match(/^(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number) : [object(value).major, object(value).minor, object(value).patch];
	if (!parts?.every((part): part is number => Number.isSafeInteger(part) && Number(part) >= 0)) return undefined;
	return { major: parts[0], minor: parts[1], patch: parts[2] };
};
const formatSemver = ({ major, minor, patch }: Semver) => `${major}.${minor}.${patch}`;
const bumpSemver = ({ major, minor, patch }: Semver, increment: unknown) => {
	if (increment === "MAJOR") return { major: major + 1, minor: 0, patch: 0 };
	if (increment === "PATCH") return { major, minor, patch: patch + 1 };
	return { major, minor: minor + 1, patch: 0 };
};
const releaseVersion = (state: State, version: Version, override: unknown) => {
	if (override != null) {
		const semver = parseSemver(override);
		return semver ? formatSemver(semver) : String(override);
	}
	const starting = version.startingVersionId ? own(state.versions, version.startingVersionId)?.metadata.version : undefined;
	const current = version.metadata.version;
	if (current != null && current !== starting) return String(current);
	const previous = starting == null ? { major: 0, minor: 0, patch: 0 } : parseSemver(starting);
	return previous ? formatSemver(bumpSemver(previous, version.metadata.versionIncrement ?? (version.isHotfix ? "PATCH" : "MINOR"))) : String(starting);
};
const semverTaken = (state: State, version: Version, name: string) => Object.values(state.versions).some((other) => other.id !== version.id && other.blockSetId === version.blockSetId && other.status === "finalized" && other.metadata.version === name);
export const versionDetails = (state: State, version: Version) => {
	const { deprecated: marked, ...metadata } = version.metadata;
	const product = own(state.products, version.blockSetId);
	const deprecated = typeof marked === "boolean" ? marked : product?.deprecated ?? false;
	const { PRODUCT_STATUS: _status, ...tags } = object(metadata.tagsV2);
	return {
		about: { fallbackTitle: String(product?.metadata.name ?? ""), fallbackDescription: "", localizedTitle: {}, localizedDescription: {}, ...object(metadata.about) },
		tagsV2: { ...tags, ...(deprecated ? { PRODUCT_STATUS: ["deprecated"] } : {}) },
		typedTags: Array.isArray(metadata.typedTags) ? metadata.typedTags : [],
		creationTimestamp: version.createdAt,
	};
};
const pendingMetadata = (state: State, version: Version) => ({
	createdByUser: version.createdBy,
	startingVersionId: version.startingVersionId,
	startingVersionSemver: version.startingVersionId ? parseSemver(own(state.versions, version.startingVersionId)?.metadata.version) : undefined,
	draftGroupRid: version.groupRid,
	isHotfix: version.isHotfix ?? false,
	generateApiNames: { enabled: object(version.apis).type === "generate" },
	lastUpdatedTimestamp: version.updatedAt ?? version.finalizedAt ?? version.createdAt,
	...version.metadata,
	...versionDetails(state, version),
	id: version.blockSetId,
});
const attachmentOf = (version: Version, id: unknown) => {
	const attachment = typeof id === "string" ? own(version.attachments, id) : undefined;
	if (!attachment) return undefined;
	const { filename, mimeType } = attachment;
	return { id, filename, mimeType, path: `/marketplace/api/block-sets/${encodeURIComponent(version.marketplaceRid)}/version/${encodeURIComponent(version.id)}/attachments/${id}` };
};
export const documentationOf = (version: Version) => {
	const { removeThumbnail, thumbnail, ...documentation } = object(version.documentation);
	const found = removeThumbnail === true ? undefined : attachmentOf(version, thumbnail ?? version.metadata.thumbnailAttachmentId);
	return {
		...documentation,
		attachments: (Array.isArray(documentation.attachments) ? documentation.attachments : []).flatMap((id) => attachmentOf(version, id) ?? []),
		...(found ? { thumbnail: found } : {}),
	};
};
const blocksOf = (version: Version) => Object.fromEntries(Object.entries(object(version.specs.blocks)).map(([id, block]) => [id, { blockId: id, blockVersionId: id, ...object(block) }]));
const productVisible = (state: State, blockSetId: string) => ownsProduct(state, blockSetId) || Object.values(state.versions).some((version) => version.blockSetId === blockSetId && version.status === "finalized");
const readable = async (rid: string) => byRid(rid) !== undefined && (await authorize(rid)).allowed;
const datasetShape = (rid: string) => {
	const dataset = byRid(rid);
	return {
		producedByBlockType: "STATIC_DATASET",
		shape: { type: "tabularDatasource", tabularDatasource: {
			type: "DATASET",
			about: { fallbackTitle: dataset?.name ?? rid, fallbackDescription: "", localizedTitle: {}, localizedDescription: {} },
			schema: { fieldSchemaList: schemas.find((schema) => schema.datasetRid === rid && schema.branchId === "master")?.fields ?? [] },
		} },
		resolvedShape: { type: "tabularDatasource", tabularDatasource: { datasourceLocator: { type: "dataset", dataset: { rid, branch: "master" } } } },
	};
};
const resolveOutputs = async (version: Version) => {
	const resolved = await Promise.all(values(version.specs.outputSpecs).map(async (spec, index) => {
		const rid = object(spec).rid;
		if (typeof rid !== "string" || byRid(rid)?.type !== "dataset" || !(await readable(rid))) return [];
		return [[shapeKey(spec, index), datasetShape(rid)]];
	}));
	version.shapes = { ...version.shapes, outputShapes: { ...object(version.shapes.outputShapes), ...Object.fromEntries(resolved.flat()) } };
};
const outputSpecResult = async (spec: unknown) => {
	const rid = object(spec).rid;
	if (typeof rid !== "string" || (byRid(rid)?.type === "dataset" && (await readable(rid)))) return { type: "success", success: {} };
	if (!rid.startsWith("ri.foundry.main.dataset.")) return { type: "unsupported", unsupported: {} };
	return { type: "error", error: { errors: { type: "insufficientPermissions", insufficientPermissions: {} } } };
};
const outputSpecResults = (version: Version) => Promise.all(values(version.specs.outputSpecs).map(async (spec) => ({
	specsAndProvenance: [{ outputSpec: spec, provenance: [{ type: "explicit", explicit: {} }] }],
	result: await outputSpecResult(spec),
})));
const shapeKey = (value: unknown, index: number) => {
	const { id, rid } = object(value);
	return String(id ?? (typeof rid === "string" ? `shape-${sha256(rid).slice(0, 32)}` : index));
};
const shapeMap = (input: unknown) => Array.isArray(input)
	? Object.fromEntries(input.map((shape, index) => [shapeKey(shape, index), shape]))
	: object(input);
const versionOrder = (a: Version, b: Version) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
const nextCreatedAt = (state: State, blockSetId: string) => {
	const previous = Object.values(state.versions).filter((version) => version.blockSetId === blockSetId).reduce((latest, version) => Math.max(latest, Date.parse(version.createdAt) || 0), 0);
	return new Date(Math.max(Date.now(), previous + 1)).toISOString();
};
const page = <T>(items: T[], url: URL) => {
	const offset = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
	const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get("limit")) || 100));
	return { values: items.slice(offset, offset + limit), nextPageToken: offset + limit < items.length ? String(offset + limit) : null };
};
const changes = (before: unknown, after: unknown) => {
	const old = object(before);
	const current = object(after);
	return {
		added: Object.keys(current).filter((key) => !(key in old)),
		removed: Object.keys(old).filter((key) => !(key in current)),
		modified: Object.keys(current).filter((key) => key in old && JSON.stringify(current[key]) !== JSON.stringify(old[key])),
	};
};
const validationErrors = (version: Version) => {
	if (version.status === "aborted") return [{ type: "aborted" }];
	const outputSpecs = values(version.specs.outputSpecs);
	const ids = outputSpecs.map(shapeKey);
	return ids.filter((id, index) => ids.indexOf(id) !== index).map((shapeId) => ({ errorLevel: "ERROR", error: { type: "duplicateOutputShapes", duplicateOutputShapes: { shapeId } } }));
};
const versionStatus = async (version: Version) => ({
	status: { type: version.status, [version.status]: version.status === "idle" ? { outputSpecResults: await outputSpecResults(version), validationErrors: validationErrors(version), hasPendingOperations: false } : {} },
	updatedAt: version.finalizedAt ?? version.updatedAt ?? version.createdAt,
});
const newVersion = async (state: State, marketplaceRid: string, input: Record<string, unknown>) => {
	const startingId = object(input.startingVersion).startingVersion;
	const source = typeof startingId === "string" ? own(state.versions, startingId) : undefined;
	if (startingId != null && (!source || source.marketplaceRid !== marketplaceRid || source.status !== "finalized")) return undefined;
	const blockSetId = source?.blockSetId ?? String(input.blockSetId ?? `product-${crypto.randomUUID()}`);
	if ((own(state.products, blockSetId) || Object.values(state.versions).some((version) => version.blockSetId === blockSetId)) && !ownsProduct(state, blockSetId)) return "denied";
	const id = `version-${crypto.randomUUID()}`;
	if (!own(state.products, blockSetId)) state.products = { ...state.products, [blockSetId]: { metadata: {}, deprecated: false } };
	const version: Version = {
		id, blockSetId, marketplaceRid, status: "idle", metadata: { ...(source?.metadata ?? {}), ...metadataValues(input.metadata) }, specs: structuredClone(source?.specs ?? {}), apis: structuredClone(source?.apis ?? null), documentation: structuredClone(source?.documentation ?? { attachments: [], freeForm: { type: "markdown", markdown: "" } }), changelog: structuredClone(source?.changelog ?? { changelog: { type: "markdown", markdown: "" } }), shapes: structuredClone(source?.shapes ?? { inputShapes: {}, outputShapes: {} }), inputAbout: structuredClone(source?.inputAbout ?? {}), inputMetadata: structuredClone(source?.inputMetadata ?? {}), attachments: structuredClone(source?.attachments ?? {}), recommendations: structuredClone(source?.recommendations ?? {}), createdAt: nextCreatedAt(state, blockSetId), createdBy: currentUser().id, groupRid: typeof input.draftGroupRid === "string" ? input.draftGroupRid : undefined, isListable: input.isListable !== false, isHotfix: input.isHotfix === true, startingVersionId: source?.id, manifest: source?.manifest,
	};
	if (object(input.startingVersion).shouldRefresh === true) await resolveOutputs(version);
	state.versions[id] = version;
	return { blockSetVersionId: id, blockSetId };
};

const svc: Service = {
	name: "block-sets",
	prefix: "/marketplace/api",
	handle: ({ path, method, body, req, url }: Ctx) => {
		const rest = path.slice("/marketplace/api".length);
		if (!rest.startsWith("/block-sets/") && !rest.startsWith("/recommendations-v2/")) return undefined;
		return transaction(async () => {
		await pg`select pg_advisory_xact_lock(7126109)`;
		const state = await loadBlockSets();
		let match: RegExpMatchArray | null;

		match = rest.match(/^\/recommendations-v2\/pending\/([^/]+)\/manual-recommendations\/([^/]+)$/);
		if (match && (method === "POST" || method === "DELETE")) {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			if (version.status !== "idle") return conflict(version);
			const upstream = decode(match[2]);
			if (!Object.values(state.versions).some((v) => v.blockSetId === upstream && v.marketplaceRid === version.marketplaceRid)) return error("BlockSetService:BlockSetNotFound");
			version.recommendations ??= {};
			if (method === "DELETE") delete version.recommendations[upstream];
			else {
				const configuration = object(await body());
				version.recommendations = { ...version.recommendations, [upstream]: { ...own(version.recommendations, upstream), upstreamBlockSet: upstream, targetBlockSet: version.blockSetId, targetBlockSetVersion: version.id, source: { type: "ownedPending", ownedPending: {} }, manualConfiguration: configuration, mappings: Array.isArray(configuration.mappings) ? configuration.mappings : [], upstreamVersionCompatability: object(configuration.upstreamVersionCompatability) } };
			}
			await save(state);
			return json({});
		}
		if (rest === "/recommendations-v2/update-metadata" && method === "POST") {
			const input = object(await body());
			const version = versionOf(state, String(input.targetBlockSetVersion ?? ""));
			if (!version || version.marketplaceRid !== input.targetMarketplaceRid) return error("BlockSetService:VersionNotFound");
			if (version.status !== "idle") return conflict(version);
			const upstream = String(input.upstreamBlockSet ?? "");
			const recommendation = own(version.recommendations ?? {}, upstream);
			if (!recommendation) return error("BlockSetService:BlockSetNotFound");
			recommendation.displayMetadata = input.displayMetadata;
			recommendation.mavenProductDependencyRequirement = input.mavenProductDependencyRequirement;
			await save(state);
			return json({});
		}
		match = rest.match(/^\/recommendations-v2\/(?:((?:pending|finalized|downstream))\/)?([^/]+)\/([^/]+)(?:\/fulfilled-by\/([^/]+))?$/);
		if (match && method === "GET") {
			const version = versionOf(state, match[3]);
			if (!version || version.marketplaceRid !== decode(match[2])) return error("BlockSetService:VersionNotFound");
			if (match[1] === "pending" && version.status !== "idle") return conflict(version);
			if (match[1] === "finalized" && version.status !== "finalized") return conflict(version);
			const upstream = match[4] ? versionOf(state, match[4]) : undefined;
			const recommendations = match[1] === "downstream"
				? Object.values(state.versions).filter((v) => v.marketplaceRid === version.marketplaceRid && v.status === "finalized").flatMap((v) => Object.values(v.recommendations ?? {}).filter((r) => r.upstreamBlockSet === version.blockSetId).map((r) => ({ ...r, targetBlockSetVersion: v.id })))
				: Object.values(version.recommendations ?? {}).filter((r) => !match[4] || (upstream?.marketplaceRid === version.marketplaceRid && upstream.blockSetId === r.upstreamBlockSet)).map((r) => ({ ...r, targetBlockSetVersion: version.id }));
			return json(match[1] === "pending" ? { recommendationStatus: { type: "complete", complete: recommendations } } : { recommendations });
		}

		match = rest.match(/^\/block-sets\/([^/]+)\/(deprecate|undeprecate)$/);
		if (match && method === "POST") {
			const id = decode(match[1]);
			const product = own(state.products, id);
			if (!product) return error("BlockSetService:BlockSetNotFound");
			if (!ownsProduct(state, id)) return denied();
			const source = Object.values(state.versions).filter((version) => version.blockSetId === id && version.status === "finalized").sort(versionOrder).at(-1);
			if (!source) return conflict({ id });
			product.deprecated = match[2] === "deprecate";
			const newBlockSetVersionId = `version-${crypto.randomUUID()}`;
			const now = nextCreatedAt(state, id);
			state.versions[newBlockSetVersionId] = {
				...structuredClone(source),
				id: newBlockSetVersionId,
				metadata: { ...source.metadata, deprecated: product.deprecated },
				startingVersionId: source.id,
				createdAt: now,
				finalizedAt: now,
				createdBy: currentUser().id,
			};
			await save(state);
			return json({ newBlockSetVersionId, blockSetId: id, deprecated: product.deprecated });
		}
		match = rest.match(/^\/block-sets\/([^/]+)\/metadata$/);
		if (match) {
			const id = decode(match[1]);
			const product = own(state.products, id);
			if (!product || !productVisible(state, id)) return error("BlockSetService:BlockSetNotFound");
			if (method === "GET") return json({ ...product.metadata, deprecated: product.deprecated });
			if (method === "PUT") {
				if (!ownsProduct(state, id)) return denied();
				product.metadata = { ...product.metadata, ...object(await body()) };
				await save(state);
				return json(product.metadata);
			}
		}

		match = rest.match(/^\/block-sets\/v2\/([^/]+)\/version$/);
		if (match && method === "POST") {
			const input = object(await body());
			const created = await newVersion(state, decode(match[1]), input);
			if (created === "denied") return denied();
			if (!created) return error("BlockSetService:VersionNotFound");
			await save(state);
			return json(created);
		}
		match = rest.match(/^\/block-sets\/v2\/([^/]+)\/versions\/bulk$/);
		if (match && method === "POST") {
			const input = await body();
			const responses = [];
			for (const request of values(object(input).requests ?? input)) {
				const created = await newVersion(state, decode(match[1]), object(request));
				if (created === "denied") return denied();
				if (!created) return error("BlockSetService:VersionNotFound");
				responses.push(created);
			}
			await save(state);
			return json({ responses });
		}

		match = rest.match(/^\/block-sets\/v2\/pending\/list$/);
		if (match && method === "GET") {
			const marketplaceRid = url.searchParams.get("marketplaceRid");
			const blockSetId = url.searchParams.get("blockSetId");
			const ownOnly = url.searchParams.get("createdByCurrentUser") === "true";
			const group = url.searchParams.get("groupFilter");
			const versions = Object.values(state.versions).filter((v) => v.status === "idle" && owns(v) && v.isListable !== false && (!marketplaceRid || v.marketplaceRid === marketplaceRid) && (!blockSetId || v.blockSetId === blockSetId) && (!ownOnly || v.createdBy === currentUser().id) && (!group || v.groupRid === group)).sort(versionOrder);
			return json(page(versions.map((v) => ({ blockSetVersionId: v.id, blockSetId: v.blockSetId, marketplaceRid: v.marketplaceRid, createdAt: v.createdAt })), url));
		}
		match = rest.match(/^\/block-sets\/([^/]+)\/([^/]+)\/v2$/);
		if (match && method === "GET") {
			const versions = Object.values(state.versions).filter((v) => v.marketplaceRid === decode(match[1]) && v.blockSetId === decode(match[2]) && v.status === "finalized").sort(versionOrder);
			const result = page(versions.map((v) => ({ versionId: v.id, versionName: String(v.metadata.version ?? v.id), status: v.status })), url);
			return json({ versions: result.values, nextPageToken: result.nextPageToken });
		}
		match = rest.match(/^\/block-sets\/([^/]+)\/list$/);
		if (match && method === "POST") {
			const filter = object(await body());
			const query = String(filter.query ?? filter.searchQuery ?? "").toLowerCase();
			const ids = new Set(Object.values(state.versions).filter((v) => v.marketplaceRid === decode(match[1]) && visible(v)).map((v) => v.blockSetId));
			const result = [...ids].sort().filter((id) => !query || JSON.stringify(state.products[id]).toLowerCase().includes(query) || id.toLowerCase().includes(query));
			return json(page(result.map((id) => ({ id, metadata: state.products[id]?.metadata ?? {}, deprecated: state.products[id]?.deprecated ?? false })), url));
		}

		match = rest.match(/^\/block-sets\/v[23]\/pending\/version\/([^/]+)\/(metadata|specs|apis)$/);
		if (match) {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			const field = match[2];
			if (method === "GET" && field === "metadata") return json({ metadata: pendingMetadata(state, version) });
			if (method === "PUT") {
				if (version.status !== "idle") return conflict(version);
				const input = await body();
				if (field === "metadata") mergeMetadata(version, input);
				if (field === "specs") {
					version.specs = { ...version.specs, ...object(input) };
					const specs = object(input);
					version.shapes = { ...version.shapes, inputShapes: shapeMap(specs.inputShapes ?? version.shapes.inputShapes), outputShapes: shapeMap(specs.outputSpecs ?? version.shapes.outputShapes) };
					await resolveOutputs(version);
					touch(version);
				}
				if (field === "apis") { version.apis = input; touch(version); }
				await save(state);
				return json(field === "metadata" ? version.metadata : field === "specs" ? version.specs : version.apis);
			}
		}
		if (rest === "/block-sets/v3/pending/versions/metadata/batchUpdate" && method === "POST") {
			const input = await body();
			const updates = object(object(input).updates ?? input);
			const updated = [];
			for (const [id, update] of Object.entries(updates)) {
				const version = visible(own(state.versions, id));
				if (!version) return error("BlockSetService:VersionNotFound");
				if (version.status !== "idle") return conflict(version);
				mergeMetadata(version, update);
				updated.push(id);
			}
			await save(state);
			return json({ updated });
		}
		match = rest.match(/^\/block-sets\/v2\/pending\/version\/metadata\/batchGet$/);
		if (match && method === "POST") {
			const metadata = Object.fromEntries(metadataIds(await body()).flatMap((id) => {
				const version = visible(own(state.versions, id));
				return version?.status === "idle" ? [[id, pendingMetadata(state, version)]] : [];
			}));
			return json({ metadata, responses: metadata });
		}

		match = rest.match(/^\/block-sets\/pending\/version\/([^/]+)\/input\/([^/]+)\/(about|metadata)$/);
		if (match && method === "PUT") {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			if (version.status !== "idle") return conflict(version);
			const field = match[3] === "about" ? "inputAbout" : "inputMetadata";
			const id = decode(match[2]);
			version[field] = { ...version[field], [id]: { ...object(own(version[field], id)), ...object(await body()) } };
			touch(version);
			await save(state);
			return json(version[field][id]);
		}
		match = rest.match(/^\/block-sets\/pending\/version\/([^/]+)\/input\/metadata\/batchUpdate$/);
		if (match && method === "PUT") {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			const input = await body();
			if (version.status !== "idle") return conflict(version);
			const updates = Object.entries(object(object(input).updates ?? input));
			version.inputMetadata = { ...version.inputMetadata, ...Object.fromEntries(updates.map(([id, update]) => [id, { ...object(own(version.inputMetadata, id)), ...object(update) }])) };
			touch(version);
			await save(state);
			return json({ updated: updates.map(([id]) => id) });
		}

		match = rest.match(/^\/block-sets\/v2\/pending\/version\/([^/]+)\/(acknowledgements|blocks|diff|diff\/summary|shapes\/roots|finalize)$/);
		if (match) {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			if (match[2] === "finalize" && method === "POST") {
				if (version.status !== "idle") return conflict(version);
				const input = object(await body());
				const errors = validationErrors(version);
				if (errors.length) return json({ errors, valid: false }, { status: 400 });
				const release = releaseVersion(state, version, input.semverOverride);
				if (semverTaken(state, version, release)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BlockSetService:SemverConflict", errorInstanceId: crypto.randomUUID(), parameters: { version: release }, errors: [{ errorLevel: "ERROR", error: { type: "semverConflict", semverConflict: {} } }], valid: false }, { status: 400 });
				version.status = "finalized";
				version.finalizedAt = new Date().toISOString();
				version.metadata.version = release;
				await save(state);
				return json({ blockSetVersionId: version.id, status: { type: "finalized", finalized: {} } });
			}
			if (method !== "GET") return undefined;
			if (match[2] === "acknowledgements") return json({ acknowledgements: Object.keys(version.inputMetadata) });
			if (match[2] === "blocks") return json({ blocks: blocksOf(version) });
			if (match[2] === "shapes/roots") return json({ rootShapes: object(version.shapes.outputShapes) });
			const previous = version.startingVersionId ? state.versions[version.startingVersionId] : undefined;
			const diff = changes({ ...previous?.metadata, ...previous?.specs }, { ...version.metadata, ...version.specs });
			return match[2] === "diff/summary" ? json({ added: diff.added.length, removed: diff.removed.length, modified: diff.modified.length }) : json({ ...diff, metadata: version.metadata, specs: version.specs });
		}
		match = rest.match(/^\/block-sets\/(?:v2\/)?pending\/version\/([^/]+)\/shapes$/);
		if (match && method === "GET") {
			const version = versionOf(state, match[1]);
			return version ? json(draftShapes(version)) : error("BlockSetService:VersionNotFound");
		}

		match = rest.match(/^\/block-sets\/([^/]+)\/version\/([^/]+)\/(abort|attachments|changelog|documentation|shapes)$/);
		if (match) {
			const version = versionOf(state, match[2]);
			if (!version || version.marketplaceRid !== decode(match[1])) return error("BlockSetService:VersionNotFound");
			const action = match[3];
			if (method !== "GET" && !owns(version)) return denied();
			if (action === "abort" && method === "POST") {
				if (version.status !== "idle") return conflict(version);
				version.status = "aborted";
				await save(state);
				return json({ status: { type: "aborted", aborted: {} } });
			}
			if (action === "attachments" && method === "POST") {
				const mimeType = url.searchParams.get("mimeType") ?? "application/octet-stream";
				if (!/^[\x20-\x7e]+$/.test(mimeType)) return json({ errorCode: "INVALID_ARGUMENT", parameters: { mimeType } }, 400);
				const bytes = new Uint8Array(await req.arrayBuffer());
				const id = `attachment-${crypto.randomUUID()}`;
				version.attachments[id] = { bytes: Buffer.from(bytes).toString("base64"), filename: url.searchParams.get("filename") ?? id, mimeType };
				if (url.searchParams.get("isThumbnail") === "true") version.metadata.thumbnailAttachmentId = id;
				await save(state);
				return json({ attachmentId: id, ...attachmentOf(version, id) });
			}
			if (action === "shapes" && method === "GET") return json(publishedShapes(version));
			if (action === "documentation" && method === "GET") return json(documentationOf(version));
			if (action === "changelog" && method === "GET") return json(version.changelog);
			if ((action === "changelog" || action === "documentation") && method === "PUT") {
				version[action] = await body();
				touch(version);
				if (action === "documentation" && object(version.documentation).removeThumbnail === true) delete version.metadata.thumbnailAttachmentId;
				await save(state);
				return json(action === "documentation" ? documentationOf(version) : version.changelog);
			}
		}
		match = rest.match(/^\/block-sets\/([^/]+)\/version\/([^/]+)\/attachments\/([^/]+)(?:\/use-cookie-auth)?$/);
		if (match && method === "GET") {
			const version = versionOf(state, match[2]);
			const attachment = version ? own(version.attachments, decode(match[3])) : undefined;
			if (!attachment || version?.marketplaceRid !== decode(match[1])) return error("BlockSetService:AttachmentNotFound");
			return new Response(Buffer.from(attachment.bytes, "base64"), { headers: { "content-type": attachment.mimeType, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, "x-content-type-options": "nosniff" } });
		}
		match = rest.match(/^\/block-sets\/([^/]+)\/version\/([^/]+)$/);
		if (match && method === "GET") {
			const version = versionOf(state, match[2]);
			return version && version.marketplaceRid === decode(match[1]) ? json({ blockSet: { ...version.metadata, ...versionDetails(state, version), id: version.blockSetId, versionId: version.id, version: String(version.metadata.version ?? version.id), metadata: state.products[version.blockSetId]?.metadata ?? {}, blocks: blocksOf(version) }, versionId: version.id }) : error("BlockSetService:VersionNotFound");
		}

		match = rest.match(/^\/block-sets\/v[23]\/version\/([^/]+)\/(specs|status|validate)$/);
		if (match && method === "GET") {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			if (match[2] === "specs") return json({ outputSpecs: [], discoverySpecs: [], ...version.specs });
			if (match[2] === "validate") { const errors = validationErrors(version); return json({ valid: errors.length === 0, errors }); }
			const status = await versionStatus(version);
			return rest.startsWith("/block-sets/v2/") ? json(status.status) : json(status);
		}
		match = rest.match(/^\/block-sets\/v3\/version\/status\/batchGet$/);
		if (match && method === "POST") {
			const statuses = await Promise.all(metadataIds(await body()).map(async (id) => {
				const version = visible(own(state.versions, id));
				return version ? [[id, await versionStatus(version)]] : [];
			}));
			return json({ statuses: Object.fromEntries(statuses.flat()) });
		}
		match = rest.match(/^\/block-sets\/version\/([^/]+)\/(granular-statistics(?:-v3)?|preview-discovery)$/);
		if (match) {
			const version = versionOf(state, match[1]);
			if (!version) return error("BlockSetService:VersionNotFound");
			const inputs = Object.keys(pendingShapes(version).inputShapes).length;
			const outputs = Object.keys(object(version.shapes.outputShapes)).length;
			const blocks = Object.keys(object(version.specs.blocks)).length;
			if (match[2] === "preview-discovery" && method === "POST") {
				const request = object(await body());
				const resources = (Array.isArray(request.resources) ? request.resources : version.manifest?.blocks.map((block) => block.content) ?? []).filter((entry): entry is PackageResource => typeof object(entry).rid === "string" && typeof object(entry).kind === "string");
				const roots = values(request.roots ?? request.discoverySpecs ?? version.specs.discoverySpecs ?? version.manifest?.outputShapes).flatMap((entry) => {
					const rid = typeof entry === "string" ? entry : object(entry).rid;
					return typeof rid === "string" ? [rid] : [];
				});
				const discovered = buildManifest(resources, roots);
				return json(discovered.ok ? { manifest: discovered.manifest } : { errors: discovered.errors });
			}
			if (method === "GET") return json({ blockCount: blocks, inputShapeCount: inputs, outputShapeCount: outputs, attachmentCount: Object.keys(version.attachments).length });
		}
		return undefined;
		});
	},
};

export default svc;
