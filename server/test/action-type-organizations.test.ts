import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import aiFde from "../services/ai-fde";
import ontology from "../services/ontology-metadata";
import type { Service } from "../router";

const call = async (path: string, method: string, payload: unknown, service: Service = aiFde) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error("unhandled");
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("action organization versions share persisted assignments and filter requested rids", async () => {
	const first = `ri.action.${crypto.randomUUID()}`;
	const second = `ri.action.${crypto.randomUUID()}`;
	for (const path of ["/actions/orgs", "/actions/orgs/v2"]) {
		const organizations = path.endsWith("v2") ? ["org-b", "org-c"] : ["org-a"];
		expect((await call(path, "PUT", { organizationRidByActionTypeRid: { [first]: organizations, [second]: ["org-other"] } })).status).toBe(204);
		for (const readPath of ["/actions/orgs/get", "/actions/orgs/get/v2"]) {
			const result = await call(readPath, "POST", { actionTypeRids: [first] });
			expect(result.status).toBe(200);
			expect(result.body.organizationRidByActionTypeRid).toEqual({ [first]: organizations });
		}
	}
	expect((await call("/actions/orgs/get/v2", "POST", { actionTypeRids: [second] }, ontology)).body.organizationRidByActionTypeRid).toEqual({ [second]: ["org-other"] });
	const forbidden = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("/actions/orgs/v2", "PUT", { organizationRidByActionTypeRid: { [first]: [] } }));
	expect(forbidden.status).toBe(403);
});
