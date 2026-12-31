import { expect, test } from "bun:test";
import { rootArtifacts as service } from "../services/artifact-service";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/artifacts/api/artifact${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("artifact tag configuration and user categories reflect stored state", async () => {
	const id = `artifact-${crypto.randomUUID()}`;
	expect((await call("POST", "/store_many", { artifacts: [{ id, name: "tagged" }] })).status).toBe(204);
	const configuration = await call("GET", "/tags/tag-configuration");
	expect(configuration.status).toBe(200);
	expect((await configuration.json()).categories.length).toBeGreaterThan(0);
	const v2 = await call("POST", "/tags/tag-configuration/v2", { namespace: "home" });
	expect((await v2.json()).categories.length).toBeGreaterThan(0);
	const bulk = await call("PUT", "/tags/tag-configuration-bulk", { namespaces: ["home", "shared"] });
	expect(Object.keys((await bulk.json()).namespaceToArtifactTagConfig)).toEqual(["home", "shared"]);
	expect((await call("PUT", "/user-categories", { artifactGid: id, userCategories: ["favorite"] })).status).toBe(204);
	let loaded = await (await call("GET", `/load/${id}`)).json();
	expect(loaded.userCategories).toEqual(["favorite"]);
	expect((await call("DELETE", "/user-categories", { artifactGid: id, userCategories: ["favorite"] })).status).toBe(204);
	loaded = await (await call("GET", `/load/${id}`)).json();
	expect(loaded.userCategories).toEqual([]);
});
