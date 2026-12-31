import { tableFromArrays, tableToIPC } from "apache-arrow";
import { migrate, pg } from "../db";
import { assertAccess, READ } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { readObservations, record, text, type Data, type Observation } from "../lib/geotime-index";
import { branchesOf, byRid } from "../lib/store";
import { json, type Service } from "../router";

const strings = (value: unknown) => Array.isArray(value) ? value.map(String) : [];
const timestamp = (value: unknown) => typeof value === "number" ? value : Date.parse(text(value));
const insideRing = (x: number, y: number, ring: number[][]) => {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
};
const inGeometry = (p: Observation, shape: Data) => {
	const geometry = record(shape.geometry ?? shape);
	if (shape.relation && shape.relation !== "INTERSECTS" && shape.relation !== "WITHIN") return false;
	if (geometry.type === "Point") return JSON.stringify(geometry.coordinates) === JSON.stringify([p.longitude, p.latitude]);
	const polygon = (coordinates: unknown) => {
		if (!Array.isArray(coordinates) || !coordinates.length) return false;
		return insideRing(p.longitude, p.latitude, coordinates[0]) && !coordinates.slice(1).some((ring) => insideRing(p.longitude, p.latitude, ring));
	};
	if (geometry.type === "Polygon") return polygon(geometry.coordinates);
	if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) return geometry.coordinates.some(polygon);
	return false;
};
const matches = (p: Observation, query: Data): boolean => {
	if (!query.type) return true;
	const value = record(query[text(query.type)]);
	if (query.type === "or" || query.type === "and") {
		const queries = Array.isArray(value.queries) ? value.queries : [];
		return query.type === "or" ? queries.some((q) => matches(p, record(q))) : queries.every((q) => matches(p, record(q)));
	}
	if (query.type === "time") return (!value.gte || p.timestamp >= timestamp(value.gte)) && (!value.lte || p.timestamp <= timestamp(value.lte));
	if (query.type === "geotime") return matches(p, { type: "time", time: value.time }) && inGeometry(p, record(value.geo));
	if (query.type === "geo") return inGeometry(p, value);
	return false;
};
const selectTracks = (all: Observation[], set: Data): Observation[] => {
	if (!set.type) return all;
	if (set.type === "intersect") {
		const left = selectTracks(all, record(record(set.intersect).left));
		const right = new Set(selectTracks(all, record(record(set.intersect).right)).map((p) => p.trackId));
		return left.filter((p) => right.has(p.trackId));
	}
	if (set.type === "tracks") {
		const ids = new Set(strings(record(set.tracks).trackIds ?? set.tracks));
		return all.filter((p) => ids.has(p.trackId));
	}
	if (set.type === "filtered") {
		const filtered = record(set.filtered);
		return all.filter((p) => matches(p, record(filtered.query ?? filtered)));
	}
	return [];
};

export default {
	name: "geotime-search",
	prefix: "/ai-fde/api",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/ai-fde/api".length);
		const match = /^\/(v2\/)?search\/(latest|tracks\/ids|tracks\/observations(?:\/deserialized)?)$/.exec(rest);
		if (!match || method !== "PUT") return undefined;
		await migrate();
		const input = record(await body());
		const datasetAndBranch = record(input.datasetAndBranch);
		const [row] = match[1] ? [] : await pg`select * from geotime_datasources where datasource_rid = ${text(input.datasourceRid)}`;
		const datasetRid = match[1] ? text(datasetAndBranch.datasetRid) : text(row?.dataset_rid);
		if (!datasetRid || byRid(datasetRid)?.type !== "dataset") return resourceNotFound("Default:NotFound", { datasourceRid: input.datasourceRid, datasetRid });
		await assertAccess(datasetRid, READ);
		const branch = match[1] ? text(datasetAndBranch.branch) || "master" : text(row.branch);
		if (!branchesOf(datasetRid).some((entry) => entry.id === branch)) return resourceNotFound("Default:NotFound", { datasetRid, branch });
		const observations = await readObservations(datasetRid, branch, record(row?.configuration));
		const rows = selectTracks(observations, record(input.set)).filter((p) => matches(p, record(input.query)));
		const ids = strings(input.tracks);
		const grouped = new Map<string, Observation[]>();
		for (const p of rows) {
			if (ids.length && !ids.includes(p.trackId)) continue;
			const entries = grouped.get(p.trackId) ?? [];
			entries.push(p);
			grouped.set(p.trackId, entries);
		}
		const sorted = [...grouped].sort(([a], [b]) => a.localeCompare(b));
		const offset = Math.max(0, Number(input.pageToken) || 0);
		const size = Math.min(500, Math.max(1, Number(input.pageSize) || 100));
		const page = sorted.slice(offset, offset + size);
		const nextPageToken = offset + page.length < sorted.length ? String(offset + page.length) : null;
		if (match[2] === "tracks/ids") return json({ tracks: page.map(([id]) => id), nextPageToken });
		if (match[2] === "latest") return json({ response: Object.fromEntries(page.map(([id, points]) => [id, points.at(-1)])), nextPageToken });
		if (match[2] === "tracks/observations") {
			const points = page.flatMap(([, entries]) => entries);
			const table = tableFromArrays({
				trackId: points.map((p) => p.trackId),
				latitude: Float64Array.from(points.map((p) => p.latitude)),
				longitude: Float64Array.from(points.map((p) => p.longitude)),
				timestamp: Float64Array.from(points.map((p) => p.timestamp)),
			});
			const headers: Record<string, string> = { "content-type": "application/octet-stream" };
			if (nextPageToken) headers["x-next-page-token"] = nextPageToken;
			return new Response(tableToIPC(table, "stream"), { headers });
		}
		const response = Object.fromEntries(page.map(([id, points]) => [id, {
			latitudes: points.map((p) => p.latitude),
			longitudes: points.map((p) => p.longitude),
			timestamps: points.map((p) => p.timestamp),
		}]));
		return json({ response, nextPageToken });
	},
} satisfies Service;
