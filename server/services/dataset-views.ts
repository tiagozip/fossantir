import { assertAccess, requireWrite } from "../lib/access";
import { type BackingDataset, type DatasetView, datasetViewOf as load, deleteDatasetView, saveDatasetView as save, viewDependsOn } from "../lib/dataset-view-store";
import { commitCsv, toCsv } from "../lib/dataset-write";
import { isDataset, scheduleFlush, schemaOf, sourceOf } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { json, type Service } from "../router";

const prefix = "/edits/api/views";
const invalid = (message: string) => json({ errorName: "Default:InvalidArgument", parameters: { message } }, 400);
const missing = (rid: string, branch: string) => json({ errorName: "Edits:ViewNotFound", parameters: { viewDatasetRid: rid, branch } }, 404);

const refresh = async (view: DatasetView) => {
	const records: Record<string, unknown>[] = [];
	const fields = new Map<string, NonNullable<ReturnType<typeof schemaOf>>["fields"][number]>();
	for (const backing of view.backingDatasets) {
		const branch = backing.branch ?? "master";
		const result = await execute(scan(backing.datasetRid), { branchId: branch, maxRows: 0 });
		for (const field of schemaOf(backing.datasetRid, branch)?.fields ?? []) fields.set(field.name, field);
		for (const row of result.rows) records.push(Object.fromEntries(result.columns.map((column, i) => [column.name, row[i]])));
	}
	const primary = view.primaryKey;
	const duplicate = primary?.resolution?.duplicate;
	const ordering = duplicate?.resolutionStrategy?.latestWinsMultipleColumns?.orderingColumns ?? [];
	const compare = (a: Record<string, unknown>, b: Record<string, unknown>) => {
		for (const column of ordering) {
			const left = a[column];
			const right = b[column];
			const result = typeof left === "number" && typeof right === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""));
			if (result) return result;
		}
		return 0;
	};
	const keyed = new Map<string, Record<string, unknown>>();
	if (primary?.columns.length) {
		for (const row of records.sort(compare)) keyed.set(JSON.stringify(primary.columns.map((column) => row[column])), row);
	}
	const rows = primary?.columns.length ? [...keyed.values()] : records;
	const active = duplicate?.deletionColumn ? rows.filter((row) => ![true, "true", 1, "1"].includes(row[duplicate.deletionColumn as string] as string)) : rows;
	const names = [...fields.keys()];
	view.transactionRid = commitCsv(view.viewDatasetRid, view.branch, "SNAPSHOT", toCsv(names, active.map((row) => names.map((name) => row[name]))), [...fields.values()]);
	view.rowCount = active.length;
	scheduleFlush();
	await save(view);
	return view;
};

export default {
	name: "dataset-views",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		const get = rest.match(/^\/([^/]+)\/branch\/([^/]+)$/);
		if (get && method === "GET") {
			const rid = decodeURIComponent(get[1]);
			const branch = decodeURIComponent(get[2]);
			await assertAccess(rid);
			const found = load(rid, branch);
			return found ? json(found) : missing(rid, branch);
		}
		if (!((rest === "" && method === "POST") || (["/update", "/primary-key", "/refresh", "/branch"].includes(rest) && method === "POST") || (rest === "/add" && method === "PUT") || (rest === "/branch" && method === "DELETE"))) return undefined;
		const input = await body();
		const rid = input.viewDatasetRid ?? input.viewDatasetLocator?.datasetRid;
		const branch = input.branch ?? "master";
		if (typeof rid !== "string" || typeof branch !== "string" || !isDataset(rid)) return invalid("An existing view dataset and branch are required");
		await requireWrite(rid);
		const existing = load(rid, branch);
		if (rest === "/branch" && method === "DELETE") {
			if (!existing) return missing(rid, branch);
			await deleteDatasetView(rid, branch);
			return json(null);
		}
		if (rest === "/branch") {
			const source = load(rid, input.sourceBranch ?? "master");
			if (!source) return missing(rid, input.sourceBranch ?? "master");
			if (source.backingDatasets.some(backing => viewDependsOn(backing, { datasetRid: rid, branch }))) return invalid("View inputs cannot form a cycle");
			const copied = { ...source, branch };
			await save(copied);
			return json(copied);
		}
		if (rest && !existing) return missing(rid, branch);
		const view: DatasetView = existing ? { ...existing } : { viewDatasetRid: rid, branch, backingDatasets: [], additionalInputs: [], autoUpdate: false };
		if (["", "/update", "/add"].includes(rest)) {
			if (!Array.isArray(input.backingDatasets) || input.backingDatasets.some((backing: BackingDataset) => !backing || !isDataset(backing.datasetRid) || (backing.branch !== undefined && typeof backing.branch !== "string"))) return invalid("Backing datasets must exist and cannot include the view itself");
			view.backingDatasets = rest === "/add" ? [...view.backingDatasets, ...input.backingDatasets] : input.backingDatasets;
			view.additionalInputs = input.additionalInputs ?? view.additionalInputs;
			view.autoUpdate = input.autoUpdate ?? view.autoUpdate;
		}
		if (rest === "/primary-key") {
			if (!Array.isArray(input.primaryKey?.columns) || !input.primaryKey.columns.every((column: unknown) => typeof column === "string")) return invalid("primaryKey.columns must contain column names");
			view.primaryKey = input.primaryKey;
		}
		if (view.backingDatasets.some(backing => viewDependsOn(backing, { datasetRid: rid, branch }))) return invalid("View inputs cannot form a cycle");
		for (const backing of view.backingDatasets) await assertAccess(backing.datasetRid);
		if (view.primaryKey?.columns.length) {
			if (rest === "/refresh" || view.autoUpdate) return json(await refresh(view));
		} else {
			if (view.backingDatasets.some(backing => sourceOf(backing.datasetRid))) return invalid("Live union inputs must be local datasets");
			delete view.transactionRid;
			delete view.rowCount;
		}
		await save(view);
		return json(view);
	},
} satisfies Service;
