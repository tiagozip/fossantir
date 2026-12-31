import { kvGet } from "../db";
import { decodeGeohash, derivedValues, encodeGeohash, geohashBounds, geohashProperties } from "../lib/geo";
import { encodeTile as encodeShapes, type Feature as Shape, rowGeometry } from "../lib/geo-tiles";
import { org } from "../lib/store";
import { findValueType } from "../lib/value-types";
import { json, type Ctx } from "../router";
import { allObjectTypes } from "./ontology-metadata";
import {
	linkKeys,
	loadObjectRows,
	objectSetDefinitionOf,
	objectSetResultTypes,
	pageObjectSet,
} from "./object-set-service";

const extent = 4096;
const maxFeatures = 50_000;

const varint = (out: number[], value: number) => {
	let v = value;
	while (v > 127) {
		out.push((v & 127) | 128);
		v = Math.floor(v / 128);
	}
	out.push(v);
};

const zigzag = (n: number) => (n << 1) ^ (n >> 31);

const field = (out: number[], id: number, wire: number) =>
	varint(out, (id << 3) | wire);

const bytes = (out: number[], id: number, data: number[] | Uint8Array) => {
	field(out, id, 2);
	varint(out, data.length);
	for (const b of data) out.push(b);
};

const text = (out: number[], id: number, value: string) =>
	bytes(out, id, new TextEncoder().encode(value));

const packed = (out: number[], id: number, values: number[]) => {
	const inner: number[] = [];
	for (const v of values) varint(inner, v);
	bytes(out, id, inner);
};

type Prop = [string, string | { text: string }];
type Feature = { id: number; props: Prop[] } & ({ x: number; y: number } | { box: [number, number, number, number] });

const geometryOf = (feature: Feature) => {
	if (!("box" in feature)) return { type: 1, commands: [9, zigzag(feature.x), zigzag(feature.y)] };
	const [left, top, right, bottom] = feature.box;
	return {
		type: 3,
		commands: [9, zigzag(left), zigzag(top), 26, zigzag(right - left), 0, 0, zigzag(bottom - top), zigzag(left - right), 0, 15],
	};
};


const encodeValue = (prop: Prop[1]) => {
	const out: number[] = [];
	if (typeof prop !== "string") {
		text(out, 1, prop.text);
		return out;
	}
	const value = prop;
	const n = Number(value);
	if (value !== "" && !Number.isNaN(n)) {
		field(out, 3, 1);
		const view = new DataView(new ArrayBuffer(8));
		view.setFloat64(0, n, true);
		for (let i = 0; i < 8; i++) out.push(view.getUint8(i));
		return out;
	}
	text(out, 1, value);
	return out;
};

export const encodeTile = (layer: string, features: Feature[]) => {
	if (!features.length) return new Uint8Array();
	const keys: string[] = [];
	const values: string[] = [];
	const encoded: number[][] = [];
	const valueIndex = (value: Prop[1]) => {
		const at = index(values, JSON.stringify(value));
		encoded[at] ??= encodeValue(value);
		return at;
	};
	const index = (list: string[], item: string) => {
		const at = list.indexOf(item);
		if (at >= 0) return at;
		list.push(item);
		return list.length - 1;
	};
	const body: number[] = [];
	field(body, 15, 0);
	varint(body, 2);
	text(body, 1, layer);
	for (const f of features) {
		const feature: number[] = [];
		field(feature, 1, 0);
		varint(feature, f.id);
		const tags = f.props.flatMap(([k, v]) => [index(keys, k), valueIndex(v)]);
		if (tags.length) packed(feature, 2, tags);
		const { type, commands } = geometryOf(f);
		field(feature, 3, 0);
		varint(feature, type);
		packed(feature, 4, commands);
		bytes(body, 2, feature);
	}
	for (const k of keys) text(body, 3, k);
	for (const value of encoded) bytes(body, 4, value);
	field(body, 5, 0);
	varint(body, extent);
	const tile: number[] = [];
	bytes(tile, 3, body);
	return new Uint8Array(tile);
};

export const project = (lon: number, lat: number, z: number) => {
	const scale = 2 ** z;
	const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
	const rad = (clamped * Math.PI) / 180;
	return [
		((lon + 180) / 360) * scale,
		((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale,
	];
};

const geoTypeIds = () =>
	new Map(
		[...geohashProperties].map((key) => {
			const [type, prop] = key.split(".");
			return [type, prop] as const;
		}),
	);

const octet = (data: Uint8Array) =>
	new Response(data, {
		headers: { "content-type": "application/octet-stream" },
	});

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "TileServiceV2:ObjectSetNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { objectSetRid: rid },
		},
		{ status: 404 },
	);

const badTile = (message: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "TileServiceV2:InvalidTileCoordinates",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status: 400 },
	);

const parseTile = (parts: string[]) => {
	const [z, x, y] = parts.map((p) => Number(p));
	if (![z, x, y].every(Number.isInteger) || z < 0 || z > 24) return undefined;
	const max = 2 ** z;
	if (x < 0 || y < 0 || x >= max || y >= max) return undefined;
	return { z, x, y };
};

const propertyIds = () => {
	const types = new Map(allObjectTypes().map((type) => [type.apiName, Object.values(type.propertyTypes)]));
	return (typeId: string, name: string) =>
		types.get(typeId)?.find((property) => [property.rid, property.id, property.apiName].includes(name))?.id ?? name;
};

const objectSetTile = async (ctx: Ctx, rid: string, parts: string[]) => {
	const tile = parseTile(parts);
	if (!tile) return badTile("zoom, xTile and yTile must be valid web mercator tile coordinates");
	const definition = objectSetDefinitionOf(rid);
	if (!definition) return notFound(rid);
	const geo = geoTypeIds();
	const wanted = ctx.url.searchParams.getAll("properties");
	const geometry = ctx.url.searchParams.get("geometry");
	const propertyId = propertyIds();
	const geometryPropertyOf = (typeId: string) => {
		if (!geometry) return geo.get(typeId);
		const id = propertyId(typeId, geometry);
		return geohashProperties.has(`${typeId}.${id}`) ? id : undefined;
	};
	const page = await pageObjectSet(definition, [], maxFeatures);
	const typed = page.objects
		.map((o: any) => [o.rid as string, geometryPropertyOf(o.objectTypeId), o.objectTypeId as string] as const)
		.filter((entry): entry is readonly [string, string, string] => !!entry[1]);
	const rows = await loadObjectRows(typed.map(([r]) => r));
	const features: Feature[] = [];
	for (const [objectRid, prop, typeId] of typed) {
		const row = rows.get(objectRid);
		const point = row?.[prop] ? decodeGeohash(row[prop]) : undefined;
		if (!row || !point) continue;
		const [px, py] = project(point[0], point[1], tile.z);
		if (Math.floor(px) !== tile.x || Math.floor(py) !== tile.y) continue;
		features.push({
			id: features.length + 1,
			x: Math.round((px - tile.x) * extent),
			y: Math.round((py - tile.y) * extent),
			props: [
				["objectRid", objectRid],
				...wanted
					.map((name) => [name, row[propertyId(typeId, name)]] as [string, string])
					.filter(([, v]) => v !== undefined && v !== ""),
			],
		});
	}
	return octet(encodeTile("objects", features));
};

type Expression = {
	type?: string;
	aggregation?: { type?: string } & Record<string, { property?: string } | string | undefined>;
	operation?: { type?: string } & Record<string, { expression1?: Expression; expression2?: Expression } | string | undefined>;
};
type Stats = { count: number; sum: number; min: number; max: number };
type Cell = { count: number; stats: Record<string, Stats> };

const operations: Record<string, (left: number, right: number) => number> = {
	add: (left, right) => left + right,
	subtract: (left, right) => left - right,
	multiply: (left, right) => left * right,
	divide: (left, right) => left / right,
};
const aggregates = ["min", "max", "mean", "sum"];

const aggregatePropertyOf = ({ aggregation }: Expression) => {
	const value = aggregation?.[aggregation.type ?? ""];
	return typeof value === "object" ? value.property : undefined;
};

const operandsOf = ({ operation }: Expression) => {
	const value = operation?.[operation.type ?? ""];
	return typeof value === "object" ? [value.expression1, value.expression2] : [];
};

const isExpression = (expression: Expression | undefined): boolean => {
	if (expression?.type === "aggregation") {
		if (expression.aggregation?.type === "count") return true;
		return aggregates.includes(expression.aggregation?.type ?? "") && typeof aggregatePropertyOf(expression) === "string";
	}
	const operands = expression && operandsOf(expression);
	return expression?.type === "operation" && Object.hasOwn(operations, expression.operation?.type ?? "") && operands?.length === 2 && operands.every(isExpression);
};

const aggregatedProperties = (expression: Expression): string[] =>
	expression.type === "operation"
		? operandsOf(expression).flatMap((operand) => (operand ? aggregatedProperties(operand) : []))
		: [aggregatePropertyOf(expression) ?? []].flat();

const evaluate = (expression: Expression | undefined, cell: Cell): number | undefined => {
	if (!expression) return undefined;
	if (expression.type === "operation") {
		const [left, right] = operandsOf(expression).map((operand) => evaluate(operand, cell));
		if (left === undefined || right === undefined) return undefined;
		const result = operations[expression.operation?.type ?? ""](left, right);
		return Number.isFinite(result) ? result : undefined;
	}
	const type = expression.aggregation?.type;
	if (type === "count") return cell.count;
	const stats = cell.stats[aggregatePropertyOf(expression) ?? ""];
	if (!stats) return undefined;
	return type === "mean" ? stats.sum / stats.count : stats[type as "min" | "max" | "sum"];
};

const eachRow = async (definition: unknown, visit: (typeId: string, row: Record<string, string>) => void) => {
	let token: string | null = null;
	do {
		const page: Awaited<ReturnType<typeof pageObjectSet>> = await pageObjectSet(definition, [], maxFeatures, token);
		token = page.next;
		const typeOf = new Map(page.objects.map((object: any) => [object.rid as string, object.objectTypeId as string]));
		for (const [objectRid, row] of await loadObjectRows([...typeOf.keys()])) visit(typeOf.get(objectRid) ?? "", row);
	} while (token);
};

const cellsOf = async (definition: unknown, expressions: { expression: Expression }[], groupOf: (typeId: string, row: Record<string, string>) => string | undefined) => {
	const measured = [...new Set(expressions.flatMap(({ expression }) => aggregatedProperties(expression)))];
	const propertyId = propertyIds();
	const cells = new Map<string, Cell>();
	await eachRow(definition, (typeId, row) => {
		const group = groupOf(typeId, row);
		if (!group) return;
		const cell = cells.get(group) ?? { count: 0, stats: {} };
		cells.set(group, cell);
		cell.count += 1;
		for (const name of measured) {
			const raw = row[propertyId(typeId, name)];
			const value = Number(raw);
			if (raw === undefined || raw === "" || !Number.isFinite(value)) continue;
			const stats = cell.stats[name];
			cell.stats[name] = {
				count: (stats?.count ?? 0) + 1,
				sum: (stats?.sum ?? 0) + value,
				min: Math.min(stats?.min ?? value, value),
				max: Math.max(stats?.max ?? value, value),
			};
		}
	});
	return cells;
};

type BoundarySource = { objectTypeRid: string; geometryProperty: string; keyProperty: string };
type BoundaryTileset = { valueTypes?: { valueTypeApiName?: string; tileFeatureProperty?: string }[]; source?: Partial<BoundarySource> };

const boundarySourceOf = async (definition: unknown, property: string) => {
	const typeRids = new Set(objectSetResultTypes(definition).map((type) => type.rid));
	const valueTypeRid = allObjectTypes()
		.filter((type) => typeRids.has(type.rid))
		.flatMap((type) => Object.values(type.propertyTypes))
		.find((item) => [item.rid, item.id, item.apiName].includes(property))?.valueType?.rid;
	const apiName = valueTypeRid && findValueType(valueTypeRid)?.apiName;
	if (!apiName) return undefined;
	const { boundaryTilesets } = await tileConfiguration();
	for (const { valueTypes, source } of (Array.isArray(boundaryTilesets) ? boundaryTilesets : []) as BoundaryTileset[]) {
		const idColumn = valueTypes?.find((item) => item.valueTypeApiName === apiName)?.tileFeatureProperty;
		if (idColumn && source?.objectTypeRid && source.geometryProperty && source.keyProperty) return { ...(source as BoundarySource), idColumn };
	}
	return undefined;
};

type NamedExpression = { name: string; expression: Expression };
const valuesOf = (expressions: NamedExpression[], cell: Cell) =>
	expressions.flatMap(({ name, expression }): [string, number][] => {
		const value = evaluate(expression, cell);
		return value === undefined ? [] : [[name, value]];
	});

const boundaryTile = async (tile: { z: number; x: number; y: number }, cells: Map<string, Cell>, expressions: NamedExpression[], excludeEmpty: boolean, source: BoundarySource & { idColumn: string; idProperty: string }) => {
	const type = allObjectTypes().find((item) => [item.rid, item.apiName].includes(source.objectTypeRid));
	if (!type) return badTile("the boundary object type does not exist");
	const propertyId = propertyIds();
	const [geometryId, keyId, idId] = [source.geometryProperty, source.keyProperty, source.idProperty].map((name) => propertyId(type.apiName, name));
	const features: Shape[] = [];
	await eachRow({ type: "base", base: { objectTypeId: type.apiName } }, (_typeId, row) => {
		const cell = cells.get(row[keyId]);
		if (!cell && excludeEmpty) return;
		const geometry = rowGeometry(row, geometryId, derivedValues(type.apiName, row));
		if (geometry?.type !== "Polygon" && geometry?.type !== "MultiPolygon") return;
		features.push({
			id: features.length + 1,
			geometry,
			properties: { ...Object.fromEntries(valuesOf(expressions, cell ?? { count: 0, stats: {} })), [source.idColumn]: row[idId] },
		});
	});
	const { bytes, count } = encodeShapes([{ name: "aggregation", features }], tile.z, tile.x, tile.y, extent);
	return octet(count ? bytes : new Uint8Array());
};

const geohashTile = async (tile: { z: number; x: number; y: number }, definition: unknown, { property, precision }: { property: string; precision: number }, expressions: NamedExpression[]) => {
	const propertyId = propertyIds();
	const boxes = new Map<string, [number, number, number, number] | undefined>();
	const boxOf = (hash: string) => {
		const bounds = geohashBounds(hash);
		if (!bounds) return undefined;
		const [left, top] = project(bounds.west, bounds.north, tile.z);
		const [right, bottom] = project(bounds.east, bounds.south, tile.z);
		const clip = (value: number, origin: number) => Math.round(Math.max(0, Math.min(1, value - origin)) * extent);
		const box: [number, number, number, number] = [clip(left, tile.x), clip(top, tile.y), clip(right, tile.x), clip(bottom, tile.y)];
		return box[0] < box[2] && box[1] < box[3] ? box : undefined;
	};
	const cells = await cellsOf(definition, expressions, (typeId, row) => {
		const geometry = propertyId(typeId, property);
		const point = geohashProperties.has(`${typeId}.${geometry}`) && row[geometry] ? decodeGeohash(row[geometry]) : undefined;
		if (!point) return undefined;
		const hash = encodeGeohash(point[0], point[1], precision);
		if (!boxes.has(hash)) boxes.set(hash, boxOf(hash));
		return boxes.get(hash) ? hash : undefined;
	});
	const features = [...cells].map(([hash, cell], index): Feature => ({
		id: index + 1,
		box: boxes.get(hash) as [number, number, number, number],
		props: [["geohash", { text: hash }], ...valuesOf(expressions, cell).map(([name, value]): Prop => [name, String(value)])],
	}));
	return octet(encodeTile("aggregation", features));
};

const aggregationTile = async (ctx: Ctx, rid: string, parts: string[]) => {
	const tile = parseTile(parts);
	if (!tile) return badTile("zoom, xTile and yTile must be valid web mercator tile coordinates");
	const definition = objectSetDefinitionOf(rid);
	if (!definition) return notFound(rid);
	const request = await ctx.body();
	if (!request?.grouping) return octet(new Uint8Array());
	const expressions: NamedExpression[] = Array.isArray(request.expressions) ? request.expressions : [];
	if (!expressions.every((item) => typeof item?.name === "string" && isExpression(item.expression)))
		return badTile("an expression is not a known aggregation or operation");
	const { grouping } = request;
	const excludeEmpty = request.excludeEmpty === true;
	if (grouping.type === "geohash") {
		const { property, precision } = grouping.geohash ?? {};
		if (typeof property !== "string" || !Number.isInteger(precision) || precision < 1 || precision > 12)
			return badTile("the geohash grouping needs a property and a precision from 1 to 12");
		return geohashTile(tile, definition, { property, precision }, expressions);
	}
	if (grouping.type === "link") {
		const { link, geometry, boundaryObjectTypeRid } = grouping.link ?? {};
		if (![link, geometry, boundaryObjectTypeRid].every((value) => typeof value === "string"))
			return badTile("the link grouping needs a link, a geometry and a boundary object type");
		const joins = new Map(objectSetResultTypes(definition).flatMap(({ id }) => {
			const keys = linkKeys(link, id, boundaryObjectTypeRid);
			return keys ? [[id, keys] as const] : [];
		}));
		const [join] = joins.values();
		const primaryKey = allObjectTypes().find((type) => type.rid === boundaryObjectTypeRid)?.primaryKeys[0];
		if (!join || !primaryKey) return badTile("the link does not connect the object set to the boundary object type");
		const cells = await cellsOf(definition, expressions, (typeId, row) => row[joins.get(typeId)?.from ?? ""]);
		return boundaryTile(tile, cells, expressions, excludeEmpty, { objectTypeRid: boundaryObjectTypeRid, geometryProperty: geometry, keyProperty: join.to, idColumn: primaryKey, idProperty: primaryKey });
	}
	if (grouping.type === "boundaries") {
		const property = grouping.boundaries?.property;
		if (typeof property !== "string") return badTile("the boundaries grouping needs a property");
		const source = await boundarySourceOf(definition, property);
		if (!source) return badTile("no boundary tileset with a source is configured for the value type of the property");
		const propertyId = propertyIds();
		const cells = await cellsOf(definition, expressions, (typeId, row) => row[propertyId(typeId, property)]);
		return boundaryTile(tile, cells, expressions, excludeEmpty, { ...source, idProperty: source.keyProperty });
	}
	return badTile("the grouping must be geohash, boundaries or link");
};

const tileRenderable = () => {
	const geo = geoTypeIds();
	return new Set(
		allObjectTypes()
			.filter((t) => geo.has(t.apiName))
			.map((t) => t.rid),
	);
};

const tileConfiguration = async () => {
	const configs = await kvGet<Record<string, Record<string, unknown>>>("opus-server", "configs");
	return configs?.[`map/${org.rid}`] ?? {};
};

export const handleTiles = async (ctx: Ctx, path: string) => {
	if (path === "/tiles/v2/boundaries" && ctx.method === "GET") {
		const config = await tileConfiguration();
		return json({ tilesets: Array.isArray(config.boundaryTilesets) ? config.boundaryTilesets : [] });
	}
	if (path === "/tiles/v2/status" && ctx.method === "GET") {
		const config = await tileConfiguration();
		return json({
			objectSetTiles: {
				supported: config.objectSetTilesEnabled !== false,
				maxFeaturesPerTile: maxFeatures,
				objectTypeRids: [...tileRenderable()],
			},
			choroplethTiles: { supported: config.objectSetTilesEnabled !== false, groupings: ["geohash", "boundaries", "link"] },
			tileFormat: "application/vnd.mapbox-vector-tile",
		});
	}
	if (path === "/tile-status/batch" && ctx.method === "POST") {
		const body = await ctx.body();
		const requested: unknown = Array.isArray(body) ? body : (body?.objectTypeRids ?? []);
		if (!Array.isArray(requested) || requested.some((rid) => typeof rid !== "string"))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const rids: string[] = requested;
		const config = await tileConfiguration();
		const geo = config.objectSetTilesEnabled === false ? new Set<string>() : tileRenderable();
		return json(
			Object.fromEntries(
				rids.map((rid) => [
					rid,
					geo.has(rid)
						? {
								type: "notComputed",
								notComputed: {
									reason: "OQL high scale tiles are not computed by this installation, object set tiles are served from /tiles/v2/object-set",
								},
							}
						: {
								type: "unsupported",
								unsupported: { reason: config.objectSetTilesEnabled === false ? "object set tiles are disabled" : "object type has no geohash property" },
							},
				]),
			),
		);
	}
	const objectSet = path.match(/^\/tiles\/v2\/object-set\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/);
	if (objectSet && ctx.method === "GET") {
		if ((await tileConfiguration()).objectSetTilesEnabled === false)
			return json({ errorCode: "FAILED_PRECONDITION", errorName: "Default:FailedPrecondition" }, 412);
		return objectSetTile(ctx, decodeURIComponent(objectSet[1]), objectSet.slice(2));
	}
	const choropleth = path.match(/^\/tiles\/v2\/choropleth\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/);
	if (choropleth && ctx.method === "POST") {
		if ((await tileConfiguration()).objectSetTilesEnabled === false)
			return json({ errorCode: "FAILED_PRECONDITION", errorName: "Default:FailedPrecondition" }, 412);
		return aggregationTile(ctx, decodeURIComponent(choropleth[1]), choropleth.slice(2));
	}
	return undefined;
};
