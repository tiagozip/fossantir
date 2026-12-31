import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import compass from "../services/compass";

const call = async (path: string, method: string, input: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const res = await compass.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => input,
	} satisfies Ctx);
	expect(res).toBeDefined();
	return res as Response;
};

test("namespace batch lookup accepts the POST method used by admin apps", async () => {
	const res = await call("/compass/api/hierarchy/v2/batch/namespaces", "POST", {
		rids: ["ri.compass.main.folder.home"],
	});
	expect(res.status).toBe(200);
	const body = await res.json();
	expect(body["ri.compass.main.folder.home"]).toMatchObject({
		rid: "ri.compass.main.folder.home",
		resource: {
			rid: "ri.compass.main.folder.home",
			type: "folder",
		},
		owningOrganizations: ["ri.multipass..organization.0000"],
		organizationDeletionPolicy: "DELETE_WITH_LAST_ORGANIZATION",
	});
});
