import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

const prefix = "/foundry-sync-lime/api";

export default {
	name: "foundry-sync-lime",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`)) {
			return undefined;
		}
		return endpointNotFound(
			"FoundrySyncLimeService",
			ctx.method,
			ctx.path.slice(prefix.length) || "/",
		);
	},
} satisfies Service;
