import { afterAll, expect, test } from "bun:test";
import { commitCsv, toCsv } from "../lib/dataset-write";
import { type Field, type LinkTypeDef, linkTypeDefs, objectTypeDefs, org, resources } from "../lib/store";
import { createValueType } from "../lib/value-types";
import type { Service } from "../router";
import objectSets from "../services/object-set-service";
import opus from "../services/opus-server";
import { allObjectTypes } from "../services/ontology-metadata";

const suffix = crypto.randomUUID().slice(0, 8);
const [district, site, link] = [`district_${suffix}`, `site_${suffix}`, `district-sites-${suffix}`];
const stamp = "2026-01-01T00:00:00.000Z";

const call = async (service: Service, path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

const valueTypeRid = createValueType({
	apiName: `DistrictCode${suffix}`,
	displayMetadata: { displayName: "District code", description: "" },
	baseType: { type: "string", string: {} },
}).rid;

const addType = (id: string, fields: Field[], rows: unknown[][]) => {
	const datasetRid = `ri.foundry.main.dataset.${id}`;
	resources.push({ rid: datasetRid, name: id, type: "dataset", parent: "ri.compass.main.folder.home", createdBy: "test", createdAt: stamp, updatedAt: stamp });
	objectTypeDefs.push({ id, rid: `ri.ontology.main.object-type.${id}`, datasetRid, primaryKey: "id", titleProperty: null, displayName: id, pluralDisplayName: id, properties: fields });
	commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(fields.map((field) => field.name), rows), fields);
};
const square = (west: number, south: number) =>
	JSON.stringify({ type: "Polygon", coordinates: [[[west, south], [west + 10, south], [west + 10, south + 10], [west, south + 10], [west, south]]] });
const text = (name: string): Field => ({ name, type: "STRING", nullable: true });

addType(district, [text("id"), text("code"), { name: "area", type: "GEOSHAPE", nullable: true }], [
	["d1", "N", square(10, 10)],
	["d2", "S", square(10, -30)],
	["d3", "E", square(100, 10)],
]);
addType(site, [text("id"), { ...text("code"), valueTypeRid }, { name: "cost", type: "INTEGER", nullable: true }], [
	["s1", "N", 5],
	["s2", "N", 7],
	["s3", "S", 11],
]);
linkTypeDefs.push({ id: link, rid: `ri.ontology.main.link-type.${link}`, fromObjectType: district, fromKey: "code", toObjectType: site, toKey: "code", cardinality: "ONE_TO_MANY", metadata: {} } satisfies LinkTypeDef);

const drop = <T>(list: T[], keep: (item: T) => boolean) => list.splice(0, list.length, ...list.filter(keep));
afterAll(() => {
	drop(linkTypeDefs, (item) => item.id !== link);
	drop(objectTypeDefs, (item) => item.id !== district && item.id !== site);
	drop(resources, (item) => item.name !== district && item.name !== site);
});

const typeOf = (id: string) => {
	const type = allObjectTypes().find((item) => item.apiName === id);
	if (!type) throw new Error(`no object type ${id}`);
	const rids = Object.fromEntries(Object.values(type.propertyTypes).map((item) => [item.apiName, item.rid]));
	return { rid: type.rid, rids };
};

const readVarint = (buf: Uint8Array, at: { i: number }) => {
	let result = 0;
	let mul = 1;
	while (true) {
		const byte = buf[at.i++];
		result += (byte & 127) * mul;
		if (byte < 128) return result;
		mul *= 128;
	}
};
const messages = (buf: Uint8Array) => {
	const out: { id: number; value: number; bytes: Uint8Array }[] = [];
	const at = { i: 0 };
	while (at.i < buf.length) {
		const key = readVarint(buf, at);
		if ((key & 7) === 0) {
			out.push({ id: key >> 3, value: readVarint(buf, at), bytes: new Uint8Array() });
			continue;
		}
		const length = (key & 7) === 2 ? readVarint(buf, at) : 8;
		out.push({ id: key >> 3, value: 0, bytes: buf.slice(at.i, at.i + length) });
		at.i += length;
	}
	return out;
};
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const featuresOf = async (response: Response) => {
	expect(response.status).toBe(200);
	const [layerField] = messages(new Uint8Array(await response.arrayBuffer()));
	if (!layerField) return [];
	const layer = messages(layerField.bytes);
	expect(layer.filter((f) => f.id === 1).map((f) => decode(f.bytes))).toEqual(["aggregation"]);
	const keys = layer.filter((f) => f.id === 3).map((f) => decode(f.bytes));
	const values = layer.filter((f) => f.id === 4).map((f) => {
		const [value] = messages(f.bytes);
		return value.id === 1 ? decode(value.bytes) : new DataView(value.bytes.buffer).getFloat64(0, true);
	});
	return layer.filter((f) => f.id === 2).map((f) => {
		const feature = messages(f.bytes);
		expect(feature.find((part) => part.id === 3)?.value).toBe(3);
		const tags = feature.find((part) => part.id === 2)?.bytes ?? new Uint8Array();
		const at = { i: 0 };
		const props: Record<string, string | number> = {};
		while (at.i < tags.length) props[keys[readVarint(tags, at)]] = values[readVarint(tags, at)];
		return props;
	});
};

const sites = async () => {
	const response = await call(objectSets as Service, "/object-set-service/api/objectSets/temporary", "POST", { objectSet: { type: "base", base: { objectTypeId: site } } });
	return (await response.json()).objectSetRid as string;
};
const tile = async (body: unknown, at = "0/0/0") => call(opus, `/opus-server/api/tiles/v2/choropleth/${await sites()}/${at}`, "POST", body);
const expressions = () => [
	{ name: "COUNT", expression: { type: "aggregation", aggregation: { type: "count", count: {} } } },
	{ name: "COST", expression: { type: "aggregation", aggregation: { type: "sum", sum: { property: typeOf(site).rids.cost } } } },
];
const byId = (features: Record<string, string | number>[], id: string) => features.toSorted((a, b) => String(a[id]).localeCompare(String(b[id])));

test("the link grouping draws the polygons of linked objects with the values of the set", async () => {
	const boundary = typeOf(district);
	const id = boundary.rids.id;
	const grouping = { type: "link", link: { link: `ri.ontology.main.link-type.${link}`, geometry: boundary.rids.area, boundaryObjectTypeRid: boundary.rid } };
	const body = { grouping, expressions: expressions(), excludeEmpty: true };
	expect(byId(await featuresOf(await tile(body)), id)).toEqual([
		{ [id]: "d1", COUNT: 2, COST: 12 },
		{ [id]: "d2", COUNT: 1, COST: 11 },
	]);
	expect(byId(await featuresOf(await tile({ ...body, excludeEmpty: false })), id).at(-1)).toEqual({ [id]: "d3", COUNT: 0 });
	expect(await featuresOf(await tile(body, "1/1/0"))).toEqual([{ [id]: "d1", COUNT: 2, COST: 12 }]);
	expect((await tile({ ...body, grouping: { type: "link", link: { ...grouping.link, link: "missing" } } })).status).toBe(400);
});

test("the boundaries grouping draws the boundaries an administrator points a value type to", async () => {
	const path = `/opus-server/api/config/map/org/${org.rid}`;
	const original = await (await call(opus, path, "GET")).json();
	const boundary = typeOf(district);
	const tileset = { minZoom: 0, maxZoom: 12, valueTypes: [{ valueTypeApiName: `DistrictCode${suffix}`, tileFeatureProperty: "district" }] };
	const body = { grouping: { type: "boundaries", boundaries: { property: typeOf(site).rids.code } }, expressions: expressions(), excludeEmpty: true };
	try {
		await call(opus, path, "PUT", { ...original, boundaryTilesets: [tileset] });
		expect((await tile(body)).status).toBe(400);
		const source = { objectTypeRid: boundary.rid, geometryProperty: "area", keyProperty: "code" };
		await call(opus, path, "PUT", { ...original, boundaryTilesets: [{ ...tileset, source }] });
		expect(byId(await featuresOf(await tile(body)), "district")).toEqual([
			{ district: "N", COUNT: 2, COST: 12 },
			{ district: "S", COUNT: 1, COST: 11 },
		]);
	} finally {
		await call(opus, path, "PUT", original);
	}
});
