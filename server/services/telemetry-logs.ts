import type { Ctx, Service } from "../router";
import receiver from "./log-receiver";

const handle = (ctx: Ctx) => {
	if (ctx.method !== "POST" || !ctx.path.endsWith("/telemetry/logs")) return;
	return receiver.handle({ ...ctx, path: "/log-receiver/api/logs" });
};

export default {
	name: "telemetry-logs",
	prefix: "/ai-fde/api/telemetry",
	handle,
} satisfies Service;

export const ummTelemetryLogs = {
	name: "umm-telemetry-logs",
	prefix: "/umm/api/telemetry",
	handle,
} satisfies Service;
