import { boundsOf, type Feature, type Geometry } from "../lib/geo-tiles";
import { json, type Service } from "../router";
import { pageObjectSet } from "./object-set-service";

const geometry = (value: unknown): Geometry | undefined => {
	if (!value || typeof value !== "object") return undefined;
	const wire = value as { type: string; geoPoint?: { longitude: number; latitude: number }; geoShape?: Geometry; string?: string };
	if (wire.type === "geoPoint" && wire.geoPoint) {
		const { longitude, latitude } = wire.geoPoint;
		if (Number.isFinite(longitude) && Number.isFinite(latitude)) return { type: "Point", coordinates: [longitude, latitude] };
	}
	if (wire.type === "geoShape" && wire.geoShape) return wire.geoShape;
	if (wire.type === "string" && wire.string?.startsWith("{")) {
		try {
			const shape = JSON.parse(wire.string);
			if (Array.isArray(shape?.coordinates)) return shape;
		} catch {
			return undefined;
		}
	}
	return undefined;
};

export default {
	name: "bounding-box",
	prefix: "/opus-server/api/bbox",
	async handle(ctx) {
		if (ctx.method !== "POST" || ctx.path !== `${this.prefix}/compute`) return undefined;
		const request = await ctx.body();
		if (!request?.objectSet || !Array.isArray(request.geometryPropertyTypeRids))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "BoundingBox:InvalidRequest" }, 400);
		const definition = request.objectSet.type === "definition" ? request.objectSet.definition : request.objectSet;
		const properties = new Set(request.geometryPropertyTypeRids);
		const features: Feature[] = [];
		const collect = async (token: string | null): Promise<void> => {
			const page = await pageObjectSet(definition, [], 1000, token);
			for (const object of page.objects) {
				if (request.objectTypeRid && object.objectTypeRid !== request.objectTypeRid) continue;
				for (const [rid, value] of Object.entries(object.properties)) {
					if (!properties.has(rid)) continue;
					const shape = geometry(value);
					if (shape) features.push({ id: features.length, geometry: shape, properties: {} });
				}
			}
			if (page.next) await collect(page.next);
		};
		await collect(null);
		const bbox = boundsOf(features);
		if (!bbox?.every(Number.isFinite)) return json({ type: "MultiPoint", coordinates: [] });
		const [west, south, east, north] = bbox;
		return json({ type: "MultiPoint", coordinates: [[west, south], [east, north]] });
	},
} satisfies Service;
