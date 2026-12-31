import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { decodeGeohash, encodeGeohash } from "../lib/geo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, org } from "../lib/store";
import objectSets, { loadObjectRows, pageObjectSet } from "../services/object-set-service";
import opus from "../services/opus-server";
import { allObjectTypes } from "../services/ontology-metadata";
import { project } from "../services/opus-tiles";

const send = async (
	service: typeof opus,
	base: string,
	path: string,
	method: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

const opusCall = (path: string, method: string, payload?: unknown) =>
	send(opus, "/opus-server/api", path, method, payload);

const readVarint = (buf: Uint8Array, at: { i: number }) => {
	let result = 0;
	let mul = 1;
	while (true) {
		const b = buf[at.i++];
		result += (b & 127) * mul;
		if (b < 128) return result;
		mul *= 128;
	}
};

const messages = (buf: Uint8Array) => {
	const out: { id: number; value: number | Uint8Array }[] = [];
	const at = { i: 0 };
	while (at.i < buf.length) {
		const key = readVarint(buf, at);
		const wire = key & 7;
		if (wire === 0) {
			out.push({ id: key >> 3, value: readVarint(buf, at) });
			continue;
		}
		const len = wire === 2 ? readVarint(buf, at) : 8;
		out.push({ id: key >> 3, value: buf.slice(at.i, at.i + len) });
		at.i += len;
	}
	return out;
};

const decode = (value: number | Uint8Array) =>
	new TextDecoder().decode(value as Uint8Array);

const tempSet = async (objectTypeId: string) => {
	const response = await send(
		objectSets as typeof opus,
		"/object-set-service/api",
		"/objectSets/temporary",
		"POST",
		{ objectSet: { type: "base", base: { objectTypeId } } },
	);
	return (await response.json()).objectSetRid as string;
};

test("object set tiles encode airports as vector tile points", async () => {
	const rid = await tempSet("airports");
	const jfk = "ri.phonograph2-objects.main.object.airports.JFK";
	const row = (await loadObjectRows([jfk])).get(jfk);
	expect(row?.location).toBeTruthy();
	const [lon, lat] = decodeGeohash(row?.location as string) as number[];
	const [px, py] = project(lon, lat, 4);
	const response = await opusCall(
		`/tiles/v2/object-set/${rid}/4/${Math.floor(px)}/${Math.floor(py)}?properties=code`,
		"GET",
	);
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe(
		"application/octet-stream",
	);
	const [layerField] = messages(new Uint8Array(await response.arrayBuffer()));
	expect(layerField.id).toBe(3);
	const layer = messages(layerField.value as Uint8Array);
	expect(decode(layer.find((f) => f.id === 1)?.value ?? 0)).toBe("objects");
	expect(layer.find((f) => f.id === 5)?.value).toBe(4096);
	expect(layer.find((f) => f.id === 15)?.value).toBe(2);
	expect(layer.filter((f) => f.id === 3).map((f) => decode(f.value))).toEqual([
		"objectRid",
		"code",
	]);
	const values = layer
		.filter((f) => f.id === 4)
		.map((f) => decode(messages(f.value as Uint8Array)[0].value));
	expect(values).toContain(jfk);
	expect(values).toContain("JFK");
	const features = layer
		.filter((f) => f.id === 2)
		.map((f) => messages(f.value as Uint8Array));
	expect(features.length).toBeGreaterThan(0);
	for (const feature of features)
		expect(feature.find((f) => f.id === 3)?.value).toBe(1);
});

test("empty tiles, bad coordinates and unknown object sets", async () => {
	const rid = await tempSet("airports");
	const empty = await opusCall(`/tiles/v2/object-set/${rid}/3/0/7`, "GET");
	expect(empty.status).toBe(200);
	expect((await empty.arrayBuffer()).byteLength).toBe(0);
	expect(
		(await opusCall(`/tiles/v2/object-set/${rid}/2/9/0`, "GET")).status,
	).toBe(400);
	expect(
		(await opusCall("/tiles/v2/object-set/ri.nope/1/0/0", "GET")).status,
	).toBe(404);
	const choropleth = await opusCall(
		`/tiles/v2/choropleth/${rid}/1/0/0`,
		"POST",
		{},
	);
	expect(choropleth.status).toBe(200);
	expect((await choropleth.arrayBuffer()).byteLength).toBe(0);
});

test("tile status and capabilities", async () => {
	const status = await opusCall("/tile-status/batch", "POST", [
		"ri.ontology.main.object-type.airports",
		"ri.ontology.main.object-type.flights",
	]);
	const data = await status.json();
	expect(data["ri.ontology.main.object-type.airports"].type).toBe(
		"notComputed",
	);
	expect(data["ri.ontology.main.object-type.flights"].type).toBe(
		"unsupported",
	);
	const caps = await (await opusCall("/tiles/v2/status", "GET")).json();
	expect(caps.objectSetTiles.supported).toBe(true);
	expect(caps.objectSetTiles.objectTypeRids).toContain("ri.ontology.main.object-type.airports");
});

test("tile discovery and status reflect persisted organization configuration", async () => {
	const path = `/config/map/org/${org.rid}`;
	const original = await (await opusCall(path, "GET")).json();
	const tileset = {
		id: "local-districts",
		minZoom: 0,
		maxZoom: 12,
		valueTypes: [{ valueTypeApiName: "DistrictCode", tileFeatureProperty: "code" }],
	};
	try {
		expect((await opusCall(path, "PUT", {
			...original,
			boundaryTilesets: [tileset],
			objectSetTilesEnabled: false,
		})).status).toBe(204);
		expect(await (await opusCall("/tiles/v2/boundaries", "GET")).json()).toEqual({ tilesets: [tileset] });
		const disabled = await (await opusCall("/tiles/v2/status", "GET")).json();
		expect(disabled.objectSetTiles.supported).toBe(false);
		const rid = await tempSet("airports");
		expect((await opusCall(`/tiles/v2/object-set/${rid}/0/0/0`, "GET")).status).toBe(412);
		const status = await (await opusCall("/tile-status/batch", "POST", ["ri.ontology.main.object-type.airports"])).json();
		expect(status["ri.ontology.main.object-type.airports"]).toEqual({
			type: "unsupported",
			unsupported: { reason: "object set tiles are disabled" },
		});
		expect((await opusCall(path, "PUT", { ...original, boundaryTilesets: [], objectSetTilesEnabled: true })).status).toBe(204);
		expect(await (await opusCall("/tiles/v2/boundaries", "GET")).json()).toEqual({ tilesets: [] });
		expect((await (await opusCall("/tiles/v2/status", "GET")).json()).objectSetTiles.supported).toBe(true);
		expect((await opusCall(`/tiles/v2/object-set/${rid}/0/0/0`, "GET")).status).toBe(200);
		expect((await (await opusCall("/tile-status/batch", "POST", ["ri.ontology.main.object-type.airports"])).json())["ri.ontology.main.object-type.airports"].type).toBe("notComputed");
	} finally {
		await opusCall(path, "PUT", original);
	}
});

const airports = () => {
	const type = allObjectTypes().find((item) => item.apiName === "airports");
	const properties = Object.values(type?.propertyTypes ?? {});
	const ridOf = (name: string) => properties.find((item) => item.apiName === name)?.rid ?? "";
	return { location: ridOf("location"), code: ridOf("code") };
};

test("object set tiles resolve geometry and properties by property type rid", async () => {
	const rid = await tempSet("airports");
	const { location, code } = airports();
	const tile = async (geometry: string) =>
		new Uint8Array(await (await opusCall(`/tiles/v2/object-set/${rid}/0/0/0?${new URLSearchParams({ geometry, properties: code })}`, "GET")).arrayBuffer());
	const layer = messages(messages(await tile(location))[0].value as Uint8Array);
	expect(layer.filter((f) => f.id === 3).map((f) => decode(f.value))).toEqual(["objectRid", code]);
	expect(layer.filter((f) => f.id === 4).map((f) => decode(messages(f.value as Uint8Array)[0].value))).toContain("JFK");
	expect((await tile(code)).byteLength).toBe(0);
});

const cellsOf = async (response: Response) => {
	const [layerField] = messages(new Uint8Array(await response.arrayBuffer()));
	if (!layerField) return [];
	const layer = messages(layerField.value as Uint8Array);
	const keys = layer.filter((f) => f.id === 3).map((f) => decode(f.value));
	const values = layer
		.filter((f) => f.id === 4)
		.map((f) => {
			const [value] = messages(f.value as Uint8Array);
			return value.id === 1 ? decode(value.value) : new DataView((value.value as Uint8Array).slice().buffer).getFloat64(0, true);
		});
	return layer
		.filter((f) => f.id === 2)
		.map((f) => {
			const feature = messages(f.value as Uint8Array);
			const tagBytes = feature.find((part) => part.id === 2)?.value as Uint8Array;
			const at = { i: 0 };
			const props: Record<string, string | number> = {};
			while (at.i < tagBytes.length) props[keys[readVarint(tagBytes, at)]] = values[readVarint(tagBytes, at)];
			return { type: feature.find((part) => part.id === 3)?.value, props };
		});
};

const count = { type: "aggregation", aggregation: { type: "count", count: {} } };
const of = (type: string, property: string) => ({ type: "aggregation", aggregation: { type, [type]: { property } } });
const aggregation = (precision: number, expressions: unknown[] = [{ name: "COUNT", expression: count }]) => ({
	grouping: { type: "geohash", geohash: { property: "location", precision } },
	expressions,
	excludeEmpty: true,
});

test("aggregation tiles group the objects of a set into geohash cells", async () => {
	const rid = await tempSet("airports");
	const page = await pageObjectSet({ type: "base", base: { objectTypeId: "airports" } }, [], 1000);
	const rows = [...(await loadObjectRows(page.rids)).values()].filter((row) => row.location);
	const cellOf = (row: Record<string, string>) => {
		const [lon, lat] = decodeGeohash(row.location) as number[];
		return encodeGeohash(lon, lat, 1);
	};
	expect(rows.every((row) => cellOf(row) === row.location[0])).toBe(true);
	const expected = Map.groupBy(rows, cellOf);
	const cells = await cellsOf(await opusCall(`/tiles/v2/choropleth/${rid}/0/0/0`, "POST", aggregation(1)));
	expect(cells.every((cell) => cell.type === 3)).toBe(true);
	expect(Object.fromEntries(cells.map(({ props }) => [props.geohash, props.COUNT]))).toEqual(
		Object.fromEntries([...expected].map(([hash, members]) => [hash, members.length])),
	);

	const jfk = await send(objectSets as typeof opus, "/object-set-service/api", "/objectSets/temporary", "POST", {
		objectSet: { type: "static", static: { objectRids: ["ri.phonograph2-objects.main.object.airports.JFK"] } },
	});
	const single = await opusCall(`/tiles/v2/choropleth/${(await jfk.json()).objectSetRid}/0/0/0`, "POST", aggregation(3));
	const [cell, ...others] = await cellsOf(single);
	expect(others).toEqual([]);
	expect(cell.props).toEqual({ geohash: "dr5", COUNT: 1 });
});

test("aggregation tiles evaluate property aggregates and operations", async () => {
	const rid = await tempSet("airports");
	const page = await pageObjectSet({ type: "base", base: { objectTypeId: "airports" } }, [], 1000);
	const rows = [...(await loadObjectRows(page.rids)).values()].filter((row) => row.location);
	const numeric = Object.keys(rows[0]).find((key) => rows.every((row) => row[key] !== "" && Number.isFinite(Number(row[key])))) as string;
	expect(numeric).toBeTruthy();
	const cells = await cellsOf(
		await opusCall(`/tiles/v2/choropleth/${rid}/0/0/0`, "POST", aggregation(1, [
			{ name: "SUM", expression: of("sum", numeric) },
			{ name: "MAX", expression: of("max", numeric) },
			{ name: "MEAN", expression: { type: "operation", operation: { type: "divide", divide: { expression1: of("sum", numeric), expression2: count } } } },
			{ name: "GAP", expression: of("mean", "missing_property") },
		])),
	);
	expect(cells.length).toBeGreaterThan(0);
	for (const { props } of cells) {
		const values = rows.filter((row) => row.location.startsWith(String(props.geohash))).map((row) => Number(row[numeric]));
		const sum = values.reduce((total, value) => total + value, 0);
		expect(props.SUM).toBeCloseTo(sum, 6);
		expect(props.MAX).toBe(Math.max(...values));
		expect(props.MEAN).toBeCloseTo(sum / values.length, 6);
		expect(props.GAP).toBeUndefined();
	}
});

test("aggregation tiles refuse groupings they cannot compute and unknown expressions", async () => {
	const rid = await tempSet("airports");
	const status = async (path: string, body: unknown) => (await opusCall(`/tiles/v2/choropleth/${path}`, "POST", body)).status;
	expect(await status(`${rid}/0/0/0`, { grouping: { type: "boundaries", boundaries: { property: "code" } }, expressions: [] })).toBe(400);
	expect(await status(`${rid}/0/0/0`, aggregation(0))).toBe(400);
	expect(await status(`${rid}/0/0/0`, aggregation(3, [{ name: "x", expression: { type: "property", property: "code" } }]))).toBe(400);
	expect(await status(`${rid}/1/9/0`, aggregation(3))).toBe(400);
	expect(await status("ri.nope/0/0/0", aggregation(3))).toBe(404);
});

test("aggregation tiles do not count objects the caller cannot read", async () => {
	const rid = await tempSet("airports");
	const dataset = byRid("ri.foundry.main.dataset.airports");
	if (!dataset) throw new Error("the airports dataset is not seeded");
	const marking = `tiles-${crypto.randomUUID()}`;
	const before = dataset.markings;
	const state = await kvGet<{ markings?: unknown[] }>("multipass-markings", "state");
	await kvSet("multipass-markings", "state", { ...state, markings: [...(state?.markings ?? []), { id: marking, categoryId: "c", isDeleted: false, access: ["holder"] }] });
	dataset.markings = [marking];
	const as = (id: string): CurrentUser => ({ id, username: id, displayName: id, email: "", isAdmin: false });
	const read = (id: string) => userContext.run(as(id), async () => cellsOf(await opusCall(`/tiles/v2/choropleth/${rid}/0/0/0`, "POST", aggregation(1))));
	try {
		expect((await read("holder")).length).toBeGreaterThan(0);
		await expect(read("stranger")).rejects.toThrow("compass:read-resource denied");
	} finally {
		dataset.markings = before;
		await kvSet("multipass-markings", "state", state ?? {});
	}
});
