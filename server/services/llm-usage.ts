import { kvGet } from "../db";
import { authorize } from "../lib/access";
import { currentUser } from "../lib/current-user";
import type { LlmUsageEvent } from "../lib/llm-usage";
import { json, type Service } from "../router";

const prefix = "/language-model-service/api/llm/usage";
const localEnrollment = "ri.control-panel.main.enrollment.fossantir";
type Sum = { requests: number; errors: number; inputTokens: number; outputTokens: number; enrollmentLevelRpmRateLimitHits: number; projectLevelRpmRateLimitHits: number; userLevelRpmRateLimitHits: number };
const empty = (): Sum => ({ requests: 0, errors: 0, inputTokens: 0, outputTokens: 0, enrollmentLevelRpmRateLimitHits: 0, projectLevelRpmRateLimitHits: 0, userLevelRpmRateLimitHits: 0 });
const modelOf = (event: LlmUsageEvent) => event.languageModelRid ?? `ri.language-model-service..language-model.${event.modelApiName}`;

const visibleTo = async (events: LlmUsageEvent[]) => {
	const user = currentUser();
	if (user.isAdmin) return events;
	const decisions = new Map<string, boolean>();
	const readable = async (rid: string) => {
		if (!decisions.has(rid)) decisions.set(rid, (await authorize(rid)).allowed);
		return decisions.get(rid) === true;
	};
	const out: LlmUsageEvent[] = [];
	for (const event of events) {
		if (event.userId === user.id) out.push(event);
		else if (event.resourceRid && (await readable(event.resourceRid))) out.push(event);
		else if (!event.resourceRid && event.projectRid && (await readable(event.projectRid))) out.push(event);
	}
	return out;
};

const svc: Service = {
	name: "llm-usage",
	prefix,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		const [enrollmentRid, modelRid, dimension, projectRid, resourceSuffix] = parts;
		const group = modelRid === "language-models" && parts.length === 2 ? "languageModelRid" : dimension === "users" && parts.length === 3 ? "userId" : dimension === "projects" && parts.length === 3 ? "projectRid" : (dimension === "resources" && parts.length === 3) || (dimension === "project" && resourceSuffix === "resources" && parts.length === 5) ? "resourceRid" : undefined;
		if (!group) return undefined;
		const input = (await body()) ?? {};
		const start = input.dateRange?.periodStart ? Date.parse(input.dateRange.periodStart) : 0;
		const end = input.dateRange?.periodEnd ? Date.parse(input.dateRange.periodEnd) : Date.now();
		if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const period = String(input.dateRange?.bucketPeriod ?? "DAY").toUpperCase();
		const bucketMs = period.includes("MINUTE") ? 60_000 : period.includes("HOUR") ? 3_600_000 : 86_400_000;
		const state = await kvGet<{ recent: LlmUsageEvent[] }>("llm-usage", "state");
		const groups = new Map<string, Map<string, Sum>>();
		const inWindow = (state?.recent ?? []).filter((event) => (event.enrollmentRid ?? localEnrollment) === enrollmentRid);
		for (const event of await visibleTo(inWindow)) {
			const time = Date.parse(event.timestamp);
			if (time < start || time > end) continue;
			if (group !== "languageModelRid" && modelOf(event) !== modelRid) continue;
			if (dimension === "project" && event.projectRid !== projectRid) continue;
			if (input.attributionLevel === "PROJECT" && input.attributionRid && event.projectRid !== input.attributionRid) continue;
			if (input.attributionLevel === "RESOURCE" && input.attributionRid && event.resourceRid !== input.attributionRid) continue;
			if (input.attributionLevel === "USER" && input.attributionRid && event.userId !== input.attributionRid) continue;
			const id = group === "languageModelRid" ? modelOf(event) : event[group];
			if (!id) continue;
			if (group === "userId" && !currentUser().isAdmin && id !== currentUser().id) continue;
			const filter = group === "resourceRid" ? input.resourceRids : group === "projectRid" ? input.projectRids : group === "userId" ? input.userIds : input.languageModelRids;
			if (Array.isArray(filter) && !filter.includes(id)) continue;
			const bucket = new Date(Math.floor(time / bucketMs) * bucketMs).toISOString();
			const series = groups.get(id) ?? new Map<string, Sum>();
			const sum = series.get(bucket) ?? empty();
			sum.requests += event.status === "ok" ? 1 : 0;
			sum.errors += event.status === "error" ? 1 : 0;
			sum.inputTokens += event.inputTokens;
			sum.outputTokens += event.outputTokens;
			series.set(bucket, sum);
			groups.set(id, series);
		}
		return json({ usage: [...groups.entries()].map(([rid, series]) => ({ rid, [group]: rid, timeseries: [...series.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([attributedTimestamp, sum]) => ({ attributedTimestamp, data: { sum } })) })) });
	},
};

export default svc;
