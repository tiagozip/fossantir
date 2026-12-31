import { kvGet } from "../db";
import { visibilityFor } from "../lib/access";
import type { BuildRun } from "../lib/build-runs";
import { json, type Service } from "../router";
import { runs } from "./job-tracker";

const prefix = "/job-tracker/api/searchV3";
type Run = ReturnType<typeof runs>[number];
type Query = { type?: string; and?: { queries?: Query[] }; or?: { queries?: Query[] }; not?: Query; filter?: Record<string, { values?: string[] }> };
type Request = { query?: Query; sortSpecs?: { type?: string; direction?: string }[]; pageSizeHint?: number; pageToken?: string };

const fieldOf: Record<string, (run: Run) => string[]> = {
	jobOutputRid: (run) => [run.datasetRid],
	jobInputRid: (run) => run.inputDatasetRids,
	jobStatus: (run) => [run.status],
	buildRid: (run) => [run.buildId],
	jobRid: (run) => [run.jobId],
	branch: (run) => [run.branch],
};

const matches = (run: Run, query?: Query): boolean => {
	if (!query) return true;
	if (query.and) return (query.and.queries ?? []).every((item) => matches(run, item));
	if (query.or) return (query.or.queries ?? []).some((item) => matches(run, item));
	if (query.not) return !matches(run, query.not);
	return Object.entries(query.filter ?? {}).every(([field, filter]) => {
		if (field === "type") return true;
		const values = filter?.values ?? [];
		const actual = fieldOf[field]?.(run);
		return !!actual && (!values.length || actual.some((value) => values.includes(value)));
	});
};

const search = (all: Run[], request: Request) => {
	const sort = request.sortSpecs?.[0];
	const key = sort?.type === "BY_STARTED_TIME" ? "startedTime" : "finishedTime";
	const direction = sort?.direction === "ASCENDING" ? 1 : -1;
	const found = all.filter((run) => matches(run, request.query)).sort((a, b) => direction * a[key].localeCompare(b[key]));
	const offset = Math.max(0, Number(request.pageToken ?? 0) || 0);
	const size = Math.max(1, Math.min(Number(request.pageSizeHint ?? 100) || 100, 1000));
	const page = found.slice(offset, offset + size);
	return {
		jobs: page.map((run) => ({ jobId: run.jobId, jobRid: run.jobId, buildRid: run.buildId, status: run.status, outputDatasetRids: [run.datasetRid], inputDatasetRids: run.inputDatasetRids, branch: run.branch, startedTime: run.startedTime, finishedTime: run.finishedTime })),
		nextPageToken: offset + size < found.length ? String(offset + size) : null,
	};
};

const svc: Service = {
	name: "job-search-v3",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (method !== "POST") return undefined;
		const stored = (await kvGet<BuildRun[]>("build2", "runs")) ?? [];
		const visible = await visibilityFor();
		const all = [...runs(), ...stored.filter((run) => !runs().some((item) => item.jobId === run.jobRid)).map((run) => ({ buildId: run.buildRid, jobId: run.jobRid, datasetRid: run.datasetRid, inputDatasetRids: [], branch: run.branch, status: run.status, startedTime: run.startedAt, finishedTime: run.finishedAt, transactionRid: run.transactionRid ?? "" }))].filter((run) => visible(run.datasetRid));
		if (rest === "/jobs") return json(search(all, ((await body()) ?? {}) as Request));
		if (rest !== "/jobs/bulk") return undefined;
		const input = await body();
		return Array.isArray(input) ? json(input.map((request) => search(all, request as Request))) : json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	},
};

export default svc;
