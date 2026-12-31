import { expect, test } from "bun:test";
import service from "../services/ai-fde";
import { kvGet } from "../db";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("workbook create variants, sheets, sources, duplication and deletion", async () => {
	for (const path of ["/workbook/v1/create", "/workbook/v1/create/v2", "/workbook/v1/create/v3", "/workbook/v1/create-autosaved", "/workbook/v1/create-autosaved/v2"]) {
		const rid = await call("POST", path, { documentName: path });
		expect(rid).toStartWith("ri.fusion.main.document.");
		expect((await call("GET", `/workbook/v1/${rid}/sheets`)).sheets).toEqual([]);
		await call("DELETE", `/workbook/v1/delete/${rid}`);
	}
	const rid = await call("POST", "/workbook/v1/create/v3", { documentName: "Workbook A" });
	const sheet = await call("POST", `/workbook/v1/${rid}/sheets/create`, { name: "First" });
	const second = await call("POST", `/workbook/v1/${rid}/sheets/create`, { name: "Second" });
	expect((await call("GET", `/workbook/v1/${rid}/sheets`)).sheets.map((item: { name: string }) => item.name)).toEqual(["First", "Second"]);
	await call("POST", `/workbook/v1/${rid}/sheets/rename`, { renames: [{ sheetId: sheet.sheetId, newName: "Renamed" }] });
	expect((await call("GET", `/workbook/v1/${rid}/sheets`)).sheets[0].name).toBe("Renamed");
	await call("POST", `/workbook/v1/${rid}/sources/update`, { datasetRids: ["dataset-A"] });
	expect((await kvGet<{ sources: { datasetRids: string[] } }>("fusion-workbook-v1", rid))?.sources.datasetRids).toEqual(["dataset-A"]);
	const copy = await call("POST", `/workbook/v1/duplicate/${rid}`);
	const copy2 = await call("POST", "/workbook/v1/duplicateV2", { documentRid: rid, documentName: "Copy 2" });
	expect((await call("GET", `/workbook/v1/${copy}/sheets`)).sheets[0].name).toBe("Renamed");
	expect((await kvGet<{ sources: { datasetRids: string[] } }>("fusion-workbook-v1", copy))?.sources.datasetRids).toEqual(["dataset-A"]);
	expect((await call("GET", `/workbook/v1/${copy2}/sheets`)).sheets).toHaveLength(2);
	await call("DELETE", `/workbook/v1/${rid}/sheets/${sheet.sheetId}`);
	expect((await call("GET", `/workbook/v1/${rid}/sheets`)).sheets.map((item: { sheetId: string }) => item.sheetId)).toEqual([second.sheetId]);
	await call("DELETE", `/workbook/v1/${rid}/sheets/delete`, { sheetIds: [second.sheetId] });
	expect((await call("GET", `/workbook/v1/${rid}/sheets`)).sheets).toEqual([]);
	await call("DELETE", `/workbook/v1/delete/${rid}`);
	const missing = await service.handle({ method: "GET", path: `/ai-fde/api/workbook/v1/${rid}/sheets`, url: new URL(`http://localhost/ai-fde/api/workbook/v1/${rid}/sheets`), req: new Request(`http://localhost/ai-fde/api/workbook/v1/${rid}/sheets`), body: async () => ({}) });
	expect(missing?.status).toBe(404);
});
