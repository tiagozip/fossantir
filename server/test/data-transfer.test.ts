import { expect, test } from "bun:test";
import { migrate } from "../db";
import service from "../services/data-transfer";

await migrate();
const id = crypto.randomUUID();
const call = async (action: string, method = "PUT", data?: unknown) => {
	const paths: Record<string, string> = {
		supportedDataTransferFormats: "/ai-fde/api/data-transfer/supportedDataTransferFormats",
		enrichDataTransfer: "/ai-fde/api/data-transfer/enrichDataTransfer",
		batchEnrichDataTransfer: "/ai-fde/api/data-transfer/batchEnrichDataTransfer",
		startServerSideDataTransfer: "/ai-fde/api/data-transfer/startServerSideDataTransfer",
		batchStartServerSideDataTransfer: "/ai-fde/api/data-transfer/batchStartServerSideDataTransfer",
		getServerSideDataTransfer: "/ai-fde/api/data-transfer/getServerSideDataTransfer",
	};
	const url = new URL(paths[action], "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`unhandled ${action}`);
	return response;
};

test("formats, MIME enrichment, batch errors and persisted server-side transfers", async () => {
	const formats = await (await call("supportedDataTransferFormats", "GET")).json();
	expect(formats).toContain("application/json");
	const enriched = await (await call("enrichDataTransfer", "PUT", { dataTransfer: { "application/json": "{\"x\":4}" } })).json();
	expect(enriched.dataTransfer["text/plain"]).toContain('"x": 4');
	const batch = await (await call("batchEnrichDataTransfer", "PUT", { dataTransfers: [{ "text/plain": "hello" }, { "application/json": "invalid" }] })).json();
	expect(batch.dataTransfers[0].dataTransfer["application/json"]).toBe('"hello"');
	expect(batch.dataTransfers[1].errors[0].format).toBe("application/json");
	expect((await call("startServerSideDataTransfer", "PUT", { dataTransferId: id, dataTransfer: { "text/plain": "stored" } })).status).toBe(200);
	expect((await (await call("getServerSideDataTransfer", "PUT", { dataTransferId: id })).json()).dataTransfer["application/json"]).toBe('"stored"');
	expect((await (await call("batchStartServerSideDataTransfer", "PUT", { dataTransfers: { [`${id}-2`]: { "text/plain": "second" } } })).json()).dataTransferErrors).toEqual({});
	expect((await (await call("getServerSideDataTransfer", "PUT", { dataTransferId: `${id}-2` })).json()).dataTransfer["text/plain"]).toBe("second");
	expect((await call("getServerSideDataTransfer", "PUT", { dataTransferId: "missing" })).status).toBe(404);
});
