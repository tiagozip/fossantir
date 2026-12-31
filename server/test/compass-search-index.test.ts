import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { state } from "../lib/compass-state";
import { now, resources } from "../lib/store";
import compass from "../services/compass";
import { compassExtras } from "../services/compass-extras";
import { call } from "./conjure-call";

const folder = () => {
	const stamp = now();
	const resource = { rid: `ri.compass.main.folder.${crypto.randomUUID()}`, name: "Index test", type: "compass-folder", parent: "ri.compass.main.folder.0", createdBy: fallbackUser.id, createdAt: stamp, updatedAt: stamp };
	resources.push(resource);
	return resource;
};
const search = async (text: string) => (await call(compass, "POST", "/compass/api/search", { text })).json();

test("metadata indexing preserves buckets and drives Compass search", async () => {
	const first = folder();
	const second = folder();
	const needle = crypto.randomUUID();
	const index = `/compass/api/search/${first.rid}/notes`;
	const batch = "/compass/api/batch/search/descriptions";
	expect((await call(compassExtras, "POST", `${index}?synchronous=true`, { text: needle })).status).toBe(204);
	expect((await search(needle)).map((entry: { result: { rid: string } }) => entry.result.rid)).toEqual([first.rid]);
	expect((await call(compassExtras, "POST", batch, { metadatas: { [first.rid]: { summary: needle }, [second.rid]: { summary: needle } } })).status).toBe(204);
	expect((await search(needle)).map((entry: { result: { rid: string } }) => entry.result.rid).sort()).toEqual([first.rid, second.rid].sort());
	expect(await kvGet("compass-search-metadata", first.rid)).toEqual({ notes: { text: needle }, descriptions: { summary: needle } });
	expect((await call(compassExtras, "POST", index, { text: "replacement" })).status).toBe(204);
	expect(await kvGet("compass-search-metadata", first.rid)).toEqual({ notes: { text: "replacement" }, descriptions: { summary: needle } });
	expect((await call(compassExtras, "POST", batch, { [first.rid]: { summary: "bad update" }, missing: {} })).status).toBe(404);
	expect((await search(needle)).length).toBe(2);
	expect((await call(compassExtras, "POST", index, null)).status).toBe(400);
});

test("search text history deduplicates and isolates users", async () => {
	const path = "/compass/api/searchTextHistory";
	const id = crypto.randomUUID();
	await userContext.run({ ...fallbackUser, id }, async () => {
		for (const text of [" first ", { searchText: "second" }, { text: "first" }]) expect((await call(compassExtras, "POST", path, text)).status).toBe(204);
		expect((await kvGet<{ text: string }[]>("compass-search-text-history", id))?.map((entry) => entry.text)).toEqual(["first", "second"]);
		expect((await call(compassExtras, "POST", path, { text: " " })).status).toBe(400);
	});
	expect(await kvGet("compass-search-text-history", crypto.randomUUID())).toBeUndefined();
});

test("aggregate-field computes facets over the filtered resource set", async () => {
	const first = folder();
	const second = folder();
	const tag = `tag-${crypto.randomUUID()}`;
	state.tagged[first.rid] = [tag];
	state.tagged[second.rid] = [tag];
	const path = "/compass/api/aggregate-field";
	const payload = { aggregateFields: ["TAGS_FIELD", "RESOURCE_TYPE_FIELD"], searchQuery: { filter: { rid: first.rid } } };
	const response = await call(compassExtras, "POST", path, payload);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual([{ aggregateField: "TAGS_FIELD", statistics: { [tag]: 1 } }, { aggregateField: "RESOURCE_TYPE_FIELD", statistics: { "compass:folder": 1 } }]);
	const both = await call(compassExtras, "POST", path, { ...payload, searchQuery: { filter: { or: [{ rid: first.rid }, { rid: second.rid }] } } });
	expect((await both.json())[0].statistics[tag]).toBe(2);
	const missing = await call(compassExtras, "POST", path, { ...payload, searchQuery: { filter: { rid: "missing" } } });
	expect((await missing.json())[0].statistics).toEqual({});
});
