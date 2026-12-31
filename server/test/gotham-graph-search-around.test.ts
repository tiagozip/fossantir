import { expect, test } from "bun:test";
import type { LinkType, Obj } from "../../web/gotham/api";
import { relatedObjectTypes, searchRelatedObjects } from "../../web/gotham/graph-search-around";
import { allLinkedObjects } from "../../web/gotham/graph-linked-pages";

const link = (apiName: string, objectTypeApiName: string): LinkType => ({ apiName, displayName: apiName, objectTypeApiName, cardinality: "MANY" });
const object = (type: string, key: string): Obj => ({ __apiName: type, __primaryKey: key });
const city = object("City", "1");
const country = object("Country", "2");
const routes = [link("start", "City"), link("end", "City"), link("registeredIn", "Country")];
const sources = [{ id: "Route:x", obj: object("Route", "x") }, { id: "Airport:y", obj: object("Airport", "y") }];

test("object-type expansion follows every matching relation across the selection", async () => {
	const requested: string[] = [];
	const api = {
		linkTypes: async (type: string) => type === "Route" ? routes : [link("serves", "City")],
		linkedObjects: async (_type: string, _pk: string, name: string) => {
			requested.push(name);
			return name === "registeredIn" ? [country] : [city, city];
		},
	};
	expect(relatedObjectTypes(routes)).toEqual(["City", "Country"]);
	const filtered = await searchRelatedObjects(sources, "City", api);
	expect(requested).toEqual(["start", "end", "serves"]);
	expect(filtered.objects).toEqual([city]);
	expect(filtered.connections.map((edge) => [edge.from, edge.label])).toEqual([["Route:x", "start"], ["Route:x", "end"], ["Airport:y", "serves"]]);
	const all = await searchRelatedObjects(sources, undefined, api);
	expect(all.objects).toEqual([city, country]);
	expect(all.connections).toHaveLength(4);
});

test("follows nextPageToken until all linked objects load and rejects token cycles", async () => {
	const urls: string[] = [];
	const pages = await allLinkedObjects("Route", "a/b", "serves", async (path) => {
		urls.push(path);
		if (urls.length === 1) return { data: [city], nextPageToken: "200" };
		return { data: [country] };
	});
	expect(urls).toEqual(["/api/v2/ontologies/fossantir/objects/Route/a%2Fb/links/serves?pageSize=200", "/api/v2/ontologies/fossantir/objects/Route/a%2Fb/links/serves?pageSize=200&pageToken=200"]);
	expect(pages).toEqual([city, country]);
	expect(allLinkedObjects("Route", "1", "serves", async () => ({ data: [city], nextPageToken: "200" }))).rejects.toThrow("Repeated linked object page token");
});
