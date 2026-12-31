import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/ontology-v2-objects";

type Item = Record<string, string>;
type Reply = {
	data: Item[];
	totalCount: string;
	nextPageToken?: string;
	errorName: string;
	count: string;
} & Item;

registerExtraSeed();

const base = "/api/v2/ontologies/default/objects";

const call = async (
	method: string,
	path: string,
	payload?: unknown,
	query = "",
) => {
	const url = new URL(`http://localhost${path}${query}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return { status: response.status, data: (await response.json()) as Reply };
};

const search = (type: string, payload: unknown) =>
	call("POST", `${base}/${type}/search`, payload);

const namesOf = async (where: unknown, orderBy?: unknown) => {
	const { data } = await search("products", {
		where,
		orderBy: orderBy ?? { fields: [{ field: "product_id", direction: "asc" }] },
	});
	return data.data.map((item: Item) => item.product_id) as number[];
};

test("ignores paths it does not own", async () => {
	const url = new URL("http://localhost/api/v2/ontologies/default/actions/x");
	expect(
		await service.handle({
			req: new Request(url),
			url,
			path: url.pathname,
			method: "GET",
			body: async () => ({}),
		}),
	).toBeUndefined();
	const bad = new URL(`http://localhost${base}/products`);
	expect(
		await service.handle({
			req: new Request(bad, { method: "DELETE" }),
			url: bad,
			path: bad.pathname,
			method: "DELETE",
			body: async () => ({}),
		}),
	).toBeUndefined();
});

test("lists objects with system fields and typed properties", async () => {
	const { status, data } = await call("GET", `${base}/products`);
	expect(status).toBe(200);
	expect(data.totalCount).toBe("12");
	expect(data.nextPageToken).toBeUndefined();
	expect(data.data).toHaveLength(12);
	const [first] = data.data;
	expect(first.__apiName).toBe("products");
	expect(first.__primaryKey).toBe(1);
	expect(first.__rid).toContain("products");
	expect(first.product_id).toBe(1);
	expect(first.unit_price).toBe(89);
	expect(first.name).toBe("Trail Backpack 30L");
});

test("gets one object by primary key", async () => {
	const { status, data } = await call("GET", `${base}/products/3`);
	expect(status).toBe(200);
	expect(data.name).toBe("Mechanical Keyboard");
	expect(data.__primaryKey).toBe(3);
	const slim = await call(
		"GET",
		`${base}/products/3`,
		undefined,
		"?select=name&excludeRid=true",
	);
	expect(slim.data).toEqual({
		__primaryKey: 3,
		__apiName: "products",
		name: "Mechanical Keyboard",
	});
});

test("returns 404 for missing objects and object types", async () => {
	const missing = await call("GET", `${base}/products/9999`);
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("ObjectNotFound");
	const notNumber = await call("GET", `${base}/products/abc`);
	expect(notNumber.status).toBe(404);
	expect(notNumber.data.errorName).toBe("ObjectNotFound");
	for (const [method, path] of [
		["GET", `${base}/nope`],
		["GET", `${base}/nope/1`],
		["POST", `${base}/nope/search`],
		["POST", `${base}/nope/count`],
	] as const) {
		const result = await call(method, path, {});
		expect(result.status).toBe(404);
		expect(result.data.errorName).toBe("ObjectTypeNotFound");
	}
});

test("list orders by query string and projects select", async () => {
	const { data } = await call(
		"GET",
		`${base}/products`,
		undefined,
		"?orderBy=properties.unit_price:desc,name:asc&select=name,unit_price&pageSize=3",
	);
	expect(data.data.map((item: Item) => item.unit_price)).toEqual([175, 129, 110]);
	expect(Object.keys(data.data[0]).sort()).toEqual(
		["__apiName", "__primaryKey", "__rid", "name", "unit_price"].sort(),
	);
});

test("paginates across two pages with tokens", async () => {
	const first = await call(
		"GET",
		`${base}/products`,
		undefined,
		"?pageSize=5&orderBy=product_id:asc",
	);
	expect(first.data.data.map((item: Item) => item.product_id)).toEqual([
		1, 2, 3, 4, 5,
	]);
	expect(first.data.totalCount).toBe("12");
	expect(typeof first.data.nextPageToken).toBe("string");
	const second = await call(
		"GET",
		`${base}/products`,
		undefined,
		`?pageSize=5&orderBy=product_id:asc&pageToken=${encodeURIComponent(first.data.nextPageToken)}`,
	);
	expect(second.data.data.map((item: Item) => item.product_id)).toEqual([
		6, 7, 8, 9, 10,
	]);
	const last = await call("POST", `${base}/products/search`, {
		pageSize: 5,
		pageToken: second.data.nextPageToken,
		orderBy: { fields: [{ field: "product_id", direction: "asc" }] },
	});
	expect(last.data.data.map((item: Item) => item.product_id)).toEqual([11, 12]);
	expect(last.data.nextPageToken).toBeUndefined();
	const bad = await call("GET", `${base}/products`, undefined, "?pageToken=zzz");
	expect(bad.status).toBe(400);
	expect(bad.data.errorName).toBe("InvalidPageToken");
});

test("search supports equality, comparison and membership operators", async () => {
	expect(await namesOf({ type: "eq", field: "category", value: "office" })).toEqual([
		6, 7, 8,
	]);
	expect(await namesOf({ type: "neq", field: "category", value: "office" })).toHaveLength(9);
	expect(await namesOf({ type: "lt", field: "unit_price", value: 25 })).toEqual([
		2, 8, 12,
	]);
	expect(await namesOf({ type: "lte", field: "unit_price", value: 24.5 })).toEqual([
		2, 8, 12,
	]);
	expect(await namesOf({ type: "gt", field: "unit_price", value: 125 })).toEqual([
		3, 11,
	]);
	expect(await namesOf({ type: "gte", field: "unit_price", value: 129 })).toEqual([
		3, 11,
	]);
	expect(
		await namesOf({ type: "in", field: "category", value: ["apparel", "grocery"] }),
	).toEqual([9, 10, 11, 12]);
	expect(await namesOf({ type: "in", field: "product_id", value: [2, 4] })).toEqual([
		2, 4,
	]);
	expect(await namesOf({ type: "in", field: "product_id", value: [] })).toEqual([]);
});

test("search supports null checks", async () => {
	expect(await namesOf({ type: "isNull", field: "name", value: true })).toEqual([]);
	expect(await namesOf({ type: "isNull", field: "name", value: false })).toHaveLength(12);
	expect(await namesOf({ type: "eq", field: "name", value: null })).toEqual([]);
});

test("search supports text operators", async () => {
	expect(await namesOf({ type: "contains", field: "name", value: "Desk" })).toEqual([6]);
	expect(await namesOf({ type: "startsWith", field: "sku", value: "SKU-20" })).toEqual([
		3, 4, 5,
	]);
	expect(
		await namesOf({
			type: "containsAllTermsInOrder",
			field: "name",
			value: "Merino Socks",
		}),
	).toEqual([10]);
	expect(
		await namesOf({ type: "containsAnyTerm", field: "name", value: "keyboard webcam" }),
	).toEqual([3, 5]);
	expect(
		await namesOf({ type: "containsAnyTerm", field: "category", value: "grocery" }),
	).toEqual([12]);
});

test("search supports and, or and not", async () => {
	expect(
		await namesOf({
			type: "and",
			value: [
				{ type: "eq", field: "category", value: "electronics" },
				{ type: "gt", field: "unit_price", value: 70 },
			],
		}),
	).toEqual([3, 4]);
	expect(
		await namesOf({
			type: "or",
			value: [
				{ type: "eq", field: "product_id", value: 1 },
				{ type: "eq", field: "category", value: "grocery" },
			],
		}),
	).toEqual([1, 12]);
	expect(
		await namesOf({
			type: "not",
			value: {
				type: "or",
				value: [
					{ type: "eq", field: "category", value: "electronics" },
					{ type: "eq", field: "category", value: "office" },
					{ type: "eq", field: "category", value: "apparel" },
				],
			},
		}),
	).toEqual([1, 2, 12]);
});

test("search orders, selects and reports counts", async () => {
	const { data } = await search("products", {
		where: { type: "eq", field: "category", value: "electronics" },
		orderBy: { fields: [{ field: "unit_price", direction: "desc" }] },
		select: ["name"],
		pageSize: 2,
	});
	expect(data.data.map((item: Item) => item.name)).toEqual([
		"Mechanical Keyboard",
		"USB-C Dock",
	]);
	expect(data.totalCount).toBe("3");
	expect(data.nextPageToken).toBeDefined();
	expect(data.data[0].unit_price).toBeUndefined();
	const count = await call("POST", `${base}/products/count`, {
		where: { type: "eq", field: "category", value: "electronics" },
	});
	expect(count.data).toEqual({ count: "3" });
	const all = await call("POST", `${base}/products/count`, {});
	expect(all.data).toEqual({ count: "12" });
});

test("search works on timestamp and string properties of orders", async () => {
	const { data } = await search("orders", {
		where: {
			type: "and",
			value: [
				{ type: "eq", field: "status", value: "delivered" },
				{ type: "gte", field: "ordered_at", value: "2026-10-10T00:00:00Z" },
			],
		},
		orderBy: { fields: [{ field: "order_id", direction: "asc" }] },
		select: ["order_id", "ordered_at"],
	});
	expect(data.data.length).toBeGreaterThan(3);
	for (const item of data.data as Item[])
		expect(item.ordered_at >= "2026-10-10").toBe(true);
	expect(data.data[0].ordered_at.endsWith("Z")).toBe(true);
});

test("rejects unknown properties and unsupported filters", async () => {
	const unknown = await search("products", {
		where: { type: "eq", field: "nope", value: 1 },
	});
	expect(unknown.status).toBe(400);
	expect(unknown.data.errorName).toBe("PropertiesNotFound");
	const badSelect = await search("products", { select: ["nope"] });
	expect(badSelect.status).toBe(400);
	const unsupported = await search("products", {
		where: { type: "wat", field: "name", value: 1 },
	});
	expect(unsupported.status).toBe(400);
	expect(unsupported.data.errorName).toBe("UnsupportedFilter");
});
