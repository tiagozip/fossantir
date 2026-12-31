import { migrate, pg } from "../db";
import { assertAccess, READ } from "../lib/access";
import { json, type Service } from "../router";

type Input = { integrationRid?: unknown };
type Point = {
	trackId: string;
	latitude: number;
	longitude: number;
	timestamp: number;
};
const prefix = "/ai-fde/api";

export default {
	name: "integration-observability",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (
			method !== "PUT" ||
			(rest !== "/integration/observability/latest" &&
				rest !== "/integration/observability/latestV2")
		)
			return undefined;
		const input = (await body()) as Input;
		const integrationRid =
			typeof input?.integrationRid === "string" ? input.integrationRid : "";
		await migrate();
		const rows = await pg`
			select datasource_rid, dataset_rid, configuration, observations
			from geotime_datasources
			where integration_rid = ${integrationRid}
			order by datasource_rid`;
		for (const row of rows) await assertAccess(row.dataset_rid, READ);
		const latest = new Map<string, Point>();
		for (const row of rows)
			for (const point of (Array.isArray(row.observations)
				? row.observations
				: []) as Point[]) {
				const current = latest.get(point.trackId);
				if (!current || point.timestamp >= current.timestamp)
					latest.set(point.trackId, point);
			}
		const observations = [...latest.values()]
			.sort((a, b) => b.timestamp - a.timestamp)
			.map((point) => ({
				entityId: point.trackId,
				timestamp: new Date(point.timestamp).toISOString(),
				position: {
					type: "lonLat",
					lonLat: { latitude: point.latitude, longitude: point.longitude },
				},
				customFields: {},
			}));
		const errors = rows.flatMap((row) => {
			const stored = row.configuration?.errors;
			return Array.isArray(stored)
				? stored.map((error) => ({
						integration: { integrationRid, datasourceRid: row.datasource_rid },
						error,
					}))
				: [];
		});
		return json({ observations, errors });
	},
} satisfies Service;
