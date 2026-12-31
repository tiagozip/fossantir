import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

export default {
	name: "judy",
	prefix: "/judy/api",
	handle(ctx: Ctx) {
		if (ctx.path !== "/judy/api" && !ctx.path.startsWith("/judy/api/"))
			return undefined;
		return endpointNotFound("Judy", ctx.method, ctx.path);
	},
} satisfies Service;
