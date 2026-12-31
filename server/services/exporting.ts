import { kvGet, kvSet, pg } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { commitCsv, toCsv } from "../lib/dataset-write";
import { markingsOf, assertMarkingAccess } from "../lib/markings-enforce";
import { currentUser } from "../lib/current-user";
import { branches, byRid, flush, transactions } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import catalog from "./foundry-catalog";
import { regionOf, sheetForExport } from "./fusion";

type Input = { documentRid: string; regionId?: string; sheetId?: string; exportDatasetRid?: string; exportDatasetName?: string; parentRid?: string; branch?: string; exportDatasetBranch?: string; firstRowIsHeader?: boolean };
type Export = { documentRid: string; sourceId: string; sourceType: string; datasetRid: string; branch: string; transactionRid: string; fingerprint: string; firstRowIsHeader?: boolean };
const prefix = "/ai-fde/api/exporting";
const namespace = "fusion-exports";
const keyOf = (input: Input, type: string) => `${input.documentRid}:${type}:${type === "region" ? input.regionId : input.sheetId}`;
const fingerprint = (value: unknown) => new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex");
const dataOf = async (input: Input, type: string) => {
	if (type === "region") {
		const region = regionOf(input.documentRid, input.regionId!);
		if (!region) return undefined;
		return { names: region.columns.map((column) => column.header), rows: region.rows.map((row) => region.columns.map((column) => row.values[column.id] ?? "")) };
	}
	const data = await sheetForExport(input.documentRid, input.sheetId!);
	if (!data) return undefined;
	const names = input.firstRowIsHeader && data.length ? data.shift()!.map((value, i) => String(value ?? `column_${i + 1}`)) : Array.from({ length: data[0]?.length ?? 0 }, (_, i) => `column_${i + 1}`);
	return { names, rows: data };
};

const materialize = async (input: Input, type: string, update: boolean, ctx: Ctx) => {
	const sourceId = type === "region" ? input?.regionId : input?.sheetId;
	if (typeof input?.documentRid !== "string" || typeof sourceId !== "string") return invalidArgument();
	await assertAccess(input.documentRid, READ);
	await assertMarkingAccess(currentUser(), input.documentRid);
	const data = await dataOf(input, type);
	if (!data) return resourceNotFound("Fusion:ExportSourceNotFound", { documentRid: input.documentRid, sourceId });
	if (!data.names.length || new Set(data.names).size !== data.names.length) return invalidArgument(undefined, { message: "export column names must be nonempty and unique" });
	const prior = await kvGet<Export>(namespace, keyOf(input, type));
	const requested = input.exportDatasetRid ?? (update ? prior?.datasetRid : undefined);
	if (update && !requested) return invalidArgument();
	let datasetRid = requested;
	if (datasetRid) {
		if (byRid(datasetRid)?.type !== "dataset") return resourceNotFound(undefined, { datasetRid });
		await assertAccess(datasetRid, WRITE);
	} else {
		if (typeof input.exportDatasetName !== "string" || typeof input.parentRid !== "string") return invalidArgument();
		const path = "/foundry-catalog/api/catalog/createDatasetWithParent";
		const response = await catalog.handle({ ...ctx, path, body: async () => ({ name: input.exportDatasetName, parentRid: input.parentRid }) });
		if (!response || !response.ok) return response;
		datasetRid = (await response.json()).rid;
	}
	const target = datasetRid ? byRid(datasetRid) : undefined;
	if (!target) return resourceNotFound(undefined, { datasetRid });
	target.markings = [...new Set([...(target.markings ?? []), ...markingsOf(input.documentRid)])];
	const branch = input.exportDatasetBranch ?? input.branch ?? prior?.branch ?? "master";
	if (!branches.some((item) => item.datasetRid === target.rid && item.id === branch)) branches.push({ id: branch, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: target.rid, parentBranchId: null, createdAt: new Date().toISOString() });
	const transactionRid = commitCsv(target.rid, branch, "SNAPSHOT", toCsv(data.names, data.rows), data.names.map((name) => ({ name, type: "STRING", nullable: true })));
	await flush();
	const value: Export = { documentRid: input.documentRid, sourceId, sourceType: type, datasetRid: target.rid, branch, transactionRid, fingerprint: fingerprint(data), firstRowIsHeader: input.firstRowIsHeader };
	await kvSet(namespace, keyOf(input, type), value);
	return json(value);
};

const handle = async (ctx: Ctx) => {
	if (ctx.method !== "POST") return undefined;
	const relative = ctx.path.slice(ctx.path.indexOf("/exporting") + "/exporting".length);
	if (!["/export-region", "/export-sheet", "/update-region", "/update-sheet", "/stale-dataset-exports"].includes(relative)) return undefined;
	const input = await ctx.body();
	if (relative !== "/stale-dataset-exports") return materialize(input, relative.endsWith("region") ? "region" : "sheet", relative.startsWith("/update"), ctx);
	const documentRids = Array.isArray(input) ? input : input?.documentRids ?? (input?.documentRid ? [input.documentRid] : undefined);
	if (!Array.isArray(documentRids) || documentRids.some((rid) => typeof rid !== "string")) return invalidArgument();
	const records = await pg`select value from kv where namespace = ${namespace}`;
	const stale: Export[] = [];
	for (const row of records) {
		const item = row.value as Export;
		if (!documentRids.includes(item.documentRid)) continue;
		await assertAccess(item.documentRid, READ);
		const data = await dataOf({ documentRid: item.documentRid, regionId: item.sourceId, sheetId: item.sourceId, firstRowIsHeader: item.firstRowIsHeader }, item.sourceType);
		const latest = transactions.filter((transaction) => transaction.datasetRid === item.datasetRid && transaction.branchId === item.branch && transaction.status === "COMMITTED").at(-1);
		if (!data || fingerprint(data) !== item.fingerprint || latest?.rid !== item.transactionRid) stale.push(item);
	}
	return json(stale);
};

export default { name: "exporting", prefix, handle } satisfies Service;
export const fusionExporting = { name: "fusion-exporting", prefix: "/fusion/api/exporting", handle } satisfies Service;
