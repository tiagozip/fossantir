import type { Handler } from "../router";
import { json } from "../router";
import { invalidArgument } from "./conjure";
import { polisDocuments } from "./polis-config";
import { org } from "./store";
import { haversine } from "./track-correlation";

const record = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);

const point = (value: unknown) => {
	if (!record(value) || value.type !== "Point" || !Array.isArray(value.coordinates)) return undefined;
	const [lon, lat] = value.coordinates;
	if (typeof lon !== "number" || typeof lat !== "number" || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return undefined;
	return { lon, lat };
};

const gazetteers = async () => {
	const documents = await polisDocuments(org.rid);
	return documents.flatMap(({ revision }) => {
		const content = revision.content;
		if (!record(content) || !record(content.gazetteers)) return [];
		return Object.entries(content.gazetteers).flatMap(([dataSource, gazetteer]) => {
			if (!record(gazetteer) || !Array.isArray(gazetteer.locations)) return [];
			const locations = gazetteer.locations.flatMap((location: unknown) => {
				if (!record(location) || typeof location.id !== "string" || typeof location.locationName !== "string") return [];
				const at = point(location.geometry);
				return at ? [{ at, result: { id: location.id, locationName: location.locationName, country: typeof location.country === "string" ? location.country : "", geometry: location.geometry } }] : [];
			});
			return [{ dataSource, locations }];
		});
	});
};

export const polisSearch: Handler = async ({ path, method, body }) => {
	if (method === "GET" && path === "/ai-fde/api/datasource/all")
		return json([...new Set((await gazetteers()).map(({ dataSource }) => dataSource))].sort());
	const reverse = path === "/ai-fde/api/reverse";
	if (method !== "PUT" || (!reverse && path !== "/ai-fde/api/" && path !== "/ai-fde/api")) return undefined;
	const input = await body();
	if (!record(input)) return invalidArgument();
	const center = point(reverse ? input.point : input.centerPoint);
	const query = typeof input.query === "string" ? input.query.trim().toLowerCase() : "";
	if (reverse ? !center : !query || (input.centerPoint != null && !center)) return invalidArgument();
	const limit = reverse ? 1 : typeof input.maxResults === "number" && Number.isInteger(input.maxResults) ? Math.max(0, Math.min(100, input.maxResults)) : 25;
	const ranked = (await gazetteers()).flatMap(({ dataSource, locations }) => locations.flatMap(({ at, result }) => {
		const label = `${result.locationName} ${result.country}`.toLowerCase();
		if (!reverse && !label.includes(query)) return [];
		return [{ dataSource, result, distance: center ? haversine(center, at) : 0 }];
	})).sort((a, b) => a.distance - b.distance || a.result.locationName.localeCompare(b.result.locationName));
	const groups = Map.groupBy(ranked.slice(0, limit), ({ dataSource }) => dataSource);
	return json(Array.from(groups, ([dataSource, matches]) => ({ dataSource, results: matches.map(({ result }) => result) })));
};
