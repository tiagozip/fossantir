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

const missing = (objectTypeId: string, propertyId: string) => ({
	type: "filtered",
	filtered: {
		objectSet: { type: "base", base: { objectTypeId } },
		filter: {
			type: "and",
			and: {
				filters: [
					{
						type: "not",
						not: {
							filter: { type: "hasProperty", hasProperty: { propertyId } },
						},
					},
				],
			},
		},
	},
});

const count = async (objectTypeId: string, propertyId: string) => {
	const page = await call(
		"/object-set-service/api/objectSets/objects/top/initial",
		{ objectSet: missing(objectTypeId, propertyId), pageSize: 20 },
	);
	return page.totalResults as number;
};

test("no value count matches the empty cells", async () => {
	expect(await count("events", "customer_id")).toBe(3);
	expect(await count("events", "duration_ms")).toBe(0);
	expect(await count("events", "page")).toBe(0);
	expect(await count("flights", "delay_min")).toBe(0);
	expect(await count("orders", "quantity")).toBe(0);
});
