import { expect, test } from "bun:test";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import type { Ctx } from "../router";
import markings, { cbacBanner } from "../services/markings";

const call = async (service: typeof markings | typeof cbacBanner, path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/cbac/") ? "/multipass/api" : service.prefix}${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input } satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
};

test("classification banners derive from persisted markings and resource ancestry", async () => {
	const category = (await call(markings, "/categories/v2", "POST", { displayName: `CBAC ${crypto.randomUUID()}` })).body.category;
	const marking = (await call(markings, `/categories/${category.id}/markings/v2`, "POST", { displayName: "SECRET", principalIdsToGrant: [currentUser().id] })).body.marking;
	const parentRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const childRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	resources.push({ rid: parentRid, type: "folder", name: "classified", parent: null, createdBy: currentUser().id, createdAt: new Date().toISOString(), markings: [marking.id] });
	resources.push({ rid: childRid, type: "dataset", name: "child", parent: parentRid, createdBy: currentUser().id, createdAt: new Date().toISOString() });
	try {
		const direct = await call(cbacBanner, "/cbac/banner/markings", "POST", [marking.id, marking.id, "unknown"]);
		expect(direct.status).toBe(200);
		expect((await call(cbacBanner, "/cbac/banner/markings", "POST", [])).body.classificationString).toBe("UNMARKED");
		expect(direct.body).toMatchObject({ markings: [marking.id], classificationString: "SECRET", textColor: "#ffffff" });
		expect((await call(cbacBanner, "/cbac/banner/resources", "POST", [childRid])).body).toEqual(direct.body);
		const bulk = await call(cbacBanner, "/cbac/banner/resources/all", "POST", { bannerRequests: { inherited: [childRid], empty: [] } });
		expect(bulk.body.banners.inherited.classificationString).toBe("SECRET");
		expect(bulk.body.banners.empty.classificationString).toBe("UNMARKED");
		expect((await call(cbacBanner, "/cbac/banner/user")).body.markings).toContain(marking.id);
		expect((await call(cbacBanner, `/cbac/banner/user/${currentUser().id}`)).body.classificationString).toContain("SECRET");
		await call(markings, "/access/update", "POST", [{ markingId: marking.id, principalIdsToRevoke: [currentUser().id] }]);
		expect((await call(cbacBanner, "/cbac/banner/user")).body.markings).not.toContain(marking.id);
		expect((await call(cbacBanner, `/cbac/banner/user/${currentUser().id}`)).body.markings).not.toContain(marking.id);
	} finally {
		resources.splice(resources.findIndex((resource) => resource.rid === childRid), 1);
		resources.splice(resources.findIndex((resource) => resource.rid === parentRid), 1);
		await call(markings, `/categories/${category.id}`, "DELETE");
	}
});
