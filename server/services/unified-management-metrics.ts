import { assertAccess, READ } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import telemetry, { metricMetadataFor } from "./foundry-telemetry-service";
import { tiles2Api } from "./tiles2";

const prefix = "/ai-fde/api/unified-management-metrics";
const serverRid = "fossantir-server";

export default {
	name: "unified-management-metrics",
	prefix,
	async handle(ctx) {
		const action = ctx.path.slice(prefix.length);
		if (ctx.method === "GET" && action === "/available") {
			return json(Object.keys(metricMetadataFor(serverRid)).length > 0);
		}
		if (ctx.method === "GET" && action === "/tile-source-buckets") {
			const response = await tiles2Api.handle({ ...ctx, path: `${tiles2Api.prefix}/source/config` });
			const sources = await response?.json() as Record<string, { slippyExt: { supportedFormats: Array<{ dataFormat: string }> } }>;
			const buckets: Record<string, string[]> = {};
			for (const [id, config] of Object.entries(sources)) {
				for (const { dataFormat } of config.slippyExt.supportedFormats) {
					buckets[dataFormat] ??= [];
					buckets[dataFormat].push(id);
				}
			}
			return json(buckets);
		}
		if (ctx.method !== "POST" || action !== "/metrics") return undefined;
		const raw = await ctx.body();
		const input = raw ?? {};
		const rid = input.owningRid ?? input.scope?.pipeline?.pipelineRid ?? serverRid;
		if (typeof rid !== "string" || (input.metrics != null && (!Array.isArray(input.metrics) || input.metrics.some((metric: unknown) => typeof metric !== "string")))) return invalidArgument();
		if (rid !== serverRid) await assertAccess(rid, READ);
		const response = await telemetry.handle({ ...ctx, path: `${telemetry.prefix}/owning-rid/${encodeURIComponent(rid)}/metrics/read`, body: async () => ({ fromInclusive: input.fromInclusive, toExclusive: input.toExclusive }) });
		if (!response?.ok) return response;
		const { metricSeries } = await response.json();
		return json({ metrics: metricSeries.filter(({ id }: { id: { name: string } }) => input.metrics == null || input.metrics.includes(id.name)) });
	},
} satisfies Service;
