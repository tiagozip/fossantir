import {
	boundsOf,
	encodeTile,
	featuresOf,
	type GeoSource,
	geoSources,
	mvtResponse,
	parseTilePath,
	resolveSource,
} from "../lib/geo-tiles";
import { type Ctx, json, type Service } from "../router";

const mrsPrefix = "/map-rendering-service/api/tiles";
const opusPrefix = "/opus-server/api/tiles/v1";
const palette = ["#4C90F0", "#62D96B", "#FFB366", "#C274C2", "#2D72D2"];

const notFound = (name: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `MapRenderingService:${name}NotFound` },
		{ status: 404 },
	);

export const tileUrl = (rid: string, field?: string) =>
	`${mrsPrefix}/${encodeURIComponent(rid)}/{z}/{x}/{y}.mvt${field ? `?geometry=${encodeURIComponent(field)}` : ""}`;

const objectTypeRid = (source: GeoSource) =>
	`ri.ontology.main.object-type.${source.name}`;

export type SeedRenderer = {
	rid: string;
	version: string;
	displayName: string;
	inputType: { type: "objectType"; objectType: string };
	datasetRid: string;
	geometryField: string;
	style: { color: string; radius: number; lineWidth: number; fillOpacity: number };
	tiles: string[];
};

export const seedRenderers = (): SeedRenderer[] =>
	geoSources().flatMap((source, index) =>
		source.geometryFields.map((field) => ({
			rid: `ri.map-rendering-service.main.renderer.seed-${source.name}-${field}`,
			version: "1.0.0",
			displayName: `${source.name} ${field}`,
			inputType: { type: "objectType", objectType: objectTypeRid(source) },
			datasetRid: source.datasetRid,
			geometryField: field,
			style: {
				color: palette[index % palette.length],
				radius: 6,
				lineWidth: 2,
				fillOpacity: 0.3,
			},
			tiles: [tileUrl(source.datasetRid, field)],
		})),
	);

const inputRid = (input: unknown) => {
	if (typeof input === "string") return input;
	const value = input as Record<string, unknown> | undefined;
	if (!value) return undefined;
	const inner = value[String(value.type)] ?? value;
	if (typeof inner === "string") return inner;
	const record = inner as Record<string, unknown>;
	const rid = record?.objectType ?? record?.rid ?? record?.datasetRid;
	return typeof rid === "string" ? rid : undefined;
};

export const executeRender = async (body: Record<string, unknown>) => {
	const all = seedRenderers();
	const wanted = new Set(
		(Array.isArray(body.renderers) ? body.renderers : [])
			.map((r) => (typeof r === "string" ? r : (r as { rid?: string })?.rid))
			.filter(Boolean),
	);
	const inputs = (Array.isArray(body.inputs) ? body.inputs : [])
		.map(inputRid)
		.filter((r): r is string => !!r)
		.map(resolveSource)
		.filter((s): s is GeoSource => !!s);
	const chosen = all.filter(
		(r) =>
			wanted.has(r.rid) ||
			inputs.some(
				(s) =>
					s.datasetRid === r.datasetRid &&
					(!body.geometryField || body.geometryField === r.geometryField),
			),
	);
	const layers = await Promise.all(
		chosen.map(async (renderer) => {
			const source = resolveSource(renderer.datasetRid) as GeoSource;
			const features = await featuresOf(source, renderer.geometryField);
			return {
				id: renderer.rid,
				renderer: { rid: renderer.rid, version: renderer.version },
				inputType: renderer.inputType,
				source: {
					type: "vector",
					tiles: renderer.tiles,
					sourceLayer: source.name,
					bounds: boundsOf(features) ?? null,
				},
				style: renderer.style,
				featureCount: features.length,
				geometryTypes: [...new Set(features.map((f) => f.geometry.type))],
			};
		}),
	);
	return { layers, renderers: chosen.map(({ rid, version }) => ({ rid, version })) };
};

const tile = async (
	ref: string,
	rest: string,
	field: string | undefined,
	layerNames: (source: GeoSource) => string[],
	key?: (source: GeoSource) => (column: string) => string,
) => {
	const coords = parseTilePath(rest);
	if (!coords) return json({ errorCode: "INVALID_ARGUMENT", errorName: "MapRenderingService:InvalidTile" }, { status: 400 });
	const source = resolveSource(ref);
	if (!source) return notFound("Source");
	const requested = field
		? source.geometryFields.find(
				(f) => f === field || field.endsWith(`.${f}`) || (f === "location" && /\.(lat|latitude|lon|lng|longitude)$/i.test(field)),
			)
		: source.geometryFields[0];
	if (!requested) return mvtResponse(new Uint8Array());
	const features = await featuresOf(source, requested, key?.(source));
	const { bytes } = encodeTile(
		layerNames(source).map((name) => ({ name, features })),
		coords.z,
		coords.x,
		coords.y,
	);
	return mvtResponse(bytes);
};

export const mapRenderingTiles = {
	name: "map-rendering-tiles",
	prefix: mrsPrefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const rest = ctx.path.slice(mrsPrefix.length);
		const tilejson = rest.match(/^\/([^/]+)\/tilejson$/);
		if (tilejson) {
			const source = resolveSource(decodeURIComponent(tilejson[1]));
			if (!source) return notFound("Source");
			const field = ctx.url.searchParams.get("geometry") ?? source.geometryFields[0];
			const features = await featuresOf(source, field);
			return json({
				tilejson: "3.0.0",
				name: source.name,
				tiles: [tileUrl(source.datasetRid, field)],
				vector_layers: [{ id: source.name, fields: {} }],
				bounds: boundsOf(features) ?? [-180, -85, 180, 85],
				minzoom: 0,
				maxzoom: 22,
				geometryFields: source.geometryFields,
			});
		}
		const match = rest.match(/^\/([^/]+)\/(.+)$/);
		if (!match) return undefined;
		return tile(
			decodeURIComponent(match[1]),
			match[2],
			ctx.url.searchParams.get("geometry") ?? undefined,
			(source) => [source.name, "default"],
		);
	},
} satisfies Service;

export const opusObjectTiles = {
	name: "opus-object-tiles",
	prefix: opusPrefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const match = ctx.path.slice(opusPrefix.length).match(/^\/([^/]+)\/(.+)$/);
		if (!match) return undefined;
		const ref = decodeURIComponent(match[1]);
		const byRid = ctx.url.searchParams.get("naming") === "RID";
		return tile(
			ref,
			match[2],
			ctx.url.searchParams.get("geometry") ?? undefined,
			(source) => [...new Set(["default", objectTypeRid(source), ref])],
			(source) => (column) =>
				byRid ? `ri.ontology.main.property.${source.name}.${column}` : column,
		);
	},
} satisfies Service;

export default mapRenderingTiles;
