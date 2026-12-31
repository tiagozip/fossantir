import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import objects from "../services/object-set-service";

registerExtraSeed();

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await objects.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path,
		method: "PUT",
		body: async () => body,
	});
	return (response as Response).json();
};

const orders = { type: "base", base: { objectTypeId: "orders" } };
const rowsOf = (page: { results: { rid: string }[] }) =>
	page.results.map((object) => object.rid);

const everythingOf = async (sort: unknown[]) =>
	rowsOf(
		await call("/object-set-service/api/objectSets/objects/top/initial", {
			objectSet: orders,
			sort,
			pageSize: 10000,
		}),
	);

const pageAll = async (pageSize: number, sort: unknown[]) => {
	const rids: string[] = [];
	const body = { objectSet: orders, sort, pageSize };
	let page = await call(
		"/object-set-service/api/objectSets/objects/top/initial",
		body,
	);
	const total = page.totalResults as number;
	rids.push(...rowsOf(page));
	while (page.nextPageToken) {
		page = await call("/object-set-service/api/objectSets/objects/top/next", {
			...body,
			pageToken: page.nextPageToken,
		});
		rids.push(...rowsOf(page));
	}
	return { rids, total };
};

test("orders pages without duplicates or gaps", async () => {
	for (const sort of [
		[],
		[{ propertyId: "status", sortOrder: "ASCENDING" }],
		[{ propertyId: "customer_id", sortOrder: "DESCENDING" }],
	]) {
		const expected = await everythingOf(sort);
		expect(expected.length).toBeGreaterThan(20);
		const { rids, total } = await pageAll(10, sort);
		expect(total).toBe(expected.length);
		expect(new Set(rids).size).toBe(rids.length);
		expect([...rids].sort()).toEqual([...expected].sort());
	}
});
