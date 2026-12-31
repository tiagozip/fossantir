import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import workspace from "../services/workspace";
import { kvSet } from "../db";

const routes: Record<string, string> = {
	"/application-metadata/read": "/v1/config/application-metadata/read",
	"/application-metadata/validate": "/v1/config/application-metadata/validate",
	"/application-metadata/write": "/v1/config/application-metadata/write",
	"/authed": "/v1/config/authed",
	"/unauthed": "/v1/config/unauthed",
	"/reloadable": "/v1/config/reloadable",
	"/server-version": "/v1/config/server-version",
	"/urls": "/v1/config/urls",
	"/modules": "/v1/config/modules",
	"/commands": "/v1/config/commands",
	"/commands/ids": "/v1/config/commands/ids",
	"/resolvable-commands": "/v1/config/resolvable-commands",
};
const call = async (method: string, path: string, value: unknown = {}) => {
	const [name, query] = path.split("?");
	const url = new URL(`http://localhost/ai-fde/api${routes[name]}${query ? `?${query}` : ""}`);
	const result = await aiFde.handle({ url, method, path: url.pathname, req: new Request(url, { method }), body: async () => value });
	if (!result) throw new Error(`unhandled: ${path}`);
	return result;
};
const get = async (path: string) => (await call("GET", path)).json();

test("titanium metadata validates, persists and drives the config views", async () => {
	const initial = await get("/application-metadata/read");
	expect(initial.applicationMetadata.length).toBeGreaterThan(0);
	const id = `titanium-test-${crypto.randomUUID()}`;
	const next = { applicationMetadata: [...initial.applicationMetadata, { id, route: `/workspace/${id}`, isHidden: false }] };
	expect((await (await call("PUT", "/application-metadata/validate", next)).json()).valid).toBe(true);
	expect((await (await call("PUT", "/application-metadata/validate", { applicationMetadata: [{ route: "/missing" }] })).json()).errors[0].path).toBe("/applicationMetadata/0/id");
	expect((await call("PUT", "/application-metadata/write", { applicationMetadata: null })).status).toBe(400);
	expect((await (await call("PUT", "/application-metadata/write", next)).json()).valid).toBe(true);
	expect((await get("/application-metadata/read")).applicationMetadata.at(-1).id).toBe(id);
	const url = new URL("http://localhost/workspace/api/ams/metadataV2");
	const mirrored = await workspace.handle({ url, method: "GET", path: url.pathname, req: new Request(url), body: async () => ({}) });
	if (!mirrored) throw new Error("workspace metadata route was not handled");
	expect((await mirrored.json()).applicationMetadata.at(-1).id).toBe(id);
	expect((await get("/authed?track=BETA")).applications.at(-1).id).toBe(id);
	expect((await get("/unauthed")).applications.some((entry: { id: string }) => entry.id === id)).toBe(true);
	expect((await get("/reloadable")).reloadable).toContain(id);
	expect((await get("/server-version")).applications).toBe(next.applicationMetadata.length);
	expect((await get("/urls")).applications[id]).toBe(`/workspace/${id}`);
	const modules = await (await call("PUT", "/modules", { applicationIds: [id] })).json();
	expect(modules.modules.map((entry: { applicationId: string }) => entry.applicationId)).toEqual([id]);
});

test("titanium command lookup filters captured command definitions", async () => {
	const loaded = await get("/commands");
	const command = loaded.config.find((entry: { commands: unknown[] }) => entry.commands.length > 0).commands[0];
	const id = command.commandId.identifier;
	const filtered = await (await call("PUT", "/commands/ids", [{ identifier: id }])).json();
	expect(filtered.config.flatMap((entry: { commands: unknown[] }) => entry.commands)).toEqual([command]);
	const missing = await (await call("PUT", "/commands/ids", [{ identifier: "missing-command" }])).json();
	expect(missing.config.flatMap((entry: { commands: unknown[] }) => entry.commands)).toEqual([]);
	const resolved = await get("/resolvable-commands");
	expect(resolved.config.find((entry: { resolvedCommands: unknown[] }) => entry.resolvedCommands.length > 0).resolvedCommands[0].commandId.identifier).toBe(id);
	const custom = { commandId: { identifier: "custom-command" } };
	await kvSet("workspace", "commands", { config: [{ applicationId: { appId: "test" }, commands: [custom] }] });
	expect((await get("/commands")).config[0].commands).toEqual([custom]);
	expect((await get("/resolvable-commands")).config[0].resolvedCommands).toEqual([custom]);
	await kvSet("workspace", "commands", loaded);
});
