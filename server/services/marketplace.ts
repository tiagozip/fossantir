import { generateKeyPairSync, sign, verify } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import {
	buildManifest,
	bumpVersion,
	classifyChange,
	type Manifest,
	type PackageResource,
	sha256,
} from "../lib/marketplace-package";
import { persistentArray } from "../lib/persistent-state";
import { byRid, childrenOf, type Field, schemas } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import {
	type BlockSetVersion,
	registerBlockSetVersion,
	setBlockSetVersionLoader,
} from "./marketplace-install";
import vertex from "./vertex";
import { releaseState } from "./product-automation";
import {
	allMarketplaceProducts,
	marketplaceStore,
	remoteMarketplaceStore,
} from "./marketplace-data";
import { handleMarketplaceStores } from "./marketplace-stores";

const notFound = (errorName: string) =>
	json(
		{
			errorName,
			errorCode: "NOT_FOUND",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 404 },
	);

const blockSetById = /^\/installation-app-service\/[^/]+\/blockSet\/[^/]+$/;
const blockSetVersion =
	/^\/installation-app-service\/[^/]+\/blockSet\/version\/[^/]+$/;
const productMetadataById =
	/^\/installation-app-service\/installable\/([^/]+)\/product\/version\/([^/]+)\/productMetadata$/;
const blockSetVersionAttachment =
	/^\/installation-app-service\/([^/]+)\/blockSet\/version\/([^/]+)\/attachments\/([^/]+)(?:\/use-cookie-auth)?$/;
const installableBlockSetVersionV2 =
	/^\/installation-app-service\/installable(?:\/v2)?\/([^/]+)\/blockSet\/version\/([^/]+)(?:\/(metadata|shapes\/roots|rootShapes))?$/;

const transparentPng = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
	0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
	0x00, 0x01, 0x08, 0x04, 0x00, 0x00, 0x00, 0xb5, 0x1c, 0x0c, 0x02,
	0x00, 0x00, 0x00, 0x0b, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63,
	0x60, 0x00, 0x02, 0x00, 0x00, 0x05, 0x00, 0x01, 0xe2, 0x26, 0x05,
	0x9b, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
	0x60, 0x82,
]);

const buildInstallableMetadata = (
	product: (typeof allMarketplaceProducts)[number],
) => ({
	id: product.id,
	versionId: product.latestVersion.versionId,
	version: product.latestVersion.displayVersion,
	about: {
		fallbackTitle: product.latestVersion.about.fallbackTitle,
		fallbackDescription: product.latestVersion.about.fallbackDescription,
		localizedTitle: {},
		localizedDescription: {},
	},
	creationTimestamp: product.latestVersion.createdAt,
	configurationItems: {},
	configurationGroups: {},
	tags: [],
	requiresTermsAndConditionsAck: false,
	buildOption: { type: "all", all: {} },
	productAttribution: null,
	recalledVersions: [],
	tagsV2: Object.fromEntries(
		product.latestVersion.attributes.categorizedTagsV2.map((entry) => [
			entry.category,
			entry.appliedTags,
		]),
	),
	typedTags: [],
	defaultInstallationSettings: {
		buildSettings: {
			buildOption: {
				type: "required",
				required: {},
			},
		},
	},
});

type PackagedVersion = {
	version: string;
	versionId: string;
	change: string;
	createdAt: string;
	roots: string[];
	manifest: Manifest;
};

type PackagedProduct = {
	id: string;
	name: string;
	marketplaceRid: string;
	createdAt: string;
	versions: PackagedVersion[];
};

let packagedStore: ReturnType<typeof persistentArray<PackagedProduct>> | undefined;

const packagedProducts = () => {
	packagedStore ??= persistentArray<PackagedProduct>(
		"marketplace-packaging",
		"products",
	);
	return packagedStore;
};

const engineVersion = (
	versionId: string,
	manifest: Manifest,
): BlockSetVersion => ({
	versionId,
	inputs: {},
	blocks: manifest.blocks.flatMap((block) => {
		const { content } = block;
		const name = block.name;
		const base = { id: block.id, sourceRid: block.resourceRid };
		if (block.kind === "dataset")
			return [
				{
					...base,
					spec: {
						kind: "dataset" as const,
						name,
						schema: (content.schema as Field[]) ?? [],
					},
				},
			];
		if (block.kind === "map")
			return [
				{
					...base,
					spec: {
						kind: "map" as const,
						name,
						definition: content.definition as Record<string, unknown>,
					},
				},
			];
		if (block.kind === "graph")
			return [
				{
					...base,
					spec: {
						kind: "graph" as const,
						name,
						subGraphs: content.subGraphs as Record<string, unknown>,
						graphState: content.graphState as Record<string, unknown>,
					},
				},
			];
		return [];
	}),
});

setBlockSetVersionLoader(async () => {
	const store = await packagedProducts();
	for (const product of store.values)
		for (const version of product.versions)
			registerBlockSetVersion(
				product.id,
				engineVersion(version.versionId, version.manifest),
			);
});

const graphContent = async (rid: string) => {
	const url = new URL(`http://localhost/opus-server/api/graph/v2/graph/${rid}`);
	const response = await vertex.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	const view = (await response?.json())?.graph as
		| {
				subGraphs: Record<string, { subGraph: unknown }>;
				graphState: unknown;
		  }
		| undefined;
	if (!view) return undefined;
	return {
		subGraphs: Object.fromEntries(
			Object.entries(view.subGraphs).map(([id, value]) => [id, value.subGraph]),
		),
		graphState: view.graphState,
	};
};

const projectResources = async (projectRid: string) => {
	const collected: PackageResource[] = [];
	for (const child of childrenOf(projectRid)) {
		if (child.type === "dataset") {
			const schema = schemas.find(
				(item) => item.datasetRid === child.rid && item.branchId === "master",
			);
			collected.push({
				rid: child.rid,
				kind: "dataset",
				name: child.name,
				schema: schema?.fields ?? [],
			});
		}
		if (child.type === "opus-map") {
			const definition = await kvGet<Record<string, unknown>>(
				"opus-map",
				child.rid,
			);
			if (definition)
				collected.push({
					rid: child.rid,
					kind: "map",
					name: child.name,
					definition,
				});
		}
		if (child.type === "vertex-graph") {
			const graph = await graphContent(child.rid);
			if (graph)
				collected.push({
					rid: child.rid,
					kind: "graph",
					name: child.name,
					...graph,
				});
		}
	}
	return collected;
};

const packagingError = (status: number, errorName: string, parameters = {}) =>
	json(
		{
			errorName,
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const summarize = (product: PackagedProduct) => ({
	id: product.id,
	name: product.name,
	marketplaceRid: product.marketplaceRid,
	createdAt: product.createdAt,
	latestVersion: product.versions.at(-1)?.version ?? null,
});

const packagingRoute =
	/^\/packaging\/products(?:\/([^/]+)(?:\/versions(?:\/([^/]+)\/manifest|\/from-project)?)?)?$/;

const handlePackaging = async (
	rest: string,
	method: string,
	body: Ctx["body"],
) => {
	const match = rest.match(packagingRoute);
	if (!match) return undefined;
	const id = match[1] ? decodeURIComponent(match[1]) : undefined;
	const versionName = match[2] ? decodeURIComponent(match[2]) : undefined;
	const isVersions = rest.includes("/versions");
	const store = await packagedProducts();
	const fromProject = rest.endsWith("/versions/from-project");

	if (!id) {
		if (method === "GET") return json({ values: store.values.map(summarize) });
		if (method !== "POST") return undefined;
		const input = await body();
		const name = typeof input?.name === "string" ? input.name.trim() : "";
		if (!name) return packagingError(400, "MarketplacePackaging:NameRequired");
		const productId =
			typeof input?.id === "string" && input.id
				? input.id
				: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
		if (store.values.some((item) => item.id === productId))
			return packagingError(409, "MarketplacePackaging:ProductExists", {
				id: productId,
			});
		const product: PackagedProduct = {
			id: productId,
			name,
			marketplaceRid: input?.marketplaceRid ?? marketplaceStore.rid,
			createdAt: new Date().toISOString(),
			versions: [],
		};
		store.values.push(product);
		await store.save();
		return json(summarize(product), { status: 201 });
	}

	const product = store.values.find((item) => item.id === id);
	if (!product) return notFound("MarketplacePackaging:ProductNotFound");

	if (!isVersions) {
		if (method !== "GET") return undefined;
		return json({
			...summarize(product),
			versions: product.versions.map(({ manifest, ...version }) => version),
		});
	}

	if (versionName && !fromProject) {
		if (method !== "GET") return undefined;
		const version = product.versions.find((item) => item.version === versionName);
		if (!version) return notFound("MarketplacePackaging:VersionNotFound");
		return json(version.manifest);
	}

	if (method === "GET")
		return json({
			versions: product.versions.map(({ manifest, ...version }) => ({
				...version,
				blockCount: manifest.blocks.length,
				manifestHash: manifest.hash,
			})),
		});
	if (method !== "POST") return undefined;

	const input = await body();
	const projectRid =
		fromProject && typeof input?.projectRid === "string"
			? input.projectRid
			: undefined;
	if (fromProject && !projectRid)
		return packagingError(400, "MarketplacePackaging:ProjectRequired");
	const resources = projectRid
		? await projectResources(projectRid)
		: Array.isArray(input?.resources)
			? (input.resources as PackageResource[])
			: [];
	const roots = projectRid
		? resources.map((resource) => resource.rid)
		: Array.isArray(input?.roots)
			? (input.roots as string[])
			: [];
	const result = buildManifest(resources, roots);
	if (!result.ok)
		return packagingError(400, "MarketplacePackaging:InvalidResources", {
			errors: result.errors,
		});
	const previous = product.versions.at(-1);
	const change = classifyChange(previous?.manifest, result.manifest);
	if (change === "none")
		return packagingError(409, "MarketplacePackaging:NoChanges", {
			version: previous?.version,
		});
	const version = bumpVersion(previous?.version, change);
	const created: PackagedVersion = {
		version,
		versionId: `${product.id}-${version}`,
		change,
		createdAt: new Date().toISOString(),
		roots,
		manifest: result.manifest,
	};
	product.versions.push(created);
	await store.save();
	registerBlockSetVersion(
		product.id,
		engineVersion(created.versionId, created.manifest),
	);
	return json(created, { status: 201 });
};

type TransportArchive = { format: "fossantir-block-sets-v1"; products: PackagedProduct[]; signature: string; publicKey: string };

const signingKey = async () => {
	const saved = await kvGet<{ publicKey: string; privateKey: string }>("marketplace-transport", "signing-key");
	if (saved) return saved;
	const keys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
	await kvSet("marketplace-transport", "signing-key", keys);
	return keys;
};

const handleTransport = async (ctx: Ctx, rest: string) => {
	const store = await packagedProducts();
	const savedProducts = await kvGet<PackagedProduct[]>("marketplace-packaging", "products") ?? store.values;
	if (ctx.method === "GET" && rest === "/block-set-transport/signing-key") {
		const key = await signingKey();
		return json({ signingKey: key.publicKey, publicKey: key.publicKey, algorithm: "Ed25519" });
	}
	if (ctx.method === "GET" && rest === "/block-set-transport/permissions/user-upload-quota") {
		const usage = (await kvGet<{ used: number }>("marketplace-transport-quota", currentUser().id))?.used ?? 0;
		return json({ isUploadFromMarketplaceEnabled: currentUser().isAdmin && usage < 100, used: usage, remaining: Math.max(0, 100 - usage) });
	}
	const match = rest.match(/^\/block-set-transport\/([^/]+)\/(bulk|permission(?:\/export)?|upload(?:\/bulk|\/asCode\/([^/]+))?|version\/([^/]+))$/);
	if (!match || ctx.method !== "POST") return undefined;
	const marketplaceRid = decodeURIComponent(match[1]);
	const action = match[2];
	const known = [marketplaceStore.rid, remoteMarketplaceStore.rid, ...savedProducts.map((product) => product.marketplaceRid)].includes(marketplaceRid);
	if (!known) return notFound("Default:NotFound");
	const usage = (await kvGet<{ used: number }>("marketplace-transport-quota", currentUser().id))?.used ?? 0;
	if (action.startsWith("permission")) return json({ allowed: action.endsWith("export") || (currentUser().isAdmin && usage < 100), remaining: Math.max(0, 100 - usage) });
	if (action.startsWith("upload")) {
		if (!currentUser().isAdmin || usage >= 100) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 403 });
		const parentRid = match[3] ? decodeURIComponent(match[3]) : undefined;
		if (parentRid && !byRid(parentRid)) return notFound("Default:NotFound");
		const raw = await ctx.req.text();
		let archive: TransportArchive;
		try { archive = JSON.parse(raw); } catch { return packagingError(400, "Default:InvalidArgument"); }
		if (archive.format !== "fossantir-block-sets-v1" || !Array.isArray(archive.products) || archive.products.length === 0) return packagingError(400, "Default:InvalidArgument");
		if (archive.products.length > 100 - usage) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 403 });
		const payload = JSON.stringify(archive.products);
		try { if (!verify(null, Buffer.from(payload), archive.publicKey, Buffer.from(archive.signature, "base64"))) return packagingError(400, "Default:InvalidArgument"); } catch { return packagingError(400, "Default:InvalidArgument"); }
		for (const product of archive.products) {
			if (typeof product.id !== "string" || !Array.isArray(product.versions) || product.versions.some((version) => !version.manifest || !Array.isArray(version.manifest.blocks))) return packagingError(400, "Default:InvalidArgument");
		}
		const imported: string[] = [];
		for (const source of archive.products) {
			const product = structuredClone(source);
			product.marketplaceRid = marketplaceRid;
			const existing = store.values.find((entry) => entry.id === product.id && entry.marketplaceRid === marketplaceRid);
			if (existing) for (const version of product.versions) {
				if (!existing.versions.some((entry) => entry.versionId === version.versionId)) existing.versions.push(version);
			} else store.values.push(product);
			for (const version of product.versions) registerBlockSetVersion(product.id, engineVersion(version.versionId, version.manifest));
			imported.push(product.id);
		}
		await store.save();
		await kvSet("marketplace-transport-quota", currentUser().id, { used: usage + archive.products.length });
		if (parentRid) await kvSet("marketplace-transport-as-code", parentRid, { products: imported, archiveHash: sha256(archive.products) });
		return json({ imported, blockSetIds: imported, parentRid });
	}
	const request = await ctx.body();
	const wanted = match[4] ? [decodeURIComponent(match[4])] : Array.isArray(request?.blockSetVersions) ? request.blockSetVersions : [];
	const products = savedProducts.filter((product) => product.marketplaceRid === marketplaceRid).map((product) => ({ ...product, versions: product.versions.filter((version) => wanted.includes(version.versionId)) })).filter((product) => product.versions.length > 0);
	if (products.length === 0) return notFound("Default:NotFound");
	const key = await signingKey();
	const archive: TransportArchive = { format: "fossantir-block-sets-v1", products, signature: sign(null, Buffer.from(JSON.stringify(products)), key.privateKey).toString("base64"), publicKey: key.publicKey };
	return new Response(JSON.stringify(archive), { headers: { "content-type": "application/octet-stream" } });
};

const svc: Service = {
	name: "marketplace",
	prefix: "/marketplace/api",
	handle: async (ctx) => {
		const { path, method, body } = ctx;
		const rest = path.slice("/marketplace/api".length);
		if (rest.startsWith("/marketplaces"))
			return handleMarketplaceStores(rest, ctx);
		if (rest.startsWith("/block-set-transport/"))
			return handleTransport(ctx, rest);

		if (rest.startsWith("/packaging/"))
			return handlePackaging(rest, method, body);

		if (method === "POST" && blockSetById.test(rest)) {
			const parts = rest.split("/");
			if (
				![marketplaceStore.rid, remoteMarketplaceStore.rid].includes(parts[2])
			)
				return notFound("Default:NotFound");
			if (parts[4] === "list") return json({ values: [], nextPageToken: null });
			const product = allMarketplaceProducts.find(
				(product) =>
					product.id === parts[4] && product.marketplace.rid === parts[2],
			);
			if (!product) return notFound("MarketplaceProduct:BlockSetNotFound");
			return json({
				versions: [
					{
						versionId: product.latestVersion.versionId,
						versionName: product.latestVersion.displayVersion,
					},
				],
				nextPageToken: null,
			});
		}
		const installableV2Match =
			method === "GET" ? rest.match(installableBlockSetVersionV2) : null;
		if (installableV2Match) {
			const storeRid = decodeURIComponent(installableV2Match[1]);
			const versionId = decodeURIComponent(installableV2Match[2]);
			const sub = installableV2Match[3] ?? "";
			const product =
				allMarketplaceProducts.find(
					(item) =>
						item.marketplace.rid === storeRid &&
						(item.latestVersion.versionId === versionId ||
							item.latestVersion.displayVersion === versionId ||
							item.id === versionId),
				) ??
				allMarketplaceProducts.find(
					(item) =>
						item.latestVersion.versionId === versionId ||
						item.latestVersion.displayVersion === versionId ||
						item.id === versionId,
				);
			if (!product) return notFound("MarketplaceProduct:VersionNotFound");
			const metadata = buildInstallableMetadata(product);
			const shapes = product.latestVersion.shapes_Conjure;
			if (sub === "metadata") return json(metadata);
			if (sub === "shapes/roots" || sub === "rootShapes")
				return json({ rootShapes: shapes.outputShapes, ...shapes });
			return json({ metadata, shapes });
		}
		const attachmentMatch =
			method === "GET" ? rest.match(blockSetVersionAttachment) : null;
		if (attachmentMatch) {
			const storeRid = decodeURIComponent(attachmentMatch[1]);
			const versionId = decodeURIComponent(attachmentMatch[2]);
			const product = allMarketplaceProducts.find(
				(item) =>
					item.marketplace.rid === storeRid &&
					(item.latestVersion.versionId === versionId ||
						item.latestVersion.displayVersion === versionId ||
						item.id === versionId),
			);
			if (!product) return notFound("MarketplaceProduct:VersionNotFound");
			return new Response(transparentPng, {
				headers: {
					"cache-control": "public, max-age=3600",
					"content-type": "image/png",
				},
			});
		}
		if (method === "GET" && blockSetVersion.test(rest))
			return notFound("MarketplaceProduct:BlockSetNotFound");
		const metadataMatch =
			method === "GET" ? rest.match(productMetadataById) : null;
		if (metadataMatch) {
			const storeRid = decodeURIComponent(metadataMatch[1]);
			const versionId = decodeURIComponent(metadataMatch[2]);
			const product = allMarketplaceProducts.find(
				(item) =>
					item.marketplace.rid === storeRid &&
					item.latestVersion.versionId === versionId,
			);
			if (!product) return notFound("MarketplaceProduct:VersionNotFound");
			const release = await releaseState(storeRid, product.id);
			return json({
				metadata: {
					productVersionId: versionId,
					displayVersion: product.latestVersion.displayVersion,
					activeRecalls: Object.fromEntries(release.recalls.filter((recall) => recall.active && recall.blockSetVersions.includes(versionId)).map((recall) => [recall.id, recall])),
					releaseChannels: release.channels[versionId] ?? [product.latestVersion.releaseChannel],
				},
			});
		}

		return undefined;
	},
};

export default svc;
