import { expect, test } from "bun:test";
import { pg } from "../db";
import service from "../services/control-panel-domain";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

test("domain operations persist aliases and migration and enforce availability", async () => {
	const name = `ops-${crypto.randomUUID().slice(0, 8)}.localhost`;
	expect((await call("PUT", `/control-panel/api/domain/${name}/can-create`, { aliases: [] })).value).toBe("AVAILABLE");
	expect((await call("POST", `/control-panel/api/domain/${name}`, { aliases: ["FIRST"] })).value).toEqual({ name, aliases: ["FIRST"], status: "CREATED" });
	expect((await call("GET", `/control-panel/api/domain/${name}`)).value.aliases).toEqual(["FIRST"]);
	expect((await call("PUT", `/control-panel/api/domain/${name}/can-create`, { aliases: [] })).value).toBe("ALREADY_EXISTS");
	expect((await call("POST", `/control-panel/api/domain/${name}`, { aliases: ["FIRST"] })).status).toBe(409);
	expect((await call("POST", "/control-panel/api/domain/orphan.example.com", { aliases: [] })).status).toBe(400);
	expect((await call("DELETE", "/control-panel/api/domain/localhost")).status).toBe(400);
	expect((await call("PUT", `/control-panel/api/domain/${name}`, { aliases: ["SECOND", "SECOND"] })).value.aliases).toEqual(["SECOND"]);
	expect((await call("GET", "/control-panel/api/domain")).value).toContainEqual({ name, aliases: ["SECOND"], status: "CREATED" });
	expect((await call("PUT", `/control-panel/api/domain/${name}/migrate`)).value.name).toBe(name);
	const [stored] = await pg`select aliases, migrated_at from control_panel_domains where name = ${name}`;
	expect(stored.aliases).toEqual(["SECOND"]);
	expect(stored.migrated_at).not.toBeNull();
	expect((await call("DELETE", `/control-panel/api/domain/${name}`)).status).toBe(200);
	expect((await call("DELETE", `/control-panel/api/domain/${name}`)).status).toBe(404);
	expect((await call("PUT", `/control-panel/api/domain/${name}/migrate`)).status).toBe(404);
	expect((await call("GET", `/control-panel/api/domain/${name}`)).status).toBe(404);
	expect((await call("GET", "/control-panel/api/domain")).value.some((domain: { name: string }) => domain.name === name)).toBe(false);
});
