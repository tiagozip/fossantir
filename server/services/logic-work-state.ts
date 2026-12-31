import type { Service } from "../router";
import eddie from "./eddie";

export default {
 name: "logic-work-state",
 prefix: "/ai-fde/api/logic-work-state",
 handle: (ctx) => eddie.handle({ ...ctx, path: ctx.path.replace(/^\/ai-fde\/api\//, "/eddie/api/") }),
} satisfies Service;
