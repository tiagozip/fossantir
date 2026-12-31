import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("tag configuration follows Compass categories and tags through Contour", async () => {
	const name = `category-${crypto.randomUUID()}`;
	const category = await (await call("POST", "/compass/api/categories", { name, color: "blue" })).json();
	const tag = await (await call("POST", `/compass/api/categories/${category.rid}/tags`, { name: "one" })).json();
	const configuration = await (await call("GET", "/contour/api/artifact/tags/tag-configuration")).json();
	const expected = { id: category.rid, displayString: name, color: "blue", values: [{ id: tag.rid, displayString: "one" }] };
	expect(configuration.categories).toContainEqual(expected);
	const v2 = await call("POST", "/contour/api/artifact/tags/tag-configuration/v2", { namespace: "home" });
	expect(v2.status).toBe(200);
	expect((await v2.json()).categories).toContainEqual(expected);
	const bulk = await call("PUT", "/contour/api/artifact/tags/tag-configuration-bulk", { namespaces: ["home", "shared"] });
	expect(bulk.status).toBe(200);
	const configurations = (await bulk.json()).namespaceToArtifactTagConfig;
	expect(Object.keys(configurations)).toEqual(["home", "shared"]);
	expect(configurations.home.categories).toContainEqual(expected);
	expect(configurations.shared.categories).toContainEqual(expected);
	expect((await call("PUT", `/compass/api/categories/${category.rid}`, { name: `${name}-renamed` })).status).toBe(200);
	const renamed = { ...expected, displayString: `${name}-renamed` };
	expect((await (await call("GET", "/contour/api/artifact/tags/tag-configuration")).json()).categories).toContainEqual(renamed);
	expect((await (await call("POST", "/contour/api/artifact/tags/tag-configuration/v2", { namespace: "home" })).json()).categories).toContainEqual(renamed);
	const refreshed = await (await call("PUT", "/contour/api/artifact/tags/tag-configuration-bulk", { namespaces: ["home"] })).json();
	expect(Object.keys(refreshed.namespaceToArtifactTagConfig)).toEqual(["home"]);
	expect(refreshed.namespaceToArtifactTagConfig.home.categories).toContainEqual(renamed);
	expect((await call("PUT", "/contour/api/artifact/tags/tag-configuration-bulk", { namespaces: ["home", null] })).status).toBe(400);
	const empty = await call("PUT", "/contour/api/artifact/tags/tag-configuration-bulk", { namespaces: [] });
	expect(await empty.json()).toEqual({ namespaceToArtifactTagConfig: {} });
	const url = new URL("http://localhost/contour/api/artifact/tags/tag-configuration/other");
	expect(await dispatch(new Request(url), url, url.pathname)).toBeUndefined();
});

test("user category operations mutate only the requested artifact", async () => {
	const id = `artifact-${crypto.randomUUID()}`;
	const other = `artifact-${crypto.randomUUID()}`;
	const peer = { ...fallbackUser, id: `peer-${crypto.randomUUID()}`, isAdmin: false };
	expect((await call("POST", "/contour/api/artifact/store_many", { artifacts: [{ id, permissions: { [peer.id]: ["compass:view"] } }, { id: other }] })).status).toBe(204);
	const categories = (body: unknown, method: string) => call(method, "/contour/api/artifact/user-categories", body);
	expect((await categories({ artifactGid: id, userCategories: ["favorite", "important"] }, "PUT")).status).toBe(204);
	expect((await categories({ artifactGid: other, userCategories: ["favorite"] }, "PUT")).status).toBe(204);
	const load = async (rid: string) => (await (await call("GET", `/contour/api/artifact/load/${rid}`)).json()).userCategories;
	expect(await load(id)).toEqual(["favorite", "important"]);
	for (const method of ["PUT", "DELETE"]) {
		const url = new URL("http://localhost/contour/api/artifact/user-categories/other");
		expect(await dispatch(new Request(url, { method }), url, url.pathname)).toBeUndefined();
		expect((await categories({ artifactGid: " ", userCategories: [] }, method)).status).toBe(400);
		expect((await categories({ artifactGid: id, userCategories: ["important", 12] }, method)).status).toBe(400);
	}
	expect(await load(id)).toEqual(["favorite", "important"]);
	expect((await categories({ artifactGid: id, userCategories: ["favorite"] }, "DELETE")).status).toBe(204);
	expect(await load(id)).toEqual(["important"]);
	expect(await load(other)).toEqual(["favorite"]);
	await userContext.run(peer, async () => {
		expect((await categories({ artifactGid: other, userCategories: ["peer-only"] }, "PUT")).status).toBe(404);
		expect((await categories({ artifactGid: id, userCategories: ["peer-only"] }, "PUT")).status).toBe(204);
	});
	const stored = await kvGet<{ entries: Array<[string, { userCategories: Record<string, string[]> }]> }>("artifact-service", "artifacts");
	expect(stored?.entries.find(([rid]) => rid === id)?.[1].userCategories[peer.id]).toEqual(["peer-only"]);
	expect(await load(id)).toEqual(["important"]);
	expect((await call("POST", "/contour/api/artifact/store_many", { artifacts: [{ id, name: "renamed" }] })).status).toBe(204);
	expect(await load(id)).toEqual(["important"]);
	const persisted = await kvGet<{ entries: Array<[string, { userCategories: Record<string, string[]> }]> }>("artifact-service", "artifacts");
	expect(persisted?.entries.find(([rid]) => rid === id)?.[1].userCategories?.[fallbackUser.id]).toEqual(["important"]);
	expect((await categories({ artifactGid: "missing", userCategories: ["x"] }, "PUT")).status).toBe(404);
});
