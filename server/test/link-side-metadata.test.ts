import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";

const execute = async (payload: unknown) => {
	const url = new URL("http://localhost:5322/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	if (!response) throw new Error("gateway did not handle the batch");
	return (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
};

test("link sides keep metadata when a query selects only their ids", async () => {
	const [result] = await execute({
		query:
			"query Sides { objectTypesV2(pageSize: 50) { values { links { values { _id otherSide { objectTypeRid _id } } } } } }",
	});
	const sides = result.data.objectTypesV2.values.flatMap(
		(type: { links: { values: unknown[] } }) => type.links.values,
	);
	expect(sides.length).toBeGreaterThan(0);
	for (const side of sides)
		expect(typeof side.otherSide.metadata.apiName).toBe("string");
}, 240_000);

test("link sides selected through the shared LinkTypeSideFragment keep linked object type properties", async () => {
	const [result] = await execute({
		query:
			"query LinkSides { objectTypesV2(pageSize: 50) { values { links { values { ...LinkTypeSideFragment } } } } }",
	});
	const sides = result.data.objectTypesV2.values.flatMap(
		(type: { links: { values: unknown[] } }) => type.links.values,
	);
	expect(sides.length).toBeGreaterThan(0);
	for (const side of sides) {
		expect(typeof side.otherSide.metadata.apiName).toBe("string");
		expect(Array.isArray(side.otherSide.objectTypeV2.propertiesV2)).toBe(true);
	}
}, 240_000);

test("a bundle fragment that omits otherSide.metadata cannot overwrite a wider response in the client cache", async () => {
	const narrow =
		"query Narrow { objectTypesV2(pageSize: 50) { values { links { values { ...NarrowSide } } } } } fragment NarrowSide on LinkTypeSide { metadata { visibility } otherSide { objectTypeV2 { rid _id } _id } _id }";
	const wide =
		"query Wide { objectTypesV2(pageSize: 50) { values { links { values { side otherSide { metadata { apiName displayName visibility } _id } _id } } } } }";
	const [narrowResult, wideResult] = await Promise.all([
		execute({ query: narrow }),
		execute({ query: wide }),
	]);
	const sidesOf = (result: {
		data: { objectTypesV2: { values: { links: { values: unknown[] } }[] } };
	}) =>
		result.data.objectTypesV2.values.flatMap((type) => type.links.values) as {
			_id: string;
			otherSide: { _id: string; metadata: { apiName: string } };
		}[];
	const narrowSides = sidesOf(narrowResult[0]);
	const wideSides = sidesOf(wideResult[0]);
	expect(narrowSides.length).toBe(wideSides.length);
	expect(narrowSides.length).toBeGreaterThan(0);
	for (const [index, side] of narrowSides.entries()) {
		expect(side._id).toBe(wideSides[index]._id);
		expect(side.otherSide._id).toBe(wideSides[index].otherSide._id);
		expect(side.otherSide.metadata.apiName).toBe(
			wideSides[index].otherSide.metadata.apiName,
		);
	}
}, 240_000);
