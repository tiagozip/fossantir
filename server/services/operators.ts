import type { Service } from "../router";
import interventions from "./interventions";

export default {
	name: "operators",
	prefix: "/ai-fde/api/operators",
	handle: (ctx) => interventions.handle({ ...ctx, path: ctx.path.replace("/ai-fde/api/", "/interventions/api/") }),
} satisfies Service;
