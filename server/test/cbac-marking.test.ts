import { expect, test } from "bun:test";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import type { Ctx } from "../router";
import markings, { cbacMarking } from "../services/markings";

const call = async (service: typeof markings, path: string, method = "GET", value: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/cbac/") ? "/multipass/api" : service.prefix}${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value } satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response.status === 204 ? null : response.json();
};

test("resource and user marking reads use the shared store", async () => {
	const category = (await call(markings, "/categories/v2", "POST", { displayName: `read-${crypto.randomUUID()}` })).category;
	const marking = (await call(markings, `/categories/${category.id}/markings/v2`, "POST", { displayName: "CLASSIFIED", principalIdsToGrant: [currentUser().id] })).marking;
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid, type: "folder", name: "marked", parent: null, createdBy: currentUser().id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), markings: [marking.id] });
	try {
		expect(await call(cbacMarking, `/cbac/markings/resources/${rid}`)).toEqual([marking.id]);
		expect(await call(cbacMarking, "/cbac/markings/users/markings")).toContain(marking.id);
		await call(markings, "/access/update", "POST", [{ markingId: marking.id, principalIdsToRevoke: [currentUser().id] }]);
		expect(await call(cbacMarking, "/cbac/markings/users/markings")).not.toContain(marking.id);
	} finally {
		resources.splice(resources.findIndex((r) => r.rid === rid), 1);
		await call(markings, `/categories/${category.id}`, "DELETE");
	}
});
