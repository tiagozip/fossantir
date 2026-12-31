import { expect, test } from "bun:test";
import { pg } from "../db";
import { authorize } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { byRid, flush, type Resource, resources } from "../lib/store";
import compass from "../services/compass";
import { applyGrantPatches } from "../services/compass-extras";

const call = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const response = await compass.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => payload });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("moving and renaming a folder changes descendant paths and inherited project permissions", async () => {
	const now = new Date().toISOString();
	const owner = { ...fallbackUser, isAdmin: true };
	const oldReader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
	const newReader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
	const make = (name: string, type: Resource["type"], parent: string | null) => {
		const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
		resources.push({ rid, name, type, parent, createdBy: owner.id, createdAt: now, updatedAt: now });
		return rid;
	};
	const oldProject = make("Original", "compass-project", null);
	const newProject = make("Destination", "compass-project", null);
	const folder = make("Folder", "compass-folder", oldProject);
	const child = make("Child", "compass-folder", folder);
	for (const [rid, user] of [[oldProject, oldReader], [newProject, newReader]] as const)
		applyGrantPatches(rid, [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: user.id } } }]);
	const allowed = (rid: string, user: typeof oldReader) => userContext.run(user, async () => (await authorize(rid)).allowed);
	expect(await allowed(child, oldReader)).toBe(true);
	expect(await allowed(child, newReader)).toBe(false);
	await userContext.run(owner, async () => {
		expect((await call(`/resources/${folder}/name`, { name: "Renamed" })).status).toBe(200);
		expect((await call(`/folders/${newProject}/children`, { children: [folder] })).status).toBe(200);
		expect((await (await call(`/resources/${child}`)).json()).path).toBe("/Destination/Renamed/Child");
	});
	expect(await allowed(child, oldReader)).toBe(false);
	expect(await allowed(child, newReader)).toBe(true);
	expect(await allowed(folder, newReader)).toBe(true);
	await expect(userContext.run(newReader, () => call(`/resources/${folder}/name`, { name: "Forbidden" }))).rejects.toThrow();
	expect(byRid(folder)?.name).toBe("Renamed");
	await flush();
	const stored = await pg`select name, parent from resources where rid = ${folder}`;
	expect(stored[0]).toMatchObject({ name: "Renamed", parent: newProject });
	await userContext.run(owner, async () => {
		const cycle = await call(`/folders/${child}/children`, { children: [folder] });
		expect(cycle.status).toBe(409);
		expect(byRid(folder)?.parent).toBe(newProject);
	});
});
