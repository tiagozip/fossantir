import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

const prefix = "/hb-coordinator/api";

export default {
	name: "highburyCoordinatorApi",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		return endpointNotFound("HighburyCoordinatorService", ctx.method, ctx.path);
	},
} satisfies Service;
