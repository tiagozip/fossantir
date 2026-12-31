import { kvGet, kvSet } from "../db";
import { byRid, flush, me, now, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type MapLayer = {
	previewViewport?: unknown;
	description?: string;
	layerDefinition: unknown[];
};

const prefix = "/opus-server/api/map-layer/v1";
const namespace = "opus-map-layer";

const failure = (status: number, errorName: string) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName,
		},
		{ status },
	);

const readLayer = (body: unknown): MapLayer | undefined => {
	if (!body || typeof body !== "object") return undefined;
	const { previewViewport, description, layerDefinition } = body as Record<
		string,
		unknown
	>;
	if (!Array.isArray(layerDefinition)) return undefined;
	return {
		previewViewport: previewViewport ?? undefined,
		description: typeof description === "string" ? description : undefined,
		layerDefinition: structuredClone(layerDefinition),
	};
};

const create = async (ctx: Ctx) => {
	const body = await ctx.body();
	const parent = byRid(body?.parentFolderRid);
	if (!parent || !["compass-folder", "compass-project"].includes(parent.type))
		return failure(404, "MapLayerService:FolderNotFound");
	const layer = readLayer(body);
	if (!layer || typeof body.name !== "string" || body.name.trim() === "")
		return failure(400, "MapLayerService:InvalidMapLayer");
	const mapLayerRid = `ri.opus.main.map-layer.${crypto.randomUUID()}`;
	const stamp = now();
	await kvSet(namespace, mapLayerRid, layer);
	resources.push({
		rid: mapLayerRid,
		name: body.name,
		type: "opus-map-layer",
		parent: parent.rid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
		description: layer.description,
	});
	await flush();
	return json({ mapLayerRid });
};

const update = async (ctx: Ctx, rid: string) => {
	const resource = byRid(rid);
	if (resource?.type !== "opus-map-layer")
		return failure(404, "MapLayerService:MapLayerNotFound");
	const layer = readLayer(await ctx.body());
	if (!layer) return failure(400, "MapLayerService:InvalidMapLayer");
	await kvSet(namespace, rid, layer);
	resource.updatedAt = now();
	resource.description = layer.description;
	await flush();
	return new Response(null, { status: 204 });
};

const read = async (rid: string) => {
	const resource = byRid(rid);
	const layer = await kvGet<MapLayer>(namespace, rid);
	if (resource?.type !== "opus-map-layer" || !layer)
		return failure(400, "MapLayerService:MapLayerNotFound");
	return json(layer);
};

export const mapLayer = {
	name: "map-layer",
	prefix,
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(prefix.length);
		if (rest === "" || rest === "/")
			return ctx.method === "POST" ? create(ctx) : undefined;
		const match = rest.match(/^\/([^/]+)$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (ctx.method === "GET") return read(rid);
		if (ctx.method === "PUT") return update(ctx, rid);
		return undefined;
	},
} satisfies Service;

export default mapLayer;
