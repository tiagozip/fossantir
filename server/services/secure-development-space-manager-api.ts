import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

const prefix = "/secure-development-space-manager/api";

export default {
	name: "secureDevelopmentSpaceManagerApi",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		return endpointNotFound("SecureDevelopmentSpaceManagerService", ctx.method, ctx.path);
	},
} satisfies Service;
