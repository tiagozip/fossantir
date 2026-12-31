import { assertAccess, requireWrite } from "./access";
import { invalidArgument, resourceNotFound } from "./conjure";
import { buildRuns, inputDatasetsOf } from "./build-runs";
import { byRid, txnsOf } from "./store";
import { intersection, lineageEdges } from "./dataset-lineage";
import { latestJobRid, resolveBuildGraph, runBuildGraph } from "../services/build2";
import { scheduleDatasetRids } from "../services/scheduler";
import { type Handler, json } from "../router";

const paths = new Set(["/make2", "/make2/preview", "/make2/preview-schedule2", "/make2/schedule-hierarchy"]);

export const monocleMake: Handler = async ({ path, method, body }) => {
	const route = path.slice("/monocle/api".length);
	if (method !== "POST" || !paths.has(route)) return undefined;
	const input = await body();
	const selected = input?.selectedDatasets ?? (typeof input?.scheduleRid === "string" ? scheduleDatasetRids(input.scheduleRid) : undefined);
	if (!Array.isArray(selected) || selected.length === 0 || selected.some((rid: unknown) => typeof rid !== "string")) return invalidArgument("Default:InvalidArgument", { field: "selectedDatasets" });
	const missing = selected.find((rid: string) => byRid(rid)?.type !== "dataset");
	if (missing) return resourceNotFound("Default:NotFound", { datasetRid: missing });
	for (const rid of selected) await assertAccess(rid);
	const branch = typeof input.branch === "string" ? input.branch : "master";
	const targets = input.type === "INBETWEEN" ? [...new Set([...selected, ...intersection(lineageEdges(), selected, "BETWEEN")])].filter((rid) => byRid(rid)?.type === "dataset") : selected;
	const graph = resolveBuildGraph(targets, input.type === "UPSTREAM");
	if (graph.cyclic.length) return invalidArgument("Default:InvalidArgument", { cyclicDatasets: graph.cyclic });
	const specs = graph.order.map((datasetRid) => {
		const latest = buildRuns.findLast((run) => run.datasetRid === datasetRid && run.branch === branch && run.status === "SUCCEEDED");
		const latestData = [datasetRid, ...inputDatasetsOf(datasetRid)].flatMap((rid) => txnsOf(rid).filter((txn) => txn.branchId === branch && txn.status === "COMMITTED")).sort((a, b) => (b.closedAt ?? b.startedAt).localeCompare(a.closedAt ?? a.startedAt))[0];
		const isStale = !latest || Boolean(latestData && (latestData.closedAt ?? latestData.startedAt) > latest.finishedAt);
		return {
			rid: `${latestJobRid(datasetRid) ?? `ri.foundry.main.job.${datasetRid.split(".").at(-1)}.pending`}:spec`, branch, isStale,
			outputDatasets: [{ rid: datasetRid, buildPermission: [] }],
			inputDatasets: inputDatasetsOf(datasetRid).map((rid) => ({ rid })),
		};
	});
	const preview = {
		staleJobSpecs: specs.filter((spec) => spec.isStale).map((spec) => spec.rid),
		nonStaleJobSpecs: specs.filter((spec) => !spec.isStale).map((spec) => spec.rid),
		makePreviewJobSpecs: specs,
	};
	if (route === "/make2/schedule-hierarchy") return json({ ...preview, order: graph.order, dependencies: Object.fromEntries(graph.deps) });
	if (route !== "/make2") return json(preview);
	await requireWrite(...graph.order);
	const result = await runBuildGraph(targets, { branch, includeUpstream: input.type === "UPSTREAM" });
	return json({ buildRid: result.graphRid, builds: result.runs, ...preview });
};
