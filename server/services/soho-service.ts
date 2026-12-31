import { kvGet, kvSet, pg } from "../db";
import { conjureErrorResponse, endpointNotFound } from "../lib/conjure";
import { branches, byRid } from "../lib/store";
import { handleNoho } from "./noho";

type RetentionPolicy = { filterConditions: Record<string, unknown>[] };
type BranchRetention = { retentionPolicy: RetentionPolicy; deleted: boolean };
import { type Ctx, json, type Service } from "../router";

export default {
	name: "soho-service",
	prefix: "/soho-service/api",
	async handle(ctx: Ctx) {
		if (
			ctx.path !== "/soho-service/api" &&
			!ctx.path.startsWith("/soho-service/api/")
		)
			return undefined;
		const retention = ctx.path.match(
			/^\/soho-service\/api\/noho-retention\/([^/]+)\/([^/]+)\/(retention(?:\/force)?|filters)$/,
		);
		if (retention) {
			const datasetRid = decodeURIComponent(retention[1]);
			const branch = decodeURIComponent(retention[2]);
			if (
				byRid(datasetRid)?.type !== "dataset" ||
				!branches.some((entry) => entry.datasetRid === datasetRid && entry.id === branch)
			)
				return conjureErrorResponse("NOT_FOUND");
			const key = JSON.stringify([datasetRid, branch]);
			const stored = await kvGet<BranchRetention>("noho-retention", key);
			if (ctx.method === "GET" && retention[3] === "retention")
				return json({ retentionPolicy: stored && !stored.deleted ? stored.retentionPolicy : null });
			if (ctx.method === "GET" && retention[3] === "filters")
				return json({ filterConditions: stored && !stored.deleted ? stored.retentionPolicy.filterConditions : [] });
			if (ctx.method === "POST" && retention[3] === "retention") {
				const request = await ctx.body();
				const policy = request?.retentionPolicy;
				if (
					!Array.isArray(policy?.filterConditions) ||
					policy.filterConditions.length === 0 ||
					policy.filterConditions.some((condition: Record<string, unknown>) => {
						if (!condition || typeof condition !== "object") return true;
						if (condition.type === "constantFilter") return !condition.constantFilter;
						const duration = condition.duration as { column?: string; olderThan?: string } | undefined;
						return condition.type !== "duration" || !duration?.column || !/^\d+(?:\.\d+)?[smhdw]$/.test(duration.olderThan ?? "");
					})
				)
					return conjureErrorResponse("INVALID_ARGUMENT");
				await kvSet("noho-retention", key, { retentionPolicy: policy, deleted: false });
				return json({ retentionPolicy: policy });
			}
			if (ctx.method === "DELETE" && retention[3] === "retention") {
				if (stored) await kvSet("noho-retention", key, { ...stored, deleted: true });
				return json(null);
			}
			if (ctx.method === "DELETE" && retention[3] === "retention/force") {
				await pg`DELETE FROM kv WHERE namespace = ${"noho-retention"} AND key = ${key}`;
				return json(null);
			}
		}
		if (ctx.path.startsWith("/soho-service/api/noho/")) {
			const response = await handleNoho(ctx);
			if (response) return response;
		}
		return endpointNotFound("SohoService", ctx.method, ctx.path);
	},
} satisfies Service;
