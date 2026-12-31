import { expect, test } from "bun:test";
import fforms from "../services/fforms";
import fusion, { create } from "../services/fusion";

const call = async (
	service: typeof fforms,
	path: string,
	method: string,
	value?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};
const regions = (suffix: string, method = "GET", value?: unknown) =>
	call(fusion, `/fusion/api/regions/v1${suffix}`, method, value);
const forms = (suffix: string, method = "POST", value?: unknown) =>
	call(fforms, `/fforms-server/api${suffix}`, method, value);
const str = (stringValue: string) => ({ type: "stringValue", stringValue });

test("fusion regions serve create, describe, append, update and row reads", async () => {
	const rid = create("Region sheet", "ri.compass.main.folder.proj-demo");
	const doc = encodeURIComponent(rid);
	const created = await regions(`/${doc}/region`, "POST", {
		columnNames: ["Name", "City"],
		regionName: "People",
	});
	expect(created.status).toBe(200);
	const regionId = created.body.regionId as string;
	const listed = await regions(`/${doc}`);
	expect(listed.body.regions).toHaveLength(1);
	const region = (await regions(`/${doc}/region/${regionId}`)).body.region;
	expect(region.columns.map((c: { header: string }) => c.header)).toEqual([
		"Name",
		"City",
	]);
	const [name, city] = region.columns.map((c: { id: string }) => c.id);
	const appended = await regions(`/${doc}/region/${regionId}/append`, "POST", {
		rows: [{ values: { [name]: "Ana", City: "Porto" } }],
	});
	const rowId = appended.body.rowIds[0];
	expect(appended.body.rows[0].values).toEqual({ [name]: "Ana", [city]: "Porto" });
	await regions(`/${doc}/region/${regionId}/update`, "POST", {
		rowId,
		values: { [city]: "Lisboa" },
	});
	const byKey = await regions(
		`/${doc}/region/${regionId}/rows-by-key-value`,
		"POST",
		{ columnId: name, value: "Ana" },
	);
	expect(byKey.body.rows[0].values[city]).toBe("Lisboa");
	const widened = await regions(`/${doc}/region/${regionId}`, "POST", {
		columnNames: ["Name", "City", "Age"],
	});
	expect(widened.body.region.columns).toHaveLength(3);
	const sheet = await call(fusion, `/fusion/api/ot/artifact/_get/${doc}`, "GET");
	expect(JSON.stringify(sheet.body.object)).toContain("Lisboa");
	expect((await regions(`/${doc}/region/nope`)).status).toBe(404);
});

test("fusion-origin forms create, read and update rows through the region", async () => {
	const rid = create("Form sheet", "ri.compass.main.folder.proj-demo");
	const doc = encodeURIComponent(rid);
	const { regionId } = (
		await regions(`/${doc}/region`, "POST", { columnNames: ["Code", "Qty"] })
	).body;
	const [code, qty] = (
		await regions(`/${doc}/region/${regionId}`)
	).body.region.columns.map((c: { id: string }) => c.id);
	const origin = { type: "fusion", fusion: { documentRid: rid, regionId } };
	expect((await forms("/permissions/v1", "GET")).body).toContain("FUSION");
	expect(
		(await forms("/permissions/v1/manage-origin", "POST", origin)).body,
	).toBe(true);
	const { formId } = (
		await forms("/forms/v1/create", "POST", {
			origin,
			parentFolderRid: "ri.compass.main.folder.proj-demo",
			name: "Stock",
		})
	).body;
	const createdEntries = await forms("/entries/v1/bulk/create", "POST", {
		[formId]: [
			{
				type: "fusion",
				fusion: { properties: { [code]: str("A1"), [qty]: str("3") } },
			},
		],
	});
	expect(createdEntries.status).toBe(200);
	const rowId = createdEntries.body[formId][0].fusion.rowId;
	const read = await forms(`/entries/v1/${formId}/get`, "POST", [
		{ type: "fusion", fusion: { rowId } },
	]);
	expect(read.body[0].fusion.entryId).toEqual({ rowId });
	expect(read.body[0].fusion.values[qty].value.stringValue).toBe("3");
	const updated = await forms("/entries/v1/bulk/update", "POST", {
		[formId]: [
			{
				type: "fusionPKey",
				fusionPKey: { pkeyValue: "A1", properties: { [qty]: str("7") } },
			},
		],
	});
	expect(updated.body[formId][0].fusion.rowId).toBe(rowId);
	const byPkey = await forms(`/entries/v1/${formId}/get`, "POST", [
		{ type: "fusionPkey", fusionPkey: { pkeyValue: "A1" } },
	]);
	expect(byPkey.body[0].fusionPkey.values[qty].value.stringValue).toBe("7");
	const bad = await forms("/entries/v1/bulk/create", "POST", {
		[formId]: [{ type: "fusion", fusion: { properties: { nope: str("x") } } }],
	});
	expect(bad.status).toBe(400);
	const missing = await forms("/entries/v1/bulk/update", "POST", {
		[formId]: [{ type: "fusion", fusion: { rowId: "gone", properties: {} } }],
	});
	expect(missing.status).toBe(404);
});
