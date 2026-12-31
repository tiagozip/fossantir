import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { aiFdeTypeGroupOrgs, ontologyTypeGroupOrgs } from "../services/type-group-orgs";
import type { Service } from "../router";

const call = async (service: Service, path: string, input: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path, method: "PUT", body: async () => input });
	if (!response) throw new Error("unhandled");
	return response;
};

const ordinary = { ...fallbackUser, id: crypto.randomUUID(), username: "mallory", isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] };

test("a non-admin cannot rewrite type group organization assignments", async () => {
	for (const [service, base] of [
		[aiFdeTypeGroupOrgs, "/ai-fde/api/type-groups/orgs"],
		[ontologyTypeGroupOrgs, "/ontology-metadata/api/type-groups/orgs"],
	] as const) {
		const rid = `ri.ontology.main.type-group.${crypto.randomUUID()}`;
		const denied = await userContext.run(ordinary, () => call(service, base, { organizationRidByTypeGroupRid: { [rid]: ["org-evil"] } }));
		expect(denied.status).toBe(403);
		expect(await kvGet("type-group-orgs", rid)).toBeUndefined();
		const allowed = await call(service, base, { organizationRidByTypeGroupRid: { [rid]: ["org-ok"] } });
		expect(allowed.status).toBe(200);
		const read = await userContext.run(ordinary, () => call(service, `${base}/get`, { typeGroupRids: [rid] }));
		expect(await read.json()).toEqual({ organizationRidByTypeGroupRid: { [rid]: ["org-ok"] } });
	}
});
