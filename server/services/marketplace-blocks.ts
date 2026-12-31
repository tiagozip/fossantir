import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { buildManifest, type PackageResource, sha256 } from "../lib/marketplace-package";
import { byRid, childrenOf, schemaOf } from "../lib/store";
import { json, type Service } from "../router";

type Document = Record<string, unknown>;
type Version = {
	blockId: string;
	blockVersionId: string;
	blockVersion: number;
	block: Document;
	resolvedInputs: unknown;
	resolvedOutputs: unknown;
	packagingRequest: Document;
	createdBy: string;
	createdAt: string;
	status: "PENDING" | "COMMITTED" | "ABORTED" | "FAILED";
	failure?: unknown;
};

const namespace = "marketplace-block-versions";
const getVersion = (id: string) => kvGet<Version>(namespace, `version:${id}`);
const getIds = async (id: string) => (await kvGet<string[]>(namespace, `block:${id}`)) ?? [];
const notFound = () => conjureErrorResponse("NOT_FOUND");
const document = (value: unknown): Document | undefined =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Document) : undefined;

const shapes = (request: Document) => {
	const resources = request.resources as PackageResource[] | undefined;
	const roots = request.roots as string[] | undefined;
	if (Array.isArray(resources) && Array.isArray(roots)) {
		const result = buildManifest(resources, roots);
		return result.ok
			? { inputShapes: result.manifest.inputShapes, outputShapes: result.manifest.outputShapes, blocks: result.manifest.blocks }
			: { errors: result.errors };
	}
	const block = document(request.block) ?? request;
	const inputs = Array.isArray(block.inputs) ? block.inputs : [];
	const outputs = Array.isArray(block.outputs) ? block.outputs : [];
	return {
		inputShapes: inputs.map((input: unknown) => ({ id: typeof input === "string" ? input : sha256(input), value: input })),
		outputShapes: outputs.map((output: unknown) => ({ id: typeof output === "string" ? output : sha256(output), value: output })),
	};
};

const service: Service = {
	name: "marketplace-blocks",
	prefix: "/marketplace/api/blocks",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/marketplace/api/blocks".length);
		if (method === "POST" && [
			"/generate-shapes", "/generate-shapes-without-block",
			"/generate-compass-location-input-shapes", "/v2/generate-compass-location-input-shapes",
		].includes(rest)) {
			const request = document(await body());
			if (!request) return conjureErrorResponse("INVALID_ARGUMENT");
			if (rest.includes("compass-location")) {
				const rids = request.resourceRids ?? request.rids ?? (request.rid ? [request.rid] : []);
				if (!Array.isArray(rids) || !rids.every((rid): rid is string => typeof rid === "string"))
					return conjureErrorResponse("INVALID_ARGUMENT");
				const inputShapes = rids.map((rid) => {
					const resource = byRid(rid);
					return resource ? {
						id: sha256({ rid, type: resource.type, version: rest.startsWith("/v2/") ? 2 : 1 }),
						rid,
						name: resource.name,
						type: resource.type,
						childCount: childrenOf(rid).length,
						schema: schemaOf(rid)?.fields ?? [],
					} : undefined;
				});
				if (inputShapes.some((shape) => !shape)) return notFound();
				return json({ inputShapes });
			}
			const result = shapes(request);
			return result.errors
				? conjureErrorResponse("INVALID_ARGUMENT", "MarketplacePackaging:InvalidResources", { errors: result.errors })
				: json(result);
		}
		const versionMatch = rest.match(/^\/versions\/([^/]+)(?:\/(abort|commit-data|data-upload-failed|owned|pending))?$/);
		if (versionMatch) {
			const id = decodeURIComponent(versionMatch[1]);
			const action = versionMatch[2];
			if (method === "GET" && (!action || action === "owned" || action === "pending")) {
				const version = await getVersion(id);
				if (!version) return notFound();
				if (action === "pending" && version.status !== "PENDING") return notFound();
				if ((action || version.status !== "COMMITTED") && version.createdBy !== currentUser().id) return notFound();
				return json(version);
			}
			if (method === "POST" && ["abort", "commit-data", "data-upload-failed"].includes(action ?? "")) {
				const failure = action === "data-upload-failed" ? await body() : undefined;
				await migrate();
				return transaction(async () => {
					await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}:version:${id}`}))`;
					const version = await getVersion(id);
					if (!version || version.createdBy !== currentUser().id) return notFound();
					if (version.status !== "PENDING") return conjureErrorResponse("CONFLICT");
					const status = action === "abort" ? "ABORTED" : action === "commit-data" ? "COMMITTED" : "FAILED";
					const changed: Version = { ...version, status, failure };
					await kvSet(namespace, `version:${id}`, changed);
					return json(changed);
				});
			}
			return undefined;
		}
		const blockMatch = rest.match(/^\/([^/]+)(?:\/(owned|latest|latest-owned))?$/);
		if (!blockMatch) return undefined;
		const blockId = decodeURIComponent(blockMatch[1]);
		if (["generate-shapes", "generate-shapes-without-block", "generate-compass-location-input-shapes", "versions", "v2"].includes(blockId)) return undefined;
		if (method === "POST" && !blockMatch[2]) {
			const request = document(await body());
			if (!request) return conjureErrorResponse("INVALID_ARGUMENT");
			const blockVersionId = `ri.marketplace.main.block-version.${crypto.randomUUID()}`;
			const generated = shapes(request);
			if (generated.errors) return conjureErrorResponse("INVALID_ARGUMENT", "MarketplacePackaging:InvalidResources", { errors: generated.errors });
			await migrate();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}:block:${blockId}`}))`;
				const ids = await getIds(blockId);
				const initial = ids[0] ? await getVersion(ids[0]) : undefined;
				if (initial && initial.createdBy !== currentUser().id) return notFound();
				const version: Version = {
					blockId,
					blockVersionId,
					blockVersion: ids.length + 1,
					block: structuredClone(document(request.block) ?? request),
					resolvedInputs: structuredClone(request.resolvedInputs ?? generated.inputShapes),
					resolvedOutputs: structuredClone(request.resolvedOutputs ?? generated.outputShapes),
					packagingRequest: structuredClone(document(request.packagingRequest) ?? request),
					createdBy: currentUser().id,
					createdAt: new Date().toISOString(),
					status: "PENDING",
				};
				await kvSet(namespace, `version:${blockVersionId}`, version);
				await kvSet(namespace, `block:${blockId}`, [...ids, blockVersionId]);
				return json(version);
			});
		}
		if (method !== "GET" || !blockMatch[2]) return undefined;
		const ids = await getIds(blockId);
		const versions = (await Promise.all(ids.map(getVersion))).filter((v): v is Version => !!v);
		const visible = versions.filter((v) => v.status === "COMMITTED" && (!blockMatch[2].includes("owned") || v.createdBy === currentUser().id));
		if (blockMatch[2] === "owned") {
			const owned = versions.filter((v) => v.createdBy === currentUser().id);
			if (!owned.length) return notFound();
			return json({ blockId, versionCount: owned.length, latestBlockVersion: owned.at(-1)?.blockVersion, versions: owned.map((v) => ({ blockVersionId: v.blockVersionId, blockVersion: v.blockVersion, status: v.status })) });
		}
		const latest = visible.at(-1);
		return latest ? json(latest) : notFound();
	},
};

export default service;
