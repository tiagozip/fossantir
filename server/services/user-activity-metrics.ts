import { endpointNotFound } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

const prefix = "/user-activity-metrics-service2/api";

export default {
	name: "userActivityMetricsApi",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		if (
			ctx.method === "GET" &&
			(ctx.path === prefix || ctx.path === `${prefix}/`)
		)
			return json({ values: [], nextPageToken: null });
		return endpointNotFound("UserActivityMetricsService", ctx.method, ctx.path);
	},
} satisfies Service;
