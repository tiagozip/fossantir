import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { files } from "../lib/store";
import service from "../services/exporting";
import { appendRows, create, createRegion, fillFromWorkbook, updateRow } from "../services/fusion";

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => input });
	expect(response?.status).toBe(200);
	return response!.json();
};
const csvOf = (rid: string) => files.find((file) => file.transactionRid === rid)?.content;

test("export region writes a dataset snapshot and updates detect stale data", async () => {
	const documentRid = create("Export region");
	const region = (await createRegion(documentRid, { columnNames: ["name", "qty"] }))!;
	const appended = await appendRows(documentRid, region.id, [{ name: "ana", qty: "3" }]);
	const input = { documentRid, regionId: region.id, exportDatasetName: `region-${crypto.randomUUID()}`, parentRid: "ri.compass.main.folder.proj-demo" };
	const published = await call("/exporting/export-region", input);
	expect(csvOf(published.transactionRid)).toBe("name,qty\nana,3\n");
	expect(await call("/exporting/stale-dataset-exports", [documentRid])).toEqual([]);
	await updateRow(documentRid, region.id, appended![0].rowId, { qty: "7" });
	expect((await call("/exporting/stale-dataset-exports", { documentRids: [documentRid] }))[0].datasetRid).toBe(published.datasetRid);
	const updated = await call("/exporting/update-region", { ...input, exportDatasetRid: published.datasetRid });
	expect(csvOf(updated.transactionRid)).toBe("name,qty\nana,7\n");
	expect(updated.transactionRid).not.toBe(published.transactionRid);
	expect(await kvGet("fusion-exports", `${documentRid}:region:${region.id}`)).toMatchObject({ transactionRid: updated.transactionRid });
});

test("sheet export evaluates sheet cells and refreshes the target dataset", async () => {
	const documentRid = create("Export sheet");
	expect(await fillFromWorkbook(documentRid, [{ name: "Data", content: "name,qty\nbea,4\n" }])).toBe(true);
	const input = { documentRid, sheetId: "sheet1", firstRowIsHeader: true, exportDatasetName: `sheet-${crypto.randomUUID()}`, parentRid: "ri.compass.main.folder.proj-demo" };
	const published = await call("/exporting/export-sheet", input);
	expect(csvOf(published.transactionRid)).toBe("name,qty\nbea,4\n");
	const updated = await call("/exporting/update-sheet", { ...input, exportDatasetRid: published.datasetRid });
	expect(csvOf(updated.transactionRid)).toBe("name,qty\nbea,4\n");
	expect(updated.transactionRid).not.toBe(published.transactionRid);
});
