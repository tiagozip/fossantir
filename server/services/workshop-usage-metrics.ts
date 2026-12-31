import { assertAccess } from "../lib/access";
import { json, type Service } from "../router";
import { receivedLogs } from "./log-receiver";

const prefix = "/carbon-server/api/workshop-usage-metrics";
type Metric = { startTimeInclusive: string; count: number };

const countPoint = (points: Metric[], date: string) => {
	const point = points.find((item) => item.startTimeInclusive === date);
	if (point) point.count += 1;
	else points.push({ startTimeInclusive: date, count: 1 });
	points.sort((a, b) => a.startTimeInclusive.localeCompare(b.startTimeInclusive));
};

export default {
	name: "workshop-usage-metrics",
	prefix,
	async handle({ path, method, body }) {
		const match = path.slice(prefix.length).match(/^\/(actions|layouts)\/([^/]+)$/);
		if (method !== "POST" || !match) return undefined;
		const moduleRid = decodeURIComponent(match[2]);
		await assertAccess(moduleRid);
		const input = (await body()) ?? {};
		const start = Date.parse(input.startDate ?? "1970-01-01");
		const end = Date.parse(input.endDate ?? new Date().toISOString());
		if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return json({ errorName: "Default:InvalidArgument", parameters: { message: "Invalid date range" } }, 400);
		const actionUsageMetrics: Record<string, { successes: Metric[] }> = Object.create(null);
		const pageUsageMetrics: Record<string, { views: Metric[] }> = Object.create(null);
		const overlayUsageMetrics: Record<string, { views: Metric[] }> = Object.create(null);
		const tabUsageMetrics: Record<string, { views: Metric[] }> = Object.create(null);
		for (const entry of receivedLogs()) {
			const value = entry.value;
			const event = (value.payload ?? value) as Record<string, unknown>;
			const fields = (event.values ?? event) as Record<string, unknown>;
			if (fields.moduleRid !== moduleRid) continue;
			const time = String(event.time ?? entry.receivedAt);
			const timestamp = Date.parse(time);
			if (timestamp < start || timestamp > end || !Number.isFinite(timestamp)) continue;
			const date = new Date(Math.floor(timestamp / 86400000) * 86400000).toISOString();
			if (typeof fields.actionRid === "string" && fields.success === true && (!Array.isArray(input.actionRids) || input.actionRids.includes(fields.actionRid))) {
				const bucket = actionUsageMetrics[fields.actionRid] ?? { successes: [] };
				countPoint(bucket.successes, date);
				actionUsageMetrics[fields.actionRid] = bucket;
			}
			for (const [key, metrics] of [["pageId", pageUsageMetrics], ["overlayId", overlayUsageMetrics], ["tabId", tabUsageMetrics]] as const) {
				const id = fields[key];
				if (typeof id === "string") {
					const bucket = metrics[id] ?? { views: [] };
					countPoint(bucket.views, date);
					metrics[id] = bucket;
				}
			}
		}
		return json(match[1] === "actions" ? { actionUsageMetrics } : { pageUsageMetrics, overlayUsageMetrics, tabUsageMetrics });
	},
} satisfies Service;
