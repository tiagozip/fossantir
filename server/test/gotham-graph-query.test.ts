import { expect, test } from "bun:test";
import { matchesGraphQuery, parseGraphQuery } from "../../web/gotham/graph-query";
import { searchGraphObjects } from "../../web/gotham/graph-search";

const match = (query: string, fields: string[]) => matchesGraphQuery(parseGraphQuery(query), fields);

test("graph search supports wildcards, quoted phrases and boolean terms", () => {
	expect(match("Sam*", ["Samantha Ortiz"])).toBe(true);
	expect(match("Sam*", ["Rosamund"])).toBe(true);
	expect(match("^Sam", ["Samantha"])).toBe(false);
	expect(match("198?", ["1980-06-02"])).toBe(true);
	expect(match("198?", ["1975-06-02"])).toBe(false);
	expect(match('"John Smith"', ["John Smith Jr"])).toBe(true);
	expect(match('"John Smith"', ["John Badguy Smith"])).toBe(false);
	expect(match("john smith", ["John Badguy Smith", "MALE"])).toBe(true);
	expect(match("john AND trenton", ["John Smith", "Trenton"])).toBe(true);
	expect(match("john AND trenton", ["John Smith", "Newark"])).toBe(false);
	expect(match("newark OR trenton", ["John Smith", "Newark"])).toBe(true);
	expect(match("310-555-12?3", ["310-555-1243"])).toBe(true);
	expect(match("", ["anything"])).toBe(true);
});

test("the picker search applies the query grammar to titles and properties", async () => {
	const types = [{ apiName: "Person", displayName: "Person", pluralDisplayName: "People", properties: {} }] as never;
	const people = [
		{ __apiName: "Person", __primaryKey: "1", __title: "Samantha Ortiz", city: "Trenton" },
		{ __apiName: "Person", __primaryKey: "2", __title: "John Smith", city: "Newark" },
		{ __apiName: "Person", __primaryKey: "3", __title: "John Badguy Smith", city: "Trenton" },
	];
	const api = { objectTypes: async () => types, listObjects: async () => ({ data: people as never }) };
	const titles = async (query: string) => (await searchGraphObjects(query, api)).map((hit) => String(hit.obj.__title));
	expect(await titles("Sam*")).toEqual(["Samantha Ortiz"]);
	expect(await titles('"John Smith"')).toEqual(["John Smith"]);
	expect(await titles("smith AND trenton")).toEqual(["John Badguy Smith"]);
	expect(await titles("samantha OR newark")).toEqual(["Samantha Ortiz", "John Smith"]);
});
