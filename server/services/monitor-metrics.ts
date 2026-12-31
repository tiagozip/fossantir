import { type Ctx, json, type Service } from "../router";
import { monitorReadable } from "./monitor-events";
import { monitorEvents, monitors } from "./object-sentinel";

type Request = {
	monitorRid?: string;
	monitorRids?: string[];
	eventId?: string;
	objectTypeRid?: string;
	objectTypeId?: string;
	branchRid?: string;
	startTime?: string;
	endTime?: string;
	bucketSizeMs?: number;
	bucketWidthMs?: number;
};
const requested = (body: Request) =>
	body.monitorRids ?? (body.monitorRid ? [body.monitorRid] : []);
const events = (rid: string) => monitorEvents.get(rid) ?? [];
const dependencyRids = (rid: string) => {
	const monitor = monitors.get(rid)?.versions.at(-1);
	if (!monitor) return [];
	const result = new Set<string>();
	const visit = (value: unknown) => {
		if (!value || typeof value !== "object") return;
		for (const [key, child] of Object.entries(value)) {
			if (
				(key === "monitorRid" || key === "automationRid") &&
				typeof child === "string"
			)
				result.add(child);
			else visit(child);
		}
	};
	visit(monitor.logic);
	visit(monitor.metadata);
	result.delete(rid);
	return [...result];
};
export const handleMonitorMetrics = async (ctx: Ctx) => {
	const path = ctx.path.replace(/^\/(?:object-sentinel|ai-fde)\/api/, "");
	if (!path.startsWith("/monitorMetrics/")) return undefined;
	const body: Request = ctx.method === "POST" ? await ctx.body() : {};
	const evaluation = path.match(
		/^\/monitorMetrics\/evaluationInformation\/([^/]+)$/,
	);
	if (ctx.method === "GET" && evaluation) {
		const rid = decodeURIComponent(evaluation[1]);
		const entry = monitorReadable(rid) ? monitors.get(rid) : undefined;
		if (!entry)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const branch = ctx.url.searchParams.get("branchRid");
		const monitor = entry.versions.findLast(
			(value) => branch == null || value.metadata.branchRid === branch,
		);
		if (!monitor)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const values = events(rid).filter(
			(event) => branch == null || event.branchRid === branch,
		);
		return json({
			monitorRid: rid,
			monitorVersion: monitor.metadata.version,
			lastEvaluation: values.at(-1) ?? null,
			totalEvaluations: values.length,
			status: (
				monitor.metadata.disabled as
					| { isDisabledIndefinitely?: boolean }
					| undefined
			)?.isDisabledIndefinitely
				? "DISABLED"
				: "RUNNING",
		});
	}
	const session = path.match(/^\/monitorMetrics\/telemetrySession\/([^/]+)$/);
	if (ctx.method === "GET" && session) {
		const rid = decodeURIComponent(session[1]);
		if (!monitorReadable(rid))
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const values = events(rid);
		return json({
			monitorRid: rid,
			telemetrySession: {
				monitorRid: rid,
				eventCount: values.length,
				lastEventId: values.at(-1)?.eventId ?? null,
			},
		});
	}
	if (ctx.method !== "POST") return undefined;
	if (path === "/monitorMetrics/runningMonitors") {
		const objectType = body.objectTypeRid ?? body.objectTypeId;
		const values = [...monitors.entries()].flatMap(([rid, entry]) => {
			if (!monitorReadable(rid)) return [];
			const monitor = entry.versions.find(
				(value) => value.metadata.version === entry.published,
			);
			if (
				!monitor ||
				(
					monitor.metadata.disabled as
						| { isDisabledIndefinitely?: boolean }
						| undefined
				)?.isDisabledIndefinitely
			)
				return [];
			const logic = monitor.logic as {
				event?: { eventType?: { objectSetEvent?: { objectTypeRid?: string } } };
			};
			if (objectType && !JSON.stringify(logic).includes(objectType)) return [];
			return [{ monitorRid: rid, rid, version: monitor.metadata.version }];
		});
		return json({ monitors: values, values });
	}
	if (
		[
			"/monitorMetrics/dependentAutomations",
			"/monitorMetrics/upstreamAutomationEventTriggers",
			"/monitorMetrics/downstreamAutomationEventTriggers",
		].includes(path)
	) {
		const wanted = requested(body);
		const edges = [...monitors.keys()].filter(monitorReadable).flatMap((downstreamRid) =>
			dependencyRids(downstreamRid).filter(monitorReadable).map((upstreamRid) => ({
				upstreamRid,
				downstreamRid,
				monitorRid: downstreamRid,
				triggerMonitorRid: upstreamRid,
			})),
		);
		const values = edges.filter(
			(edge) =>
				!wanted.length ||
				(path.endsWith("upstreamAutomationEventTriggers")
					? wanted.includes(edge.downstreamRid)
					: wanted.includes(edge.upstreamRid)),
		);
		return json({
			dependencies: values,
			triggers: values,
			automations: values,
			values,
		});
	}
	if (path === "/monitorMetrics/traceData") {
		const rid = body.monitorRid ?? "";
		const event = (monitorReadable(rid) ? events(rid) : []).find(
			(value) =>
				value.eventId === body.eventId &&
				(body.branchRid == null || value.branchRid === body.branchRid),
		);
		if (!event)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				404,
			);
		const traceData = Object.fromEntries(
			event.effects.map((effect) => [
				effect.effectId,
				effect.executions.map((execution, index) => ({
					effectExecutionId: `${event.eventId}:${effect.effectId}:${index}`,
					traceMetadata: {
						status: effect.status,
						startedAt: effect.startedAt,
						completedAt: effect.completedAt,
						input: execution.input,
						output: execution.output ?? null,
						error: execution.error ?? null,
					},
				})),
			]),
		);
		return json({ traceData });
	}
	if (path === "/monitorMetrics/telemetry/bucketed") {
		const width = Math.max(
			1000,
			Number(body.bucketSizeMs ?? body.bucketWidthMs ?? 60_000),
		);
		const start = body.startTime ? Date.parse(body.startTime) : 0;
		const end = body.endTime ? Date.parse(body.endTime) : Date.now();
		if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
			return json(
				{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
				400,
			);
		const buckets = new Map<
			number,
			{ startTime: string; count: number; failures: number }
		>();
		for (const event of [...monitorEvents.values()].flat()) {
			if (!monitorReadable(event.monitorRid)) continue;
			if (requested(body).length && !requested(body).includes(event.monitorRid))
				continue;
			const time = Date.parse(event.timestamp);
			if (time < start || time > end) continue;
			const at = Math.floor(time / width) * width;
			const bucket = buckets.get(at) ?? {
				startTime: new Date(at).toISOString(),
				count: 0,
				failures: 0,
			};
			bucket.count++;
			if (event.status === "FAILED") bucket.failures++;
			buckets.set(at, bucket);
		}
		const values = [...buckets.entries()]
			.sort(([left], [right]) => left - right)
			.map(([, value]) => value);
		return json({ buckets: values, values });
	}
	return undefined;
};
export default {
	name: "monitor-metrics",
	prefix: "/ai-fde/api/monitorMetrics",
	handle: handleMonitorMetrics,
} satisfies Service;
