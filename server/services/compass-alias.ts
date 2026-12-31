import { requireWrite } from "../lib/access";
import { saveState, state } from "../lib/compass-state";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { byRid } from "../lib/store";
import type { Service } from "../router";

const svc: Service = {
	name: "compass-alias",
	prefix: "/compass/api/batch/aliases",
	handle: async ({ path, method, body }) => {
		if (path !== "/compass/api/batch/aliases" || method !== "POST") return undefined;
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument("Default:InvalidArgument");
		const entries = Object.entries(input);
		for (const [rid, alias] of entries) {
			if (typeof alias !== "string") return invalidArgument("Default:InvalidArgument");
			if (!byRid(rid)) return resourceNotFound("Compass:NotFound");
			await requireWrite(rid);
		}
		for (const [rid, alias] of entries) state.aliases[rid] = alias as string;
		await saveState();
		return new Response(null, { status: 204 });
	},
};
export default svc;
