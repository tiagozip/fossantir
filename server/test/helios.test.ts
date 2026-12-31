import { expect, test } from "bun:test";
import { kvSet, pg } from "../db";
import aiFde from "../services/ai-fde";

const call = async (method: string, suffix: string, input: unknown = {}) => {
	const paths: Record<string, string> = {
		"/create-config-session": "/ai-fde/api/create-config-session",
		"/get-config-session": "/ai-fde/api/get-config-session",
		"/revoked-versions": "/ai-fde/api/revoked-versions",
	};
	const url = new URL(paths[suffix], "http://localhost");
	const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${suffix}`);
	return response;
};

test("helios persists config sessions and lists revoked versions from state", async () => {
	const rid = `ri.helios.main.config.${crypto.randomUUID()}`;
	const createdResponse = await call("POST", "/create-config-session", { configSessionId: rid, version: "v1", settings: { zone: "west" } });
	expect(createdResponse.status).toBe(200);
	const created = await createdResponse.json();
	expect(created).toMatchObject({ configSessionId: rid, settings: { zone: "west" }, revision: 1 });
	const [stored] = await pg`select value from kv where namespace = 'helios-config-sessions' and key = ${rid}`;
	expect(stored.value.settings).toEqual({ zone: "west" });
	const loadedResponse = await call("POST", "/get-config-session", { configSessionId: rid });
	expect(loadedResponse.status).toBe(200);
	const loaded = await loadedResponse.json();
	expect(loaded).toEqual(created);
	expect((await call("POST", "/get-config-session", { configSessionId: "unknown" })).status).toBe(404);
	expect((await call("POST", "/get-config-session", {})).status).toBe(400);
	const generated = await (await call("POST", "/create-config-session", { settings: { zone: "east" } })).json();
	expect(generated.configSessionId).toMatch(/^[0-9a-f-]{36}$/);
	expect((await (await call("POST", "/get-config-session", generated.configSessionId)).json()).settings.zone).toBe("east");
	const version = `v-${crypto.randomUUID()}`;
	await kvSet("helios-revoked-versions", version, { reason: "retired" });
	const revoked = await call("GET", "/revoked-versions");
	expect(revoked.status).toBe(200);
	expect(await revoked.json()).toContain(version);
	await pg`delete from kv where namespace = 'helios-revoked-versions' and key = ${version}`;
	expect(await (await call("GET", "/revoked-versions")).json()).not.toContain(version);
	expect((await (await call("POST", "/get-config-session", { sessionId: rid })).json()).settings.zone).toBe("west");
	await pg`delete from kv where namespace = 'helios-config-sessions' and key in (${rid}, ${generated.configSessionId})`;
});
