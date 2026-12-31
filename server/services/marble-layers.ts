import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type Layer = { createdBy?: string; layerRid: string; metadata: Record<string, unknown>; subLayerRids: string[]; revision: number; synchronization?: { status: string; registeredAt: string; revision: number } };
type State = { layers: Layer[] };
const namespace = "marble-layers";
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const error = (status: number) => json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument" }, status);
const validMetadata = (metadata: Record<string, unknown>) => {
	const min = metadata.layerMinimumZoom ?? 0;
	const max = metadata.layerMaximumZoom ?? 22;
	return typeof min === "number" && typeof max === "number" && min >= 0 && max <= 24 && min <= max;
};
const handle = async (ctx: Ctx, prefix: string) => {
	const match = ctx.path.slice(prefix.length).match(/^\/([^/]+)(?:\/(delete|register-sync|sync-state|tiered-layer|tiered-layer-update|update))?$/);
	if (!match) return undefined;
	const state = (await kvGet<State>(namespace, "state")) ?? { layers: [] };
	const rid = decodeURIComponent(match[1]);
	const action = match[2];
	if (rid === "create" && !action && ctx.method === "POST") {
		const body = await ctx.body();
		if (!record(body) || !record(body.metadata) || !validMetadata(body.metadata)) return error(400);
		const layer: Layer = { createdBy: currentUser().id, layerRid: `ri.marble.main.layer.${crypto.randomUUID()}`, metadata: body.metadata, subLayerRids: [], revision: 1 };
		state.layers.push(layer);
		await kvSet(namespace, "state", state);
		return json({ layerRid: layer.layerRid });
	}
	const layer = state.layers.find((entry) => entry.layerRid === rid);
	if (!layer) return error(404);
	const view = ({ createdBy: _owner, ...rest }: Layer) => rest;
	const mayEdit = currentUser().isAdmin || layer.createdBy === currentUser().id;
	if (!action && ctx.method === "GET") return json(view(layer));
	if (action === "sync-state" && ctx.method === "GET") return json(layer.synchronization ?? { status: "UNREGISTERED", revision: layer.revision });
	if (action === "tiered-layer" && ctx.method === "GET") return json({ tieredLayerRid: state.layers.find((entry) => entry.subLayerRids.includes(rid))?.layerRid ?? null });
	if (ctx.method !== "GET" && !mayEdit) return permissionDenied();
	if (action === "delete" && ctx.method === "DELETE") {
		state.layers = state.layers.filter((entry) => entry !== layer);
		for (const entry of state.layers) entry.subLayerRids = entry.subLayerRids.filter((child) => child !== rid);
	} else if (action === "register-sync" && ctx.method === "POST") {
		layer.synchronization = { status: "REGISTERED", registeredAt: new Date().toISOString(), revision: layer.revision };
	} else if (action === "update" && ctx.method === "POST") {
		const body = await ctx.body();
		if (!record(body) || !record(body.metadata)) return error(400);
		const metadata = { ...layer.metadata, ...body.metadata };
		if (!validMetadata(metadata)) return error(400);
		layer.metadata = metadata;
		layer.revision++;
	} else if (action === "tiered-layer-update" && ctx.method === "POST") {
		const body = await ctx.body();
		if (!Array.isArray(body?.subLayerRids) || body.subLayerRids.some((child: unknown) => typeof child !== "string" || !state.layers.some((entry) => entry.layerRid === child))) return error(400);
		const children = [...new Set<string>(body.subLayerRids)];
		const reaches = (from: string, seen = new Set<string>()): boolean => {
			if (from === rid) return true;
			if (seen.has(from)) return false;
			seen.add(from);
			return state.layers.find((entry) => entry.layerRid === from)?.subLayerRids.some((child) => reaches(child, seen)) ?? false;
		};
		if (children.some((child) => reaches(child)) || state.layers.some((entry) => entry !== layer && entry.subLayerRids.some((child) => children.includes(child)))) return error(400);
		layer.subLayerRids = children;
		layer.revision++;
	} else return undefined;
	await kvSet(namespace, "state", state);
	return new Response(null, { status: 204 });
};
const service = (prefix: string): Service => ({ name: "marble-layers", prefix, async handle(ctx) {
	await migrate();
	if (ctx.method === "GET") return handle(ctx, prefix);
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
		return handle(ctx, prefix);
	});
} });
export const aiFdeMarbleLayers = service("/ai-fde/api/layers/v1");
export const marbleLayers = service("/marble/api/layers/v1");
export default marbleLayers;
