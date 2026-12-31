import { kvGet, kvSet } from "../db";
import { authorize, deniedResponse, readabilityFor, WRITE } from "../lib/access";
import { json, type Service } from "../router";
import { runs } from "./job-tracker";

const prefix = "/tables/api";
const tablePrefix = "ri.tables.main.table.";
const datasetPrefix = "ri.foundry.main.dataset.";
const datasetOf = (tableRid: string) => tableRid.startsWith(tablePrefix) ? tableRid.replace(tablePrefix, datasetPrefix) : tableRid;
type Details = { externalLinks: Record<string, unknown>; queries: Record<string, unknown> };
const filterDetails = (value: Details | null | undefined, visible: (rid: string) => boolean): Details => ({
	externalLinks: Object.fromEntries(Object.entries(value?.externalLinks ?? {}).filter(([tableRid]) => visible(datasetOf(tableRid)))),
	queries: Object.fromEntries(Object.entries(value?.queries ?? {}).filter(([tableRid]) => visible(datasetOf(tableRid)))),
});
const svc: Service = {
	name: "table-jobs",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const visible = await readabilityFor();
		if (rest === "/jobs/batch" && method === "POST") {
			const input = await body();
			const ids: string[] = Array.isArray(input) ? input : input?.jobRids ?? [];
			const details = await Promise.all(ids.map(async (id) => [id, filterDetails(await kvGet<Details>("table-jobs", id), visible)] as const));
			const tracked = new Map(runs().filter((run) => visible(run.datasetRid)).map((run) => [run.jobId, run]));
			const jobs = Object.fromEntries(details.flatMap(([id, value]) => {
				const run = tracked.get(id);
				if (!Object.keys(value.externalLinks).length && !Object.keys(value.queries).length && !run) return [];
				return [[id, {
					...value,
					...(run ? { jobRid: id, status: run.status, outputDatasetRids: [run.datasetRid] } : {}),
				}]];
			}));
			return json({ externalLinks: Object.assign({}, ...details.map(([, value]) => value.externalLinks)), jobs });
		}
		const match = rest.match(/^\/jobs\/([^/]+)$/);
		if (!match) return undefined;
		const id = decodeURIComponent(match[1]);
		const stored = await kvGet<Details>("table-jobs", id);
		if (method === "GET") {
			const run = runs().find((item) => item.jobId === id);
			const runVisible = run ? visible(run.datasetRid) : false;
			const details = filterDetails(stored, visible);
			if ((!stored || (!Object.keys(details.externalLinks).length && !Object.keys(details.queries).length)) && !runVisible) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { jobRid: id } }, 404);
			return json({ jobRid: id, externalLinks: details.externalLinks, queries: details.queries, ...(runVisible && run ? { status: run.status, outputDatasetRids: [run.datasetRid] } : {}) });
		}
		if (method !== "PUT") return undefined;
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const tableRid = input.tableRid ?? input.outputTableRid;
		const linked = input.externalLinks && typeof input.externalLinks === "object" ? Object.keys(input.externalLinks) : [];
		for (const rid of new Set([...(typeof tableRid === "string" ? [tableRid] : []), ...linked])) {
			const decision = await authorize(datasetOf(rid), WRITE);
			if (!decision.allowed) return deniedResponse(decision);
		}
		const externalLinks = input.externalLinks ?? (tableRid && input.externalLink ? { [tableRid]: input.externalLink } : {});
		const details: Details = { externalLinks: { ...stored?.externalLinks, ...externalLinks }, queries: { ...stored?.queries, ...(tableRid ? { [tableRid]: input.query ?? input } : {}) } };
		await kvSet("table-jobs", id, details);
		return json({ jobRid: id, ...details });
	},
};

export default svc;
