import { pg } from "../db";
import { rawReadAllowed } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { resolve } from "../lib/code-repo";
import { byRid, resources } from "../lib/store";
import { codeTransformTargets, repoSourcesFor } from "../lib/transform-runner";
import { json, type Service } from "../router";
import { computedStats } from "./foundry-stats";

export default {
	name: "dataset-monocle",
	prefix: "/monocle/api/table/stats",
	handle: async ({ path, method, body }) => {
		if (method !== "POST" || path !== "/monocle/api/table/stats")
			return undefined;
		const views = await body();
		const list = Array.isArray(views) ? views : [];
		const masked = list.find((view) => !rawReadAllowed(String(view?.datasetRid ?? ""), typeof view?.branch === "string" ? view.branch : "master"));
		if (masked)
			return permissionDenied("Default:PermissionDenied", {
				resourceRid: masked.datasetRid,
				reason: "row or column policies apply; read through a query instead",
			});
		return json({
			statsV1: [],
			statsV2: await Promise.all(
				list.map(async (view) => ({
					...view,
					computedDatasetStats: await computedStats(
						view.datasetRid,
						view.branch,
						view.endTransactionRid,
					),
				})),
			),
		});
	},
} satisfies Service;

export const tableMetadata: Service = {
	name: "tableMetadata",
	prefix: "/monocle/api/table",
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const request = (await body()) ?? {};
		if (path === "/monocle/api/table/resources") {
			const roots: string[] = request.rids ?? request.resourceRids ?? (request.folderRid ? [request.folderRid] : []);
			const stored = await pg`select rid, parent, type from resources`;
			const hierarchy = new Map([...stored, ...resources].map((resource) => [resource.rid, resource]));
			return json({ rids: [...hierarchy.values()].filter((resource) => {
				if (resource.type !== "dataset") return false;
				const seen = new Set<string>();
				let parent = resource.parent;
				while (parent && !seen.has(parent)) {
					if (roots.includes(parent)) return true;
					seen.add(parent);
					parent = hierarchy.get(parent)?.parent ?? null;
				}
				return roots.includes(resource.rid);
			}).map((resource) => resource.rid) });
		}
		if (path === "/monocle/api/table/code-status") {
			const branchNames = [request.branch ?? "master", ...(Array.isArray(request.fallbackBranches) ? request.fallbackBranches : [])];
			const stored = await pg`select rid from resources where type = 'dataset' and rid = any(${request.rids ?? []})`; 
			const datasets = new Set(stored.map((row) => row.rid));
			const statuses = await Promise.all((request.rids ?? []).map(async (rid: string) => {
				if (byRid(rid)?.type !== "dataset" && !datasets.has(rid))
					return [rid, "UNAVAILABLE"];
				const targets = await codeTransformTargets(rid);
				const hasCode = resources.some((resource) => {
					if (resource.type !== "code-repository") return false;
					const branch = branchNames.find((name) => typeof name === "string" && resolve(resource.rid, name));
					return branch !== undefined && repoSourcesFor(resource.rid, branch, targets).sources.length > 0;
				});
				return [rid, hasCode ? "UP_TO_DATE" : "UNAVAILABLE"];
			}));
			return json({ status: Object.fromEntries(statuses) });
		}
		return undefined;
	},
};
