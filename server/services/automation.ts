import { kvGet, kvSet } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { type Ctx, type Service, json } from "../router";
import { installationByRid } from "./marketplace-install";

export const automationSettings = async (rid: string) =>
	(await kvGet<Record<string, unknown>>("installation-automation-settings", rid)) ?? { isAutoUpgradeEnabled: false };

const handle = async (ctx: Ctx) => {
	const match = ctx.path.match(/^\/(?:marketplace\/api\/automation|automation(?:\/api)?)\/settings\/block-set-installations\/([^/]+)$/);
	if (!match) return;
	const rid = match[1];
	const projectRid = installationByRid(rid)?.projectRid;
	if (projectRid) await assertAccess(projectRid, ctx.method === "GET" ? READ : WRITE);
	if (ctx.method === "GET") {
		const settings = await automationSettings(rid);
		return json(ctx.path.startsWith("/marketplace/") ? { settings } : settings);
	}
	if (ctx.method !== "PUT") return;
	const body = await ctx.body();
	const settings = body?.settings ?? body;
	if (!settings || typeof settings !== "object" || Array.isArray(settings)) return conjureErrorResponse("INVALID_ARGUMENT");
	await kvSet("installation-automation-settings", rid, settings);
	return json(ctx.path.startsWith("/marketplace/") ? { settings } : settings);
};

const service: Service = { name: "automation", prefix: "/automation", handle };
export const marketplaceAutomation: Service = { name: "marketplace-automation", prefix: "/marketplace/api/automation/settings", handle };
export default service;
