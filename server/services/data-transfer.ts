import { kvGet, kvSet } from "../db";
import { authorize, READ } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/data-transfer";
type Transfer = Record<string, string>;
type Result = { dataTransfer: Transfer; errors: { format: string; message: string }[] };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const invalid = (message: string) => invalidArgument("DataTransfer:InvalidArgument", { message });
const formats = new Map<string, (value: string, result: Result) => Promise<void>>();
formats.set("application/json", async (value, result) => {
	const decoded = JSON.parse(value);
	result.dataTransfer["text/plain"] ??= typeof decoded === "string" ? decoded : JSON.stringify(decoded, null, 2);
});
formats.set("text/plain", async (value, result) => {
	result.dataTransfer["application/json"] ??= JSON.stringify(value);
});
formats.set("application/x-vnd.fossantir.resource-rids", async (value, result) => {
	const rids = JSON.parse(value);
	if (!Array.isArray(rids) || rids.some((rid) => typeof rid !== "string")) throw new Error("expected resource RIDs");
	const found = [];
	for (const rid of rids) {
		const resource = resources.find((item) => item.rid === rid);
		if (!resource || !(await authorize(rid, READ)).allowed) continue;
		found.push({ rid: resource.rid, name: resource.name, type: resource.type });
	}
	result.dataTransfer["application/json"] = JSON.stringify(found);
	result.dataTransfer["text/plain"] = found.map((item) => item.name).join("\n");
});
const allowedFormats = async () => {
	const disabled = await kvGet<string[]>("data-transfer", "disabled-formats");
	return new Map([...formats].filter(([format]) => !disabled?.includes(format)));
};
const enrich = async (input: unknown, converters: typeof formats): Promise<Result | undefined> => {
	if (!record(input) || Object.values(input).some((value) => typeof value !== "string") || JSON.stringify(input).length > 1000000) return undefined;
	const result: Result = { dataTransfer: { ...input } as Transfer, errors: [] };
	for (const [format, value] of Object.entries(input)) {
		const converter = converters.get(format.split(";")[0]);
		if (!converter) continue;
		try {
			await converter(value as string, result);
		} catch (error) {
			result.errors.push({ format, message: error instanceof Error ? error.message : String(error) });
		}
	}
	return result;
};
const handle = async ({ path, method, body }: Ctx) => {
	const action = path.slice(prefix.length + 1);
	if (action === "supportedDataTransferFormats" && method === "GET") return json([...(await allowedFormats()).keys()].sort());
	if (method !== "PUT" || !["enrichDataTransfer", "batchEnrichDataTransfer", "startServerSideDataTransfer", "batchStartServerSideDataTransfer", "getServerSideDataTransfer"].includes(action)) return undefined;
	const input = await body();
	const namespace = `data-transfer:${currentUser().id}`;
	if (action === "getServerSideDataTransfer") {
		if (typeof input?.dataTransferId !== "string") return invalid("dataTransferId is required");
		const result = await kvGet<Result>(namespace, input.dataTransferId);
		return result ? json(result) : resourceNotFound("DataTransfer:NotFound", { dataTransferId: input.dataTransferId });
	}
	const converters = await allowedFormats();
	if (action === "enrichDataTransfer") {
		const result = await enrich(input?.dataTransfer, converters);
		return result ? json(result) : invalid("dataTransfer must map formats to string values");
	}
	if (action === "batchEnrichDataTransfer") {
		if (!Array.isArray(input?.dataTransfers) || input.dataTransfers.length > 500) return invalid("expected up to 500 dataTransfers");
		const results = await Promise.all(input.dataTransfers.map((transfer: unknown) => enrich(transfer, converters)));
		return results.every(Boolean) ? json({ dataTransfers: results }) : invalid("dataTransfer must map formats to string values");
	}
	if (action === "startServerSideDataTransfer") {
		if (typeof input?.dataTransferId !== "string" || !input.dataTransferId || input.dataTransferId.length > 200) return invalid("dataTransferId is required");
		const result = await enrich(input.dataTransfer, converters);
		if (!result) return invalid("dataTransfer must map formats to string values");
		await kvSet(namespace, input.dataTransferId, result);
		return json({ dataTransferId: input.dataTransferId, errors: result.errors });
	}
	if (!record(input?.dataTransfers) || Object.keys(input.dataTransfers).length > 500) return invalid("expected dataTransfers keyed by ID");
	const results = await Promise.all(Object.entries(input.dataTransfers).map(async ([id, transfer]) => ({ id, result: await enrich(transfer, converters) })));
	if (results.some(({ id, result }) => !id || id.length > 200 || !result)) return invalid("invalid dataTransfer ID or value");
	for (const { id, result } of results) await kvSet(namespace, id, result);
	return json({ dataTransferErrors: Object.fromEntries(results.flatMap(({ id, result }) => result?.errors.length ? [[id, result.errors]] : [])) });
};

export default { name: "data-transfer", prefix, handle } satisfies Service;
