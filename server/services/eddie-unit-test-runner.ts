import type { Service } from "../router";
import runner from "./unit-test-runner";

const prefix = "/eddie/api/unit-test-run";
const svc: Service = {
	name: "eddie-unit-test-runner",
	prefix,
	handle: (ctx) => runner.handle({ ...ctx, path: ctx.path.replace(/^\/eddie\/api\/unit-test-run/, "/ai-fde/api/unit-test-run") }),
};
export default svc;
