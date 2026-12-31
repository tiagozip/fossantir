import { kvGet, kvWriter } from "../db";
import { explicitEdges } from "./dependency-graph";
import { isDataset, linkTypeDefs, resources } from "./store";
import { pipelineInputDatasetsOf } from "../services/pipeline-executor";

export type BuildStatus =
	| "SUCCEEDED"
	| "FAILED"
	| "CANCELED"
	| "RUNNING"
	| "WAITING";

export type BuildRun = {
	buildRid: string;
	jobRid: string;
	datasetRid: string;
	branch: string;
	status: BuildStatus;
	startedAt: string;
	finishedAt: string;
	transactionRid?: string;
	error?: string;
	jobDetails?: string;
};

export const buildRuns: BuildRun[] =
	(await kvGet<BuildRun[]>("build2", "runs")) ?? [];

export const saveBuildRuns = kvWriter("build2", "runs", () => buildRuns);

export const canceledRids: string[] =
	(await kvGet<string[]>("build2", "canceled")) ?? [];

export const saveCanceledRids = kvWriter(
	"build2",
	"canceled",
	() => canceledRids,
);

const ontologyInputDatasetsOf = (datasetRid: string): string[] => {
	const name = resources.find((r) => r.rid === datasetRid)?.name;
	if (!name) return [];
	const inputs = new Set<string>();
	for (const link of linkTypeDefs) {
		if (link.toObjectType !== name) continue;
		const from = resources.find(
			(r) => r.type === "dataset" && r.name === link.fromObjectType,
		);
		if (from && from.rid !== datasetRid && isDataset(from.rid))
			inputs.add(from.rid);
	}
	return [...inputs];
};

const explicitInputDatasetsOf = (datasetRid: string): string[] =>
	explicitEdges()
		.filter((edge) => edge.dependent === datasetRid && isDataset(edge.dependency))
		.map((edge) => edge.dependency);

export const inputDatasetsOf = (datasetRid: string): string[] => [
	...new Set([
		...pipelineInputDatasetsOf(datasetRid),
		...ontologyInputDatasetsOf(datasetRid),
		...explicitInputDatasetsOf(datasetRid),
	]),
];
