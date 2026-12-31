import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

const prefix = "/hb-search-node-master/api";

export default {
	name: "highburySearchNodeMasterApi",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`)) {
			return undefined;
		}
		return endpointNotFound("HighburySearchNodeMaster", ctx.method, ctx.path);
	},
} satisfies Service;
