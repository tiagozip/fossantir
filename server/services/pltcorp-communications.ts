import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

export default {
	name: "pltcorp-communications",
	prefix: "/palantir-communications/api",
	handle(ctx: Ctx) {
		return endpointNotFound("PltcorpCommunications", ctx.method, ctx.path);
	},
} satisfies Service;
