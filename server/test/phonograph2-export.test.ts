import { expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Service } from "../router";
import objectSets from "../services/object-set-service";
import exporter from "../services/phonograph2-export";

registerExtraSeed();

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => body,
	});
	return response as Response;
};

const tempSet = async (objectSet: unknown) => {
	const response = await call(
		objectSets,
		"POST",
		"/object-set-service/api/objectSets/temporary",
		{ objectSet, timeToLive: "ONE_HOUR" },
	);
	return ((await response.json()) as { objectSetRid: string }).objectSetRid;
};

const customers = { type: "base", base: { objectTypeId: "customers" } };

test("exports an object set to a readable workbook", async () => {
	const rid = await tempSet(customers);
	const response = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/export-object-set-to-excel-v2",
		{ temporaryObjectSetRid: rid },
	);
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toContain("spreadsheetml");
	const book = XLSX.read(new Uint8Array(await response.arrayBuffer()));
	expect(book.SheetNames.length).toBe(1);
	const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
		book.Sheets[book.SheetNames[0]],
	);
	expect(rows.length).toBeGreaterThan(0);
	expect(Object.values(rows[0]).join(" ")).toContain("Maya Okafor");
});

test("honours column order, sort and custom headers", async () => {
	const rid = await tempSet(customers);
	const columns = ["name", "customer_id"];
	const response = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/export-object-set-to-excel-v2",
		{
			temporaryObjectSetRid: rid,
			columnOrder: { customers: columns },
			sort: [
				{
					propertyId: { propertyId: "customer_id" },
					sortOrder: "DESCENDING",
				},
			],
			objectTypeHandling: {
				type: "multiplePerSheet",
				multiplePerSheet: {
					sheets: [
						{
							displayName: "People",
							objectTypeIds: ["customers"],
							headers: ["Who", "Key"],
						},
					],
				},
			},
		},
	);
	const book = XLSX.read(new Uint8Array(await response.arrayBuffer()));
	expect(book.SheetNames).toEqual(["People"]);
	const grid = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.People, {
		header: 1,
	});
	expect(grid[0]).toEqual(["Who", "Key"]);
	expect(Number(grid[1][1])).toBeGreaterThan(Number(grid[2][1]));
});

test("check endpoint allows known sets and rejects unknown ones", async () => {
	const rid = await tempSet(customers);
	const allowed = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/check-export-object-set",
		{ temporaryObjectSetRid: rid, requestingApplication: "insight" },
	);
	expect(allowed.status).toBe(204);
	const missing = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/check-export-object-set",
		{ temporaryObjectSetRid: "ri.object-set.main.temporary-object-set.nope" },
	);
	expect(missing.status).toBe(404);
	expect(((await missing.json()) as { errorName: string }).errorName).toBe(
		"Default:NotFound",
	);
	const allowedV2 = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/check-export-object-set-v2",
		{ temporaryObjectSetRid: rid, requestingApplication: "hubble" },
	);
	expect(allowedV2.status).toBe(204);
	const missingV2 = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/check-export-object-set-v2",
		{ temporaryObjectSetRid: "ri.object-set.main.temporary-object-set.nope" },
	);
	expect(missingV2.status).toBe(404);
});

test("legacy export accepts an inline static object set", async () => {
	const response = await call(
		exporter,
		"POST",
		"/phonograph2-export/api/export-object-set-to-excel",
		{
			objectSet: {
				type: "static",
				static: {
					objectRids: ["ri.phonograph2-objects.main.object.customers.1"],
				},
			},
		},
	);
	expect(response.status).toBe(200);
	const book = XLSX.read(new Uint8Array(await response.arrayBuffer()));
	const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
	expect(rows.length).toBe(1);
});
