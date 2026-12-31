import { afterAll, beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { person, sendAs } from "./_as-user";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
});
afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("only a writer of the namespace can patch its datasource", async () => {
	const owner = person("datasource-owner");
	const outsider = person("datasource-outsider");
	const now = new Date().toISOString();
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid: namespace, name: "datasource namespace", type: "compass-folder", parent: null, createdBy: owner.id, createdAt: now, updatedAt: now });
	const yaml = "services:\n  Orders:\n    endpoints:\n      list:\n        http: GET /all\n";
	const created = await sendAs(owner, "POST", "/slate/api/datasourceV2", { name: "Orders", parentNamespaceRid: namespace, organizationMarkingIds: [], datasourceInformation: { type: "serviceApi", serviceApi: { templateId: "orders", conjureYml: [yaml] } } });
	expect(created.status).toBe(200);
	const patch = (user: typeof owner) => sendAs(user, "POST", `/slate/api/datasourceV2/${created.data.rid}`, { datasourceInformation: { type: "serviceApi", serviceApi: { endpointPatches: [{ httpMethod: "GET", path: "/all", enabled: false }] } } });
	const enabled = async () => (await sendAs(owner, "GET", `/slate/api/datasourceV2/${namespace}`)).data[0].datasourceInformation.serviceApi.endpoints[0].enabled;
	const status = (await patch(outsider)).status;
	expect(await enabled()).toBe(true);
	expect(status).toBe(403);
	expect((await patch(owner)).status).toBe(200);
	expect(await enabled()).toBe(false);
});
