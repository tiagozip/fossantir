import { kvSet, migrate, pg } from "../db";

export type BackingDataset = { datasetRid: string; branch?: string; assumedMarkings?: string[] };
export type DatasetView = {
	viewDatasetRid: string;
	branch: string;
	backingDatasets: BackingDataset[];
	additionalInputs: unknown[];
	autoUpdate: boolean;
	primaryKey?: { columns: string[]; resolution?: { duplicate?: { resolutionStrategy?: { latestWinsMultipleColumns?: { orderingColumns?: string[] } }; deletionColumn?: string } } };
	transactionRid?: string;
	rowCount?: number;
};

const namespace = "dataset-views";
const keyOf = (rid: string, branch: string) => JSON.stringify([rid, branch]);
await migrate();
const views = new Map<string, DatasetView>(
	(await pg`select key, value from kv where namespace = ${namespace}`).map(row => [row.key, row.value]),
);

export const datasetViewOf = (rid: string, branch = "master") => views.get(keyOf(rid, branch));
export const unionInputsOf = (rid: string, branch = "master") => {
	const view = datasetViewOf(rid, branch);
	return view && !view.primaryKey?.columns.length ? view.backingDatasets : undefined;
};

export const saveDatasetView = async (view: DatasetView) => {
	const key = keyOf(view.viewDatasetRid, view.branch);
	await kvSet(namespace, key, view);
	views.set(key, view);
};

export const deleteDatasetView = async (rid: string, branch: string) => {
	const key = keyOf(rid, branch);
	await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
	views.delete(key);
};

export const viewDependsOn = (input: BackingDataset, target: BackingDataset, seen = new Set<string>()): boolean => {
	const branch = input.branch ?? "master";
	if (input.datasetRid === target.datasetRid && branch === target.branch) return true;
	const key = keyOf(input.datasetRid, branch);
	if (seen.has(key)) return false;
	seen.add(key);
	return (datasetViewOf(input.datasetRid, branch)?.backingDatasets ?? []).some(backing => viewDependsOn(backing, target, seen));
};
