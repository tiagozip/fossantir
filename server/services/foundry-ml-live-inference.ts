import { tableFromArrays, tableFromIPC, tableToIPC } from "apache-arrow";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { recordMetricBatch } from "./foundry-telemetry-service";
import { liveDeployment, metricsView, statusOf, transform } from "./foundry-ml-live";
import { recordInference } from "./inference-ledger";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-ml-live/api/inference";
const telemetryState = await persistentMap<string, { container: string; session: string }>("foundry-ml-live", "telemetry");
const telemetryOf = telemetryState.map;

const rid = (kind: string) => `ri.foundry-ml-live.main.${kind}.${crypto.randomUUID()}`;
const telemetry = (liveRid: string) => {
	const existing = telemetryOf.get(liveRid);
	if (existing) return existing;
	const created = { container: rid("telemetry-container"), session: rid("telemetry-session") };
	telemetryOf.set(liveRid, created);
	telemetryState.save();
	return created;
};

const runTransform = async (liveRid: string, payload: unknown, variant: string) => {
	const deployment = liveDeployment(liveRid);
	if (!deployment) return resourceNotFound("Default:NotFound", { liveRid });
	if (!deployment.modelVersionRid || !deployment.task) return conflict("Default:Conflict", { message: "deployment has no trained model" });
	const started = performance.now();
	const result = await transform(deployment, payload);
	const durationMs = performance.now() - started;
	if (!result.ok) return result;
	const body = await result.json();
	if (body?.status === "SUCCEEDED") {
		const session = telemetry(liveRid);
		recordMetricBatch(session.container, { metrics: [{ metric: "fossantir.inference.request.count", tags: { variant }, update: { type: "counter", counter: { update: 1 } } }] }, session.session);
		await recordInference(liveRid, payload, body.output);
	}
	if (variant === "debug") return json({ ...body, flameGraph: { name: "inference", durationMs, children: [{ name: "predict", rows: body.output?.rows?.length ?? 1 }] } });
	return json(variant === "v1" ? { responseData: body.output } : body);
};

export default {
	name: "foundry-ml-live-inference",
	prefix,
	async handle(ctx: Ctx) {
		const m = ctx.path.slice(prefix.length).match(/^\/(ontology-transform|transform|status\/health|status\/readiness|telemetryMetadata)\/([^/]+)(?:\/(arrow|debug|function|udf|v2))?$/);
		if (!m) return undefined;
		const mode = m[1];
		const liveRid = decodeURIComponent(m[2]);
		const tail = m[3] ?? "";
		if (mode === "status/health" && ctx.method === "GET") {
			const deployment = liveDeployment(liveRid);
			return json({ healthy: !!deployment && statusOf(deployment) !== "STOPPED", status: deployment ? statusOf(deployment) : "MISSING", liveRid });
		}
		if (mode === "status/readiness" && ctx.method === "GET") {
			const deployment = liveDeployment(liveRid);
			return json({ ready: !!deployment && statusOf(deployment) === "AVAILABLE", status: deployment ? statusOf(deployment) : "MISSING", liveRid });
		}
		if (mode === "telemetryMetadata" && ctx.method === "GET") {
			const deployment = liveDeployment(liveRid);
			if (!deployment) return resourceNotFound("Default:NotFound", { liveRid });
			const info = telemetry(liveRid);
			return json({ telemetryContainer: info.container, currentTelemetrySession: info.session, metrics: metricsView(deployment) });
		}
		if (ctx.method !== "POST") return undefined;
		if (mode === "transform" && tail === "arrow") {
			const body = await ctx.req.arrayBuffer();
			let table: ReturnType<typeof tableFromIPC>;
			try { table = tableFromIPC(new Uint8Array(body)); } catch { return invalidArgument("Default:InvalidArgument", { message: "invalid Arrow IPC stream" }); }
			const rows = table.toArray().map((row) => row.toJSON());
			const transformed = await runTransform(liveRid, { rows }, "arrow");
			if (!transformed.ok) return transformed;
			const payload = await transformed.json();
			const predictions = tableFromArrays({ prediction: payload.output.predictions });
			return new Response(tableToIPC(table.assign(predictions), "stream"), { status: 200, headers: { "content-type": "application/octet-stream" } });
		}
		if (mode === "transform" && ["debug", "function", "udf"].includes(tail)) return runTransform(liveRid, await ctx.body(), tail);
		if (mode === "ontology-transform") {
			const body = await ctx.body();
			return runTransform(liveRid, body?.input ?? body, "ontology");
		}
		if (mode === "transform" && !tail) {
			const body = await ctx.body();
			return runTransform(liveRid, { input: body?.requestData ?? body?.input ?? body }, "v1");
		}
		if (mode === "transform" && tail === "v2") return runTransform(liveRid, await ctx.body(), "v2");
		return undefined;
	},
} satisfies Service;
