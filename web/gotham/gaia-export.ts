import type { Obj, ObjectType } from "./api";
import type { MapAnnotation } from "./gaia-content";
import { objectGeometryOverlays, serializeObjectGeometry, type GeoJSONGeometry } from "./gaia-object-geometry";

type Feature = { type: "Feature"; geometry: GeoJSONGeometry; properties: Record<string, unknown> };

export const mapGeoJson = (objects: Obj[], annotations: MapAnnotation[], types: readonly ObjectType[] = []) => ({
	type: "FeatureCollection" as const,
	features: [
		...objectGeometryOverlays(objects, types).flatMap(({ object, property, geometry }): Feature[] => {
			const encoded = serializeObjectGeometry(geometry);
			return encoded ? [{ type: "Feature", geometry: encoded, properties: { ...object, ...(property && { geometryProperty: property }) } }] : [];
		}),
		...annotations.map((annotation): Feature => ({
			type: "Feature",
			geometry: annotation.kind === "point"
				? { type: "Point", coordinates: annotation.coords[0] }
				: annotation.kind === "line"
					? { type: "LineString", coordinates: annotation.coords }
					: { type: "Polygon", coordinates: [[...annotation.coords, annotation.coords[0]]] },
			properties: { id: annotation.id, label: annotation.label, color: annotation.color, annotation: true },
		})),
	],
});

export const geoJsonFilename = (title: string) => `${title.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 120) || "Untitled map"}.geojson`;
