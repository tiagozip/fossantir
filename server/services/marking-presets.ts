import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy } from "../lib/markings-enforce";
import { type Ctx, json, type Service } from "../router";

type Preset = {
	id: string;
	displayName: string;
	description: string;
	markingIds: string[];
	organizationRids: string[];
};
type State = { presets: Preset[]; ordering: Record<string, string[]> };
const namespace = "multipass-marking-presets";
const ids = (value: unknown): string[] =>
	Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))] : [];
const error = (status: number) => json({ errorCode: status === 404 ? "NOT_FOUND" : status === 403 ? "PERMISSION_DENIED" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : status === 403 ? "Default:PermissionDenied" : "Default:InvalidArgument" }, status);

const handle = async (ctx: Ctx, prefix: string) => {
	const rest = ctx.path.slice(prefix.length);
	if (!/^\/(batch|organizations|usable|order|[^/]+)?$/.test(rest) && rest !== "") return undefined;
	const action = rest.replace(/^\//, "");
	if (!["POST", "PUT", "DELETE"].includes(ctx.method)) return undefined;
	const state = (await kvGet<State>(namespace, "state")) ?? { presets: [], ordering: {} };
	const body = await ctx.body();
	if (action === "batch" && ctx.method === "POST") {
		const requested = ids(body?.markingPresetIds);
		return json({ markingPresets: requested.flatMap((id) => state.presets.filter((preset) => preset.id === id)) });
	}
	if (action === "organizations" && ctx.method === "POST") {
		return json({ markingPresetIds: Object.fromEntries(ids(body?.organizationRids).map((rid) => {
			const matching = state.presets.filter((preset) => preset.organizationRids.includes(rid)).map((preset) => preset.id);
			const ordered = (state.ordering[rid] ?? []).filter((id) => matching.includes(id));
			return [rid, [...ordered, ...matching.filter((id) => !ordered.includes(id))]];
		})) });
	}
	if (action === "usable" && ctx.method === "POST") {
		const held = new Set((await markingsHeldBy(currentUser().id)).map((marking) => marking.id));
		const requested = body?.markingPresetIds === undefined ? undefined : ids(body.markingPresetIds);
		return json({ markingPresetIds: state.presets.filter((preset) => (!requested || requested.includes(preset.id)) && (currentUser().isAdmin || preset.markingIds.every((id) => held.has(id)))).map((preset) => preset.id) });
	}
	if (!currentUser().isAdmin) return error(403);
	if (action === "order" && ctx.method === "POST") {
		const rid = body?.organizationRid;
		const ordering = ids(body?.markingPresetIdOrdering);
		if (typeof rid !== "string" || ordering.some((id) => !state.presets.some((preset) => preset.id === id && preset.organizationRids.includes(rid)))) return error(400);
		state.ordering[rid] = ordering;
	} else if (action === "" && ctx.method === "POST") {
		if (typeof body?.displayName !== "string" || !body.displayName.trim()) return error(400);
		const preset: Preset = { id: crypto.randomUUID(), displayName: body.displayName.trim(), description: typeof body.description === "string" ? body.description : "", markingIds: ids(body.markingIds), organizationRids: ids(body.organizationRids) };
		state.presets.push(preset);
		await kvSet(namespace, "state", state);
		return json({ markingPresetId: preset.id });
	} else {
		const preset = state.presets.find((entry) => entry.id === decodeURIComponent(action));
		if (!preset) return error(404);
		if (ctx.method === "DELETE") {
			state.presets = state.presets.filter((entry) => entry !== preset);
			for (const rid of Object.keys(state.ordering)) state.ordering[rid] = state.ordering[rid].filter((id) => id !== preset.id);
		} else if (ctx.method === "PUT") {
			if (body?.displayName !== undefined) {
				if (typeof body.displayName !== "string" || !body.displayName.trim()) return error(400);
				preset.displayName = body.displayName.trim();
			}
			if (typeof body?.description === "string") preset.description = body.description;
			if (body?.markingIds !== undefined) preset.markingIds = ids(body.markingIds);
			const remove = ids(body?.organizationRidsToRemove);
			preset.organizationRids = ids([...preset.organizationRids.filter((rid) => !remove.includes(rid)), ...ids(body?.organizationRidsToAdd)]);
		} else return undefined;
	}
	await kvSet(namespace, "state", state);
	return new Response(null, { status: 204 });
};

const service = (prefix: string): Service => ({ name: "marking-presets", prefix, async handle(ctx) {
	await migrate();
	const read = ctx.method === "POST" && /\/(batch|organizations|usable)$/.test(ctx.path);
	if (read) return handle(ctx, prefix);
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
		return handle(ctx, prefix);
	});
} });
export const markingPresets = service("/multipass/api/authz/marking-presets");
export const aiFdeMarkingPresets = service("/ai-fde/api/authz/marking-presets");
export default markingPresets;
