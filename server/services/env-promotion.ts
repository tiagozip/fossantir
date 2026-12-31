import { kvGet, kvSet } from "../db";
import { assertAccess, requireWrite } from "../lib/access";
import { byRid, childrenOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { installBlockSet, installationByRid, upgradeInstallation } from "./marketplace-install";
import marketplace from "./marketplace";

const prefix = "/fossantir/api/environments";
type Promotion = { rid: string; sourceProjectRid: string; targetProjectRid: string; productId: string; installationRid: string; versionId: string; promotedAt: string; remaps: Record<string, string> };
const bad = (reason: string, status = 400) => json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument", parameters: { reason } }, { status });
const callMarketplace = async (ctx: Ctx, method: string, path: string, input: unknown) => {
	const response = await marketplace.handle({ ...ctx, method, path: `/marketplace/api${path}`, body: async () => input });
	return response ? { status: response.status, data: await response.json() } : undefined;
};

export default {
	name: "env-promotion",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path === "/promotions" && ctx.method === "GET") {
			const rows = await kvGet<Promotion[]>("env-promotion", "promotions") ?? [];
			const source = ctx.url.searchParams.get("sourceProjectRid");
			const target = ctx.url.searchParams.get("targetProjectRid");
			const visible = [];
			for (const row of rows) {
				if (source && row.sourceProjectRid !== source || target && row.targetProjectRid !== target) continue;
				await requireWrite(row.sourceProjectRid, row.targetProjectRid);
				visible.push(row);
			}
			return json({ data: visible });
		}
		if (path === "/promotions" && ctx.method === "POST") {
			const input = await ctx.body();
			const sourceProjectRid = input?.sourceProjectRid;
			const targetProjectRid = input?.targetProjectRid;
			if (typeof sourceProjectRid !== "string" || typeof targetProjectRid !== "string" || sourceProjectRid === targetProjectRid) return bad("distinct source and target projects required");
			if (byRid(sourceProjectRid)?.type !== "compass-project" || byRid(targetProjectRid)?.type !== "compass-project") return bad("project not found", 404);
			await requireWrite(sourceProjectRid, targetProjectRid);
			const children = childrenOf(sourceProjectRid);
			for (const item of children) await assertAccess(item.rid);
			const unsupported = children.filter((item) => !["dataset", "opus-map", "vertex-graph"].includes(item.type));
			if (unsupported.length) return bad(`unsupported resources: ${unsupported.map((item) => item.type).join(", ")}`);
			const rows = await kvGet<Promotion[]>("env-promotion", "promotions") ?? [];
			const existing = rows.find((row) => row.sourceProjectRid === sourceProjectRid && row.targetProjectRid === targetProjectRid);
			const productId = existing?.productId ?? `promotion-${crypto.randomUUID()}`;
			if (!existing) {
				const created = await callMarketplace(ctx, "POST", "/packaging/products", { id: productId, name: `Promotion from ${byRid(sourceProjectRid)?.name}` });
				if (created?.status !== 201) return bad("could not create promotion package");
			}
			const version = await callMarketplace(ctx, "POST", `/packaging/products/${productId}/versions/from-project`, { projectRid: sourceProjectRid });
			if (!version) return bad("could not package source project");
			if (version.status === 409 && existing) return json(existing);
			if (version.status !== 201) return bad("could not package source project");
			const result = existing
				? await upgradeInstallation(existing.installationRid, version.data.versionId)
				: await installBlockSet(productId, version.data.versionId, targetProjectRid);
			if (!result.ok || !result.installationRid) return bad(result.error?.message ?? "promotion failed");
			const installed = installationByRid(result.installationRid);
			if (!installed || installed.projectRid !== targetProjectRid) return bad("target installation not found");
			const row: Promotion = { rid: existing?.rid ?? `ri.fossantir.main.promotion.${crypto.randomUUID()}`, sourceProjectRid, targetProjectRid, productId, installationRid: result.installationRid, versionId: version.data.versionId, promotedAt: new Date().toISOString(), remaps: result.remaps };
			await kvSet("env-promotion", "promotions", [...rows.filter((entry) => entry.rid !== row.rid), row]);
			return json(row);
		}
		const match = /^\/promotions\/([^/]+)$/.exec(path);
		if (match && ctx.method === "GET") {
			const rows = await kvGet<Promotion[]>("env-promotion", "promotions") ?? [];
			const row = rows.find((entry) => entry.rid === decodeURIComponent(match[1]));
			if (!row) return bad("promotion not found", 404);
			await requireWrite(row.sourceProjectRid, row.targetProjectRid);
			return json(row);
		}
		return undefined;
	},
} satisfies Service;
