import { expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { kvGet } from "../db";
import { currentUser } from "../lib/current-user";
import { byRid, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { putBlob } from "../services/blobster";
import { fusionFileConversionSocket } from "../services/fusion-file-conversion";
import markings from "../services/markings";

const call = async (path: string, method = "GET", status = 200, base = "/fusion/api", raw?: Uint8Array) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, { method, ...(raw ? { body: raw } : {}) }), url, url.pathname);
	expect(response?.status).toBe(status);
	return response?.json();
};

test("fusion imports persisted salt workbooks through each client route", async () => {
	await loadServices();
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["fruit", "count"], ["pear", 7]]), "Inventory");
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["total"], [14]]), "Summary");
	const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
	const saltRid = `ri.blobster.main.file.${crypto.randomUUID()}`;
	await putBlob(saltRid, bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
	for (const route of ["/excel/import-from-salt", "/excel/import-from-salt/v2", "/excel/trigger-import-from-salt"]) {
		const result = await call(`${route}?filename=Inventory.xlsx&saltRid=${saltRid}&parent=ri.compass.main.folder.proj-demo`, "POST");
		expect(result.totalSheets).toBe(2);
		const loaded = await call(`/ot/artifact/_get/${result.documentRid}`);
		expect(JSON.stringify(loaded.object)).toContain("pear");
		expect(JSON.stringify(loaded.object)).toContain("Inventory");
		expect(loaded.object.sheets.sheet2.name).toBe("Summary");
		expect(JSON.stringify(await kvGet("fusion", result.documentRid))).toContain("pear");
		await call(`/documents/${result.documentRid}`, "DELETE");
	}
	for (const route of ["/excel/import-from-salt", "/excel/import-from-salt/v2", "/excel/trigger-import-from-salt"]) {
		const result = await call(`${route}?filename=External.xlsx&saltRid=${saltRid}`, "POST", 200, "/fusion-file-conversion/api");
		expect(result.totalSheets).toBe(2);
		const loaded = await call(`/ot/artifact/_get/${result.documentRid}`);
		expect(JSON.stringify(loaded.object)).toContain("pear");
		expect(loaded.object.sheets.sheet2.name).toBe("Summary");
		await call(`/documents/${result.documentRid}`, "DELETE");
	}
	expect(await call("/excel/ping")).toBe("pong");
	expect(await call("/excel/ping", "GET", 200, "/fusion-file-conversion/api")).toBe("pong");
	const unknown = new URL(`http://localhost/fusion-file-conversion/api/excel/import-from-salt/unknown?saltRid=${saltRid}`);
	expect(await dispatch(new Request(unknown, { method: "POST" }), unknown, unknown.pathname)).toBeUndefined();
	const uploadId = await call("/excel/trigger-import?filename=Direct.xlsx", "POST", 200, "/fusion-file-conversion/api", bytes);
	const events: { type: string; importCompleted?: { documentRid: string } }[] = [];
	fusionFileConversionSocket.open({ data: { uploadId }, send: (message: string) => events.push(JSON.parse(message)), close: () => {} } as never);
	expect(events.map((event) => event.type)).toEqual(["totalSheets", "completedSheets", "importCompleted"]);
	const imported = events[2].importCompleted?.documentRid;
	const loaded = await call(`/ot/artifact/_get/${imported}`);
	expect(loaded.object.sheets.sheet1.name).toBe("Inventory");
	expect(JSON.stringify(loaded.object.sheets.sheet1.stringMap)).toContain("pear");
	await call(`/documents/${imported}`, "DELETE");
	const direct = await call("/excel/trigger-import?filename=DirectFusion.xlsx", "POST", 200, "/fusion/api", bytes);
	expect(JSON.stringify((await call(`/ot/artifact/_get/${direct.documentRid}`)).object)).toContain("pear");
	await call(`/documents/${direct.documentRid}`, "DELETE");
	await call("/excel/import-from-salt?saltRid=missing", "POST", 404);
	await call("/excel/import-from-salt/v2", "POST", 400, "/fusion-file-conversion/api");
	const otherBook = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(otherBook, XLSX.utils.aoa_to_sheet([["fruit"], ["plum"]]), "Different");
	const otherRid = `ri.blobster.main.file.${crypto.randomUUID()}`;
	await putBlob(otherRid, new Uint8Array(XLSX.write(otherBook, {type:"array", bookType:"xlsx"}) as ArrayBuffer), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
	const mark = async (path: string, method: string, value: unknown) => {
		const url = new URL(`http://localhost${markings.prefix}${path}`);
		const response = await markings.handle({url, path: url.pathname, method, req: new Request(url, {method}), body: async () => value});
		expect(response?.ok).toBe(true);
		return response?.status === 204 ? undefined : response?.json();
	};
	const category = (await mark("/categories/v2", "POST", {displayName: crypto.randomUUID()})).category;
	const marking = (await mark(`/categories/${category.id}/markings/v2`, "POST", {displayName: "Imported", principalIdsToGrant: [currentUser().id]})).marking;
	const other = await call(
		`/excel/import-from-salt/v2?filename=Other.xlsx&saltRid=${otherRid}&parent=ri.compass.main.folder.proj-demo&markings=${marking.id}`,
		"POST",
		200,
		"/fusion-file-conversion/api",
	);
	expect(other.totalSheets).toBe(1);
	expect(byRid(other.documentRid)?.name).toBe("Other");
	expect(byRid(other.documentRid)?.parent).toBe("ri.compass.main.folder.proj-demo");
	expect(byRid(other.documentRid)?.markings).toContain(marking.id);
	const different = await call(`/ot/artifact/_get/${other.documentRid}`);
	expect(JSON.stringify(different.object)).toContain("plum");
	expect(JSON.stringify(different.object)).not.toContain("pear");
	await call(`/documents/${other.documentRid}`, "DELETE");
	await mark(`/categories/${category.id}`, "DELETE", undefined);
});

test("direct workbook uploads keep the markings chosen in the upload dialog", async () => {
	await loadServices();
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["secret"]]), "Sheet");
	const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
	const marking = crypto.randomUUID();
	const before = new Set(resources.map(({ rid }) => rid));
	await call(`/excel/trigger-import/v2?filename=Marked.xlsx&parent=ri.compass.main.folder.proj-demo&markings=${marking}`, "POST", 200, "/fusion-file-conversion/api", bytes);
	const created = resources.filter(({ rid, name }) => !before.has(rid) && name === "Marked");
	expect(created.map((resource) => resource.markings)).toEqual([[marking]]);
});
