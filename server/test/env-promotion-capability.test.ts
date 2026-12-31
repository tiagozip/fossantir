import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { byRid, resources, type Resource } from "../lib/store";
import promotion from "../services/env-promotion";

const project = (name: string) => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	resources.push({ rid, name, type: "compass-project", parent: "ri.compass.main.folder.home", createdBy: "me", createdAt: time, updatedAt: time });
	return rid;
};
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/fossantir/api/environments${path}`);
	const response = await promotion.handle({ url, method, path: url.pathname, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error("unhandled promotion route");
	return { status: response.status, data: await response.json() };
};

test("promotes a development project to production and upgrades changed resources without replacing local edits", async () => {
	const development = project("development");
	const production = project("production");
	const rid = `ri.compass.main.map.${crypto.randomUUID()}`;
	const resource: Resource = { rid, parent: development, name: "Promoted map", type: "opus-map", createdBy: "me", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
	resources.push(resource);
	await kvSet("opus-map", rid, { description: "first", layers: { "airport-layer": { color: "blue" } } });
	const first = await call("POST", "/promotions", { sourceProjectRid: development, targetProjectRid: production });
	expect(first.status).toBe(200);
	const target = first.data.remaps[rid] as string;
	expect(target).not.toBe(rid);
	expect(byRid(target)?.parent).toBe(production);
	expect((await kvGet<{ description: string }>("opus-map", target))?.description).toBe("first");
	expect((await call("GET", `/promotions/${first.data.rid}`)).data.versionId).toBe(first.data.versionId);
	const same = await call("POST", "/promotions", { sourceProjectRid: development, targetProjectRid: production });
	expect(same.data.installationRid).toBe(first.data.installationRid);
	expect(resources.filter((item) => item.parent === production && item.type === "opus-map")).toHaveLength(1);
	await kvSet("opus-map", rid, { description: "second", layers: { "airport-layer": { color: "green" } } });
	const second = await call("POST", "/promotions", { sourceProjectRid: development, targetProjectRid: production });
	expect(second.status).toBe(200);
	expect(second.data.versionId).not.toBe(first.data.versionId);
	expect((await kvGet<{ description: string }>("opus-map", target))?.description).toBe("second");
	const filtered = await call("GET", `/promotions?targetProjectRid=${encodeURIComponent(production)}`);
	expect(filtered.data.data.map((entry: { rid: string }) => entry.rid)).toEqual([first.data.rid]);
	const other = await call("GET", `/promotions?targetProjectRid=${encodeURIComponent(development)}`);
	expect(other.data.data).toEqual([]);
});

test("rejects unsupported project resources instead of silently omitting them", async () => {
	const source = project("unsupported-development");
	const target = project("unsupported-production");
	resources.push({ rid: `ri.foundry.main.dataset.${crypto.randomUUID()}`, name: "Dataset", parent: source, type: "dataset", createdBy: "me", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	resources.push({ rid: `ri.compass.main.notepad.${crypto.randomUUID()}`, name: "Unpackaged note", parent: source, type: "notepad", createdBy: "me", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const result = await call("POST", "/promotions", { sourceProjectRid: source, targetProjectRid: target });
	expect(result.status).toBe(400);
	expect(result.data.parameters.reason).toContain("notepad");
	expect(resources.filter((resource) => resource.parent === target)).toEqual([]);
});

test("refuses to promote marked resources the caller cannot read", async () => {
	const { conjureRequest } = await import("./helpers/conjure-request");
	const { fallbackUser, userContext } = await import("../lib/current-user");
	const source = project("marked-development");
	const target = project("marked-production");
	const rid = `ri.compass.main.map.${crypto.randomUUID()}`;
	resources.push({ rid, parent: source, name: "Secret map", type: "opus-map", createdBy: "someone-else", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), markings: [`secret-${crypto.randomUUID()}`] });
	await kvSet("opus-map", rid, { description: "classified", layers: {} });
	const reader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
	const response = await userContext.run(reader, () => conjureRequest("POST", "/fossantir/api/environments/promotions", { sourceProjectRid: source, targetProjectRid: target }));
	expect(response.status).toBe(403);
	expect(resources.filter((resource) => resource.parent === target)).toEqual([]);
});
