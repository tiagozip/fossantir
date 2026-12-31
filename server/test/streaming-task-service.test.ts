import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service from "../services/magritte-coordinator";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

test("streaming extracts persist updates, sdk migrations and source indexes", async () => {
	const req = { sourceId: `source-a-${crypto.randomUUID()}`, datasetId: "dataset-a", streamingExtractName: "initial", streamingExtractConfig: { streamingSourceAdapter: { type: "test" } } };
	const rid = (await call("POST", "/streaming/extract", req)).data as string;
	expect(rid).toStartWith("ri.magritte.main.streaming-extract.");
	expect((await call("GET", `/streaming/extract/${rid}`)).data.streamingExtractConfig).toEqual(req.streamingExtractConfig);
	expect((await call("POST", `/streaming/extract/${rid}`, { sourceId: "source-b", streamingExtractName: "updated" })).status).toBe(200);
	expect((await call("POST", "/streaming/extracts/get-bulk", [rid, "missing"])).data[rid].streamingExtractName).toBe("updated");
	const indexes = (await call("POST", "/streaming/extracts/get-for-sources", { sourceIds: [req.sourceId, "source-b"] })).data.streamingExtracts;
	expect(indexes[req.sourceId]).toEqual([]);
	expect(indexes["source-b"]).toEqual([rid]);
	expect((await call("GET", `/streaming/extract/${rid}/sdk`)).data).toBe("legacy");
	expect((await call("POST", `/streaming/extract/${rid}/migrateToNewSdk`)).status).toBe(200);
	expect((await call("GET", `/streaming/extract/${rid}/sdk`)).data).toBe("new");
	const migrated = await kvGet<Array<{ rid: string; sdk: string; sourceId: string; config: { streamingExtractName: string } }>>("magritte-coordinator", "streaming-extracts");
	expect(migrated?.find((extract) => extract.rid === rid)).toMatchObject({ sdk: "new", sourceId: "source-b", config: { streamingExtractName: "updated" } });
	expect((await call("GET", `/streaming/extract/${rid}`)).data.streamingExtractName).toBe("updated");
	expect((await call("POST", `/streaming/extract/${rid}/rollbackToLegacySdk`)).status).toBe(200);
	expect((await call("GET", `/streaming/extract/${rid}/sdk`)).data).toBe("legacy");
	expect((await call("DELETE", `/streaming/extract/${rid}`)).status).toBe(200);
	expect((await call("GET", `/streaming/extract/${rid}`)).status).toBe(404);

	const stored = await kvGet<Array<{ rid: string }>>("magritte-coordinator", "streaming-extracts");
	expect(stored?.some((extract) => extract.rid === rid)).toBe(false);
});
