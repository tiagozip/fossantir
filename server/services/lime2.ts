import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

export default {
	name: "lime2",
	prefix: "/lime2/api",
	handle(ctx: Ctx) {
		if (ctx.path !== "/lime2/api" && !ctx.path.startsWith("/lime2/api/"))
			return undefined;
		return endpointNotFound("Lime2", ctx.method, ctx.path);
	},
} satisfies Service;
