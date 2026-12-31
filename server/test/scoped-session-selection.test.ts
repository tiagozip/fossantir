import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import multipass from "../services/multipass";
import { call } from "./conjure-call";

test("v2 returns the selection for the current session only", async () => {
	const selection = "/multipass/api/sessions/selection";
	const v2 = "/multipass/api/sessions/selection/v2";
	const response = await call(multipass, "POST", "/multipass/api/sessions/definitions", { displayName: "Scoped" });
	const { id } = await response.json();
	const selected = { type: "definition", definition: { scopedSessionDefinitionId: id } };
	const sessionId = crypto.randomUUID();
	await userContext.run({ ...fallbackUser, sessionId }, async () => {
		expect((await call(multipass, "POST", selection, selected)).status).toBe(200);
		const result = await call(multipass, "GET", v2);
		expect(result.status).toBe(200);
		expect(await result.json()).toEqual(selected);
	});
	await userContext.run({ ...fallbackUser, sessionId: crypto.randomUUID() }, async () => {
		expect(await (await call(multipass, "GET", v2)).json()).toEqual({ type: "unscoped", unscoped: {} });
	});
	await userContext.run({ ...fallbackUser, sessionId }, async () => {
		expect(await (await call(multipass, "GET", v2)).json()).toEqual(selected);
		expect((await call(multipass, "POST", selection, { type: "unscoped", unscoped: {} })).status).toBe(200);
		expect(await (await call(multipass, "GET", v2)).json()).toEqual({ type: "unscoped", unscoped: {} });
	});
	expect((await call(multipass, "DELETE", `/multipass/api/sessions/definitions/${id}`)).status).toBe(204);
});
