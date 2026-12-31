import { expect, test } from "bun:test";
import { pg } from "../db";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import type { Ctx } from "../router";
import markings, { cbacConfig, cbacMutation, cbacMarking } from "../services/markings";

const call = async (service: typeof markings, path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path.startsWith("/cbac/") ? "/multipass/api" : service.prefix}${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input } satisfies Ctx);
	expect(response).toBeDefined();
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, body: response.status === 204 ? null : await response.json() };
};

test("CBAC classification mutations use the shared catalog and persist resource classification", async () => {
	const category = (await call(markings, "/categories/v2", "POST", { displayName: `mutate-${crypto.randomUUID()}`, description: "Controlled" })).body.category;
	const marking = (await call(markings, `/categories/${category.id}/markings/v2`, "POST", { displayName: "SENSITIVE", principalIdsToGrant: [currentUser().id] })).body.marking;
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	resources.push({ rid, type: "folder", name: "classified", parent: null, createdBy: currentUser().id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), markings: [] });
	try {
		expect((await call(cbacConfig, "/cbac/config/ui")).body.config.selector.notices).toContain("Controlled");
		for (const path of ["/cbac/edit/categoryDisplayInformation", "/cbac/edit/categoryDisplayInformationForUser"])
			expect((await call(cbacMutation, path)).body.some((c: { id: string }) => c.id === category.id)).toBe(true);
		for (const path of ["/cbac/edit/markingDisplayInformation", "/cbac/edit/markingDisplayInformationForUser"])
			expect((await call(cbacMutation, path)).body.some((m: { id: string }) => m.id === marking.id)).toBe(true);
		const second = (await call(markings, `/categories/${category.id}/markings/v2`, "POST", { displayName: "AAA-FIRST", principalIdsToGrant: [currentUser().id] })).body.marking;
		const sorted = [marking.id, second.id].sort();
		expect((await call(cbacMutation, "/cbac/edit/canonicalise", "POST", [marking.id, second.id, marking.id, "unknown"])).body).toEqual(sorted);
		expect((await call(cbacMutation, "/cbac/edit/combine", "POST", { markingSets: [[marking.id], [second.id]] })).body).toEqual(sorted);
		expect((await call(cbacMutation, "/cbac/edit/setClassification/ri.compass.main.folder.missing", "POST", [marking.id])).status).toBe(404);
		expect((await call(cbacMutation, `/cbac/edit/setClassification/${rid}`, "POST", ["unknown"])).status).toBe(400);
		expect((await call(cbacMutation, "/cbac/edit/canonicalise", "POST", [marking.id, marking.id])).body).toEqual([marking.id]);
		expect((await call(cbacMutation, "/cbac/edit/condense", "POST", [marking.id, marking.id])).body).toEqual([marking.id]);
		expect((await call(cbacMutation, "/cbac/edit/combine", "POST", { markingSets: [[marking.id], [marking.id]] })).body).toEqual([marking.id]);
		expect((await call(cbacMutation, "/cbac/edit/restrictions", "POST", [marking.id, "unknown"])).body.disallowedMarkings).toEqual(["unknown"]);
		const parsed = (await call(cbacMutation, "/cbac/edit/parse", "POST", { classificationStrings: ["SENSITIVE", "UNKNOWN", "UNMARKED"] })).body;
		expect(parsed.result.SENSITIVE).toEqual([marking.id]);
		expect(parsed.result.UNMARKED).toEqual([]);
		expect(parsed.errors.UNKNOWN).toBeDefined();
		expect((await call(cbacMutation, `/cbac/edit/setClassification/${rid}`, "POST", [marking.id])).body).toBe("SUCCESSFUL");
		expect((await call(cbacMarking, `/cbac/markings/resources/${rid}`)).body).toEqual([marking.id]);
		const [stored] = await pg`select metadata from resources where rid = ${rid}`;
		expect(stored.metadata.markings).toEqual([marking.id]);
		expect((await call(cbacMutation, `/cbac/edit/setClassification/${rid}`, "POST", [])).body).toBe("SUCCESSFUL");
		expect((await call(cbacMarking, `/cbac/markings/resources/${rid}`)).body).toEqual([]);
	} finally {
		resources.splice(resources.findIndex((r) => r.rid === rid), 1);
		await call(markings, `/categories/${category.id}`, "DELETE");
	}
});
