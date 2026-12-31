import { expect, test } from "bun:test";
import { kvGet } from "../db";
import type { Ctx } from "../router";
import service from "../services/magritte-coordinator";

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input } satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};

test("CDC extract definitions persist and support update, bulk, source filtering and delete", async () => {
	const sourceId = `source-${crypto.randomUUID()}`;
	const config = { cdcStreamingSourceAdapter: { type: "postgres" }, tables: ["orders"] };
	expect((await call("/cdc/extract", "POST", { sourceId })).status).toBe(400);
	expect((await call("/cdc/extract/ri.magritte.main.streaming-extract.missing")).status).toBe(404);
	expect((await call("/cdc/extract/ri.magritte.main.streaming-extract.missing", "DELETE")).status).toBe(404);
	const first = await call("/cdc/extract", "POST", { sourceId, cdcStreamingExtractConfig: config });
	expect(first.status).toBe(200);
	const id = first.body.streamingExtractId;
	const other = (await call("/cdc/extract", "POST", { sourceId: `other-${sourceId}`, cdcStreamingExtractConfig: config })).body;
	try {
		expect((await call(`/cdc/extract/${id}`)).body.cdcStreamingExtractConfig.tables).toEqual(["orders"]);
		const updated = { ...config, tables: ["customers"] };
		expect((await call(`/cdc/extract/${id}`, "POST", { cdcStreamingExtractConfig: updated })).status).toBe(200);
		expect((await call(`/cdc/extract/${id}`)).body.cdcStreamingExtractConfig).toEqual(updated);
		const bulk = (await call("/cdc/extracts/cdc/get-bulk", "POST", [id, "missing"])).body;
		expect(Object.keys(bulk)).toEqual([id]);
		expect(bulk[id].cdcStreamingExtractConfig).toEqual(updated);
		const bySource = (await call(`/cdc/extracts/source/${sourceId}`)).body;
		expect(bySource.map((value: { streamingExtractId: string }) => value.streamingExtractId)).toEqual([id]);
		const persisted = await kvGet<Array<{ rid: string; cdcStreamingExtractConfig: unknown }>>("magritte-coordinator", "extracts");
		expect(persisted?.find((extract) => extract.rid === id)?.cdcStreamingExtractConfig).toEqual(updated);
		expect((await call(`/cdc/extract/${id}`, "DELETE")).status).toBe(200);
		expect((await call(`/cdc/extract/${id}`)).status).toBe(404);
		expect((await call(`/cdc/extracts/source/${sourceId}`)).body).toEqual([]);
	} finally {
		await call(`/cdc/extract/${other.streamingExtractId}`, "DELETE");
	}
});
