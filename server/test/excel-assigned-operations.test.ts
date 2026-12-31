import { expect, test } from "bun:test";
import { migrate } from "../db";
import { me, resources } from "../lib/store";
import type { Ctx, Service } from "../router";
import * as XLSX from "xlsx";
import conversion from "../services/foundry-file-conversion";

await migrate();
const call = async (service: Service, path: string, method: string, value?: unknown, raw?: Uint8Array) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method, body: raw }), body: async () => value ?? {} } as Ctx);
	expect(response).toBeDefined();
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? null : await response.json();
};

test("excel options compute sheets and existing import writes dataset state", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	resources.push({ rid, name: "excel target", type: "dataset", parent: null, createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const csv = new TextEncoder().encode("name,count\nalpha,7\n");
	const options = await call(conversion, "/foundry-file-conversion/api/excel/v2/import/options?fileName=rows.csv", "POST", undefined, csv);
	expect(options.sheetNames).toEqual(["Sheet1"]);
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["a"], [1]]), "First");
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["b"], [2]]), "Second");
	const workbook = new Uint8Array(XLSX.write(book, { bookType: "xlsx", type: "array" }) as ArrayBuffer);
	const workbookOptions = await call(conversion, "/foundry-file-conversion/api/excel/v2/import/options?fileName=rows.xlsx", "POST", undefined, workbook);
	expect(workbookOptions.sheetNames).toEqual(["First", "Second"]);
	await call(conversion, `/foundry-file-conversion/api/excel/v2/import/existing/datasets/${rid}?fileName=rows.csv`, "POST", undefined, csv);
	const { filesOf, schemaOf } = await import("../lib/store");
	expect(filesOf(rid).at(-1)?.content).toContain("alpha,7");
	expect(schemaOf(rid, "master")?.fields[1].type).toBe("INTEGER");
	await call(conversion, `/foundry-file-conversion/api/excel/v2/import/existing/datasets/${rid}?fileName=rows.xlsx&branchId=analysis&selectedSheet=Second`, "POST", undefined, workbook);
	expect(filesOf(rid).at(-1)?.content).toContain("b\n2");
	expect(schemaOf(rid, "analysis")?.fields[0].name).toBe("b");
	const { pg } = await import("../db");
	const rows = await pg`select status from transactions where dataset_rid = ${rid} and branch_id = 'analysis'`;
	expect(rows).toEqual([{status: "COMMITTED"}]);
});
