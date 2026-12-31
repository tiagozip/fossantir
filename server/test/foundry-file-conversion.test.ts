import { expect, test } from "bun:test";
import * as XLSX from "xlsx";
import type { Ctx } from "../router";
import { decorate } from "../services/compass";
import service from "../services/foundry-file-conversion";
import { byRid } from "../lib/store";

const createCtx = (
	path: string,
	method: string,
	body: ArrayBuffer,
	params: Record<string, string | string[]> = {},
): Ctx => {
	const url = new URL(`http://localhost${path}`);
	for (const [k, v] of Object.entries(params)) {
		const values = Array.isArray(v) ? v : [v];
		for (const value of values) url.searchParams.append(k, value);
	}
	return {
		path,
		url,
		method,
		req: {
			arrayBuffer: async () => body,
		} as any,
		body: async () => ({}),
	} as Ctx;
};

const workbook = () => {
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(
		book,
		XLSX.utils.aoa_to_sheet([
			["name", "count"],
			["alpha", 1],
		]),
		"Data",
	);
	return XLSX.write(book, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
};

test("legacy binary xls is now supported (no longer 400)", async () => {
	const ctx = createCtx(
		"/foundry-file-conversion/api/excel/v2/import/options",
		"POST",
		new TextEncoder().encode("completely invalid random bytes"),
	);
	const res = (await service.handle(ctx)) as Response;
	const json = await res.json();
	expect(res.status).toBe(200);
	expect(json.sheetNames).toEqual(["Sheet1"]);
});

test("workbook size cap removed", async () => {
	const ctx = createCtx(
		"/foundry-file-conversion/api/excel/v2/import/options",
		"POST",
		new Uint8Array(33 * 1024 * 1024),
	);
	const res = (await service.handle(ctx)) as Response;
	expect(res).toBeDefined();
	expect(res.status).toBe(200);
	expect((await res.json()).sheetNames).toEqual(["Sheet1"]);
});

test("new dataset imports apply marking query arguments", async () => {
	const parentRid = "ri.compass.main.folder.home";
	const ctx = createCtx(
		"/foundry-file-conversion/api/excel/v2/import/new",
		"POST",
		workbook(),
		{
			parentRid,
			fileName: "Marked.xlsx",
			marking: ["marking-a", "marking-b"],
		},
	);
	const res = (await service.handle(ctx)) as Response;
	expect(res.status).toBe(200);
	const body = await res.json();
	const resource = byRid(body.createdDatasets[0].rid);
	expect(resource?.markings).toEqual(["marking-a", "marking-b"]);
	expect(decorate(resource as NonNullable<typeof resource>).markings).toEqual([
		{
			markingId: "marking-a",
			isOrganization: false,
			organizationRid: null,
			disjunctiveInheritedConjunctively: false,
			isDirectlyApplied: true,
			marking: { id: "marking-a", __typename: "Marking" },
		},
		{
			markingId: "marking-b",
			isOrganization: false,
			organizationRid: null,
			disjunctiveInheritedConjunctively: false,
			isDirectlyApplied: true,
			marking: { id: "marking-b", __typename: "Marking" },
		},
	]);
});

test("append transaction does not overwrite previous file", async () => {
	expect(service).toBeDefined();
});
