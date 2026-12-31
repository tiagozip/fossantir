import { expect, test } from "bun:test";
import type { Obj, ObjectType } from "../../web/gotham/api";
import { searchGraphObjects } from "../../web/gotham/graph-search";

const type = (apiName: string): ObjectType => ({ apiName, displayName: apiName, primaryKey: "id", properties: {} });
const city: Obj = { __apiName: "City", __primaryKey: "1", name: "Boston" };

test("returns partial results when one object type is unavailable", async () => {
	const results = await searchGraphObjects("bos", {
		objectTypes: async () => [type("City"), type("Person")],
		listObjects: async (name: string) => {
			if (name === "Person") throw new Error("temporarily unavailable");
			return { data: [city], totalCount: "1" };
		},
	});
	expect(results).toEqual([{ obj: city, type: type("City") }]);
});

test("matches the readable ontology title even when title is metadata rather than a property", async () => {
	const obj: Obj = { __apiName: "City", __primaryKey: "2", __title: "Port Brighton" };
	const results = await searchGraphObjects("Brighton", { objectTypes: async () => [type("City")], listObjects: async () => ({ data: [obj] }) });
	expect(results).toEqual([{ obj, type: type("City") }]);
});

test("searches later pages and rejects repeated pagination tokens", async () => {
	const tokens: (string | undefined)[] = [];
	const matches = await searchGraphObjects("bos", {
		objectTypes: async () => [type("City")],
		listObjects: async (_type, _size, token) => {
			tokens.push(token);
			return token ? { data: [city] } : { data: [], nextPageToken: "next" };
		},
	});
	expect(tokens).toEqual([undefined, "next"]);
	expect(matches).toEqual([{ obj: city, type: type("City") }]);
	expect(searchGraphObjects("bos", { objectTypes: async () => [type("City")], listObjects: async () => ({ data: [], nextPageToken: "repeat" }) })).rejects.toThrow("Object search unavailable");
});

test("stops paging when the active search is cancelled", async () => {
	const abort = new AbortController();
	let calls = 0;
	const result = searchGraphObjects("bos", {
		objectTypes: async () => [type("City")],
		listObjects: async (_name, _size, _token, signal) => {
			expect(signal).toBe(abort.signal);
			calls++;
			abort.abort();
			return { data: [city], nextPageToken: "later" };
		},
	}, abort.signal);
	await expect(result).rejects.toThrow();
	expect(calls).toBe(1);
});

test("does not report no matches when every object list failed", async () => {
	expect(searchGraphObjects("bos", {
		objectTypes: async () => [type("City")],
		listObjects: async () => { throw new Error("503"); },
	})).rejects.toThrow("Object search unavailable");
	expect(await searchGraphObjects("bos", { objectTypes: async () => [], listObjects: async () => { throw new Error("should not be called"); } })).toEqual([]);
});
