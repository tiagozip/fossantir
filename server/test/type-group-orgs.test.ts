import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { aiFdeTypeGroupOrgs, ontologyTypeGroupOrgs } from "../services/type-group-orgs";
import type { Service } from "../router";

const call = async (service: Service, path: string, input: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path, method: "PUT", body: async () => input });
	expect(response).toBeDefined();
	return response!;
};

test("type group organization assignments persist, replace, deduplicate and filter", async () => {
	const rid = `ri.ontology.main.type-group.${crypto.randomUUID()}`;
	const other = `${rid}-other`;
	const base = "/ai-fde/api/type-groups/orgs";
	expect((await call(aiFdeTypeGroupOrgs, base, { organizationRidByTypeGroupRid: { [rid]: ["org-a", "org-a", "org-b"], [other]: ["org-c"] } })).status).toBe(200);
	expect(await kvGet("type-group-orgs", rid)).toEqual(["org-a", "org-b"]);
	const read = await (await call(aiFdeTypeGroupOrgs, "/ai-fde/api/type-groups/orgs/get", { typeGroupRids: [rid] })).json();
	expect(read).toEqual({ organizationRidByTypeGroupRid: { [rid]: ["org-a", "org-b"] } });
	await call(aiFdeTypeGroupOrgs, base, { organizationRidByTypeGroupRid: { [rid]: [] } });
	expect(await (await call(aiFdeTypeGroupOrgs, "/ai-fde/api/type-groups/orgs/get", { typeGroupRids: [rid, other] })).json()).toEqual({ organizationRidByTypeGroupRid: { [rid]: [], [other]: ["org-c"] } });
	expect(await (await call(ontologyTypeGroupOrgs, "/ontology-metadata/api/type-groups/orgs/get", { typeGroupRids: [other] })).json()).toEqual({ organizationRidByTypeGroupRid: { [other]: ["org-c"] } });
	expect((await call(aiFdeTypeGroupOrgs, base, { organizationRidByTypeGroupRid: { [rid]: [4] } })).status).toBe(400);
});
