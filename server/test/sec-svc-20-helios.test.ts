import { expect, test } from "bun:test";
import { pg } from "../db";
import { type CurrentUser, userContext } from "../lib/current-user";
import helios from "../services/helios";

const person = (name: string, isAdmin = false): CurrentUser => ({
	id: crypto.randomUUID(),
	username: name,
	displayName: name,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, suffix: string, input: unknown) => {
	const url = new URL(`/ai-fde/api${suffix}`, "http://localhost");
	return userContext.run(user, async () => {
		const response = await helios.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => input,
		});
		if (!response) throw new Error("unhandled");
		return response;
	});
};

test("a config session is private to its creator", async () => {
	const alice = person("alice");
	const mallory = person("mallory");
	const admin = person("root", true);
	const id = `cfg-${crypto.randomUUID()}`;
	const created = await call(alice, "/create-config-session", { configSessionId: id, settings: { token: "alice-secret" } });
	expect(created.status).toBe(200);

	const peek = await call(mallory, "/get-config-session", { configSessionId: id });
	expect(peek.status).toBe(404);
	expect(JSON.stringify(await peek.json())).not.toContain("alice-secret");

	const overwrite = await call(mallory, "/create-config-session", { configSessionId: id, settings: { token: "mallory" } });
	expect(overwrite.status).toBe(404);

	const own = await (await call(alice, "/get-config-session", { configSessionId: id })).json();
	expect(own.settings.token).toBe("alice-secret");
	expect(own.createdBy).toBe(alice.id);

	const adminRead = await call(admin, "/get-config-session", { configSessionId: id });
	expect(adminRead.status).toBe(200);

	const again = await call(alice, "/create-config-session", { configSessionId: id, settings: { token: "alice-2" } });
	expect(again.status).toBe(200);
	await pg`delete from kv where namespace = 'helios-config-sessions' and key = ${id}`;
});
