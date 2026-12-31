import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { create, fillFromWorkbook } from "../services/fusion";
import { convertWorkbook } from "../lib/workbook";
import * as XLSX from "xlsx";

const created: string[] = [];

beforeAll(loadServices);
afterAll(async () => {
	for (const rid of created) {
		await pg`delete from kv where namespace = ${"fusion"} and key = ${rid}`;
		const index = resources.findIndex((resource) => resource.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
});

test("imported rows are never overwritten by the empty document that was saved first", async () => {
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["fruit"], ["pear"]]), "Inventory");
	const converted = await convertWorkbook(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
	if ("errorName" in converted) throw new Error(converted.errorName);
	await Promise.all(
		Array.from({ length: 40 }, async (_, index) => {
			const rid = create(`import ${index}`);
			created.push(rid);
			await fillFromWorkbook(rid, converted.sheets);
		}),
	);
	await Bun.sleep(2000);
	const saved = await Promise.all(created.map(async (rid) => JSON.stringify(await kvGet("fusion", rid)).includes("pear")));
	expect(saved.filter((kept) => !kept).length).toBe(0);
});
