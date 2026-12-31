import { expect, test } from "bun:test";
import search from "../services/monocle-search";

const call = async (payload: unknown) => {
	const path = "/foundry-search/api/type-registry/v0/search/value-types";
	const url = new URL(`http://localhost${path}`);
	const res = await search.handle({ path, url, req: new Request(url, { method: "POST" }), method: "POST", body: async () => payload });
	if (!res) throw new Error("Unhandled value type search");
	expect(res.status).toBe(200);
	return res.json();
};

test("TypeRegistrySearchService filters clauses and paginates indexed value types", async () => {
	const string = await call({ clause: { type: "valueTypeApiName", valueTypeApiName: { exact: "string" } } });
	expect(string.valueTypes.map((entry: { indexedValueType: { apiName: string } }) => entry.indexedValueType.apiName)).toEqual(["string"]);
	const boolean = await call({ clause: { type: "valueTypeBaseType", valueTypeBaseType: "BOOLEAN" } });
	expect(boolean.valueTypes.map((entry: { indexedValueType: { apiName: string } }) => entry.indexedValueType.apiName)).toEqual(["boolean"]);
	const empty = await call({ clause: { type: "valueTypeApiName", valueTypeApiName: { exact: "missing" } } });
	expect(empty.totalResults).toBe(0);
	const first = await call({ pageSizeLimit: 1 });
	const second = await call({ pageSizeLimit: 1, pageToken: first.nextPageToken });
	expect(first.totalResults).toBeGreaterThan(1);
	expect(first.valueTypes[0].indexedValueType.rid).not.toBe(second.valueTypes[0].indexedValueType.rid);
});
