import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type SavedFilter = { id: string; name: string; filter: unknown; createdBy: string; [key: string]: unknown };
const namespace = "preview-filters";
const prefix = "/code-assist-proxy/api/filters";

const svc: Service = {
	name: "preview-filters",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)(?:\/([^/]+))?$/);
		if (!match) return undefined;
		const datasetRid = decodeURIComponent(match[1]);
		if (!datasetRid.startsWith("ri.")) return undefined;
		if (method === "GET" && !match[2]) {
			const filters = (await kvGet<SavedFilter[]>(namespace, datasetRid)) ?? [];
			const own = url.searchParams.get("onlyOwnFilters") === "true";
			return json(Object.fromEntries(filters.filter((f) => !own || f.createdBy === currentUser().id).map((f) => [f.id, f])));
		}
		if (method === "POST" && !match[2]) {
			const input = await body();
			const value = input?.filter;
			if (!value || typeof value !== "object" || Array.isArray(value) || value.filter === undefined) return invalidArgument();
			if (value.name != null && typeof value.name !== "string") return invalidArgument();
			await migrate();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${datasetRid}))`;
				const filters = (await kvGet<SavedFilter[]>(namespace, datasetRid)) ?? [];
				const id = crypto.randomUUID();
				const filter: SavedFilter = { ...value, id, name: value.name ?? id, filter: value.filter, createdBy: currentUser().id };
				await kvSet(namespace, datasetRid, [...filters, filter]);
				return json(filter);
			});
		}
		if (method === "DELETE" && match[2]) {
			const id = decodeURIComponent(match[2]);
			await migrate();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${datasetRid}))`;
				const filters = (await kvGet<SavedFilter[]>(namespace, datasetRid)) ?? [];
				const found = filters.find((f) => f.id === id);
				if (!found) return resourceNotFound("PreviewFilter:NotFound", { datasetRid, filterId: id });
				if (found.createdBy !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
				await kvSet(namespace, datasetRid, filters.filter((f) => f.id !== id));
				return json({});
			});
		}
		return undefined;
	},
};
export default svc;
