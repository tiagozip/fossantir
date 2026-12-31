import { kvGet, kvSet } from "../db";
import { governedRid } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type Stored = { owner: string; config: Record<string, unknown> };
const namespace = "dossier-internal-configuration";
const isStored = (value: unknown): value is Stored =>
	!!value && typeof value === "object" && typeof (value as Stored).owner === "string" && !!(value as Stored).config && typeof (value as Stored).config === "object";

export const namespacedConfiguration = async (ctx: Ctx, path: string) => {
	const match = /^\/internal-config\/namespace\/([^/]+)$/.exec(path);
	if (!match) return undefined;
	if (ctx.method !== "GET" && ctx.method !== "POST") return undefined;
	const namespaceRid = decodeURIComponent(match[1]);
	const user = currentUser();
	const raw = await kvGet<unknown>(namespace, namespaceRid);
	const stored = isStored(raw) ? raw : raw ? { owner: "", config: raw as Record<string, unknown> } : undefined;
	const foreign = !!stored?.owner && stored.owner !== user.id && !user.isAdmin && !governedRid(namespaceRid);
	if (foreign) return permissionDenied();
	if (ctx.method === "GET") return json({ config: stored?.config ?? {} });
	const body = await ctx.body();
	if (!body || typeof body.config !== "object" || body.config === null || Array.isArray(body.config))
		return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "config must be an object" } }, { status: 400 });
	await kvSet(namespace, namespaceRid, { owner: stored?.owner || user.id, config: body.config } satisfies Stored);
	return json({ config: body.config });
};

const prefix = "/ai-fde/api/internal-config";
export default {
	name: "dossier-internal-configuration",
	prefix,
	handle: (ctx) => namespacedConfiguration(ctx, ctx.path.slice("/ai-fde/api".length)),
} satisfies Service;
