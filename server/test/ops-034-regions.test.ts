import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import { create } from "../services/fusion";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return { status: response.status, data: await response.json() };
};

test("region rows upsert, filter and synchronize into the sheet", async () => {
	const doc = create("inventory", "ri.compass.main.folder.proj-demo");
	const created = await call("POST", `/regions/v1/${doc}/region`, { columnNames: ["Sku", "Quantity"] });
	const id = created.data.regionId;
	const region = (await call("GET", `/regions/v1/${doc}/region/${id}`)).data.region;
	const [sku, qty] = region.columns.map((col: { id: string }) => col.id);
	const path = `/regions/v1/${doc}/region/${id}`;
	const written = await call("POST", `/regions/v1/${doc}/region/${id}/upsert`, { rows: [
		{ keyColId: sku, keyValue: "A1", columnsById: { [qty]: { type: "cellValue", cellValue: { type: "stringValue", stringValue: "4" } } } },
		{ keyColId: sku, keyValue: "B2", columnsById: { [qty]: { type: "cellValue", cellValue: { type: "stringValue", stringValue: "6" } } } },
	] });
	expect(written.status).toBe(200);
	expect(written.data.rowIds).toHaveLength(2);
	const updated = await call("POST", `/regions/v1/${doc}/region/${id}/upsert`, { rows: [{ keyColId: sku, keyValue: "A1", columnsById: { [qty]: { type: "cellValue", cellValue: { type: "stringValue", stringValue: "9" } } } }] });
	expect(updated.data.rowIds).toEqual([written.data.rowIds[0]]);
	expect((await call("POST", `/regions/v1/${doc}/region/${id}/rows`, { rowIds: [written.data.rowIds[0]] })).data.rows[0].values).toEqual({ [sku]: "A1", [qty]: "9" });
	expect((await call("POST", `/regions/v1/${doc}/region/${id}/rows/all`)).data.rows).toHaveLength(2);
	const byKey = await call("POST", `/regions/v1/${doc}/region/${id}/rows-by-key-value`, { columnId: sku, value: "B2" });
	expect(byKey.data.rows.map((r: { rowId: string }) => r.rowId)).toEqual([written.data.rowIds[1]]);
	const append = await call("POST", `/regions/v1/${doc}/region/${id}/append`, { rows: [{ values: { [sku]: "C3", [qty]: "11" } }] });
	expect(append.data.rows[0].values[sku]).toBe("C3");
	const changed = await call("POST", `/regions/v1/${doc}/region/${id}/update`, { rowId: append.data.rowIds[0], values: { [qty]: "12" } });
	expect(changed.data.values[qty]).toBe("12");
	expect((await call("POST", `/regions/v1/${doc}/region/${id}/rows`, { rowIds: [append.data.rowIds[0]] })).data.rows[0].values[qty]).toBe("12");
	const columns = await call("POST", path, { columnNames: ["Sku", "Quantity", "Checked"] });
	expect(columns.data.region.columns.map((c: { header: string }) => c.header)).toEqual(["Sku", "Quantity", "Checked"]);
	const synced = await call("POST", `/regions/v1/${doc}/sync-region/${id}`, { columnNames: ["Sku", "Quantity", "Checked", "Location"] });
	expect(synced.data.region.columns.map((c: { header: string }) => c.header)).toEqual(["Sku", "Quantity", "Checked", "Location"]);
	expect(synced.data.region.rowCount).toBe(3);
	const readback = await call("GET", `/regions/v1/${doc}/region/${id}`);
	expect(readback.data.region.columns.map((c: { header: string }) => c.header)).toContain("Location");
	expect((await call("POST", `/regions/v1/${doc}/region/${id}/rows-by-key-value`, { columnId: sku, value: "missing" })).data.rows).toEqual([]);
});
