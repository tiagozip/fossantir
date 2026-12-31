import { expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import agentEngine from "../services/agent-engine";

const base = "/agent-engine/api";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await agentEngine.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	return { status: response?.status ?? 404, data: response ? ((await response.json()) as any) : undefined };
};

const asUser = (id: string): CurrentUser => ({
	id,
	username: id,
	displayName: id,
	email: `${id}@example.com`,
	isAdmin: false,
});

const victim = asUser(`victim-${crypto.randomUUID().slice(0, 8)}`);
const attacker = asUser(`attacker-${crypto.randomUUID().slice(0, 8)}`);

const victimSession = async () => {
	const created = await userContext.run(victim, () =>
		call("POST", "/sessions", {
			agentLocator: { type: "agentDefinition", agentDefinition: { agentDefinitionRid: "ri.agent-engine.main.definition.secret" } },
			arguments: { secretPrompt: "the merger closes on friday" },
		}),
	);
	expect(created.status).toBe(200);
	return created.data.id as string;
};

test("another user cannot read a session snapshot", async () => {
	const sessionId = await victimSession();
	const snapshot = await userContext.run(attacker, () => call("PUT", `/sessions/${sessionId}/snapshot`, {}));
	expect(snapshot.status).toBe(404);
	expect(JSON.stringify(snapshot.data)).not.toContain("merger closes");
	const latest = await userContext.run(attacker, () => call("GET", `/sessions/${sessionId}/snapshots/latest`));
	expect(latest.status).toBe(404);
});

test("another user cannot post events into a session", async () => {
	const sessionId = await victimSession();
	const event = await userContext.run(attacker, () =>
		call("POST", `/sessions/${sessionId}/event/async`, {
			event: { type: "@platform/send-user-message", payload: { parts: [{ type: "text", text: "hijacked" }], startAgent: false } },
		}),
	);
	expect(event.status).toBe(404);
	const mine = await userContext.run(victim, () => call("PUT", `/sessions/${sessionId}/snapshot`, {}));
	expect(JSON.stringify(mine.data)).not.toContain("hijacked");
});

test("another user cannot delete or cancel a session", async () => {
	const sessionId = await victimSession();
	expect((await userContext.run(attacker, () => call("DELETE", `/sessions/${sessionId}`))).status).toBe(404);
	expect((await userContext.run(attacker, () => call("PUT", `/sessions/${sessionId}/cancel`))).status).toBe(404);
	const mine = await userContext.run(victim, () => call("PUT", `/sessions/${sessionId}/snapshot`, {}));
	expect(mine.data.result.type).toBe("available");
});

test("another user cannot edit session settings or branches", async () => {
	const sessionId = await victimSession();
	expect((await userContext.run(attacker, () => call("PUT", `/sessions/${sessionId}/settings`, { leaked: true }))).status).toBe(404);
	expect(
		(await userContext.run(attacker, () => call("POST", `/sessions/${sessionId}/branches/main/agent-state`, { agentState: { poisoned: true } }))).status,
	).toBe(404);
});

test("listing sessions only returns the caller's own sessions", async () => {
	const sessionId = await victimSession();
	const listed = await userContext.run(attacker, () => call("GET", "/sessions"));
	expect(listed.status).toBe(200);
	expect(JSON.stringify(listed.data)).not.toContain(sessionId);
});

test("created listing refuses another owner's id", async () => {
	const sessionId = await victimSession();
	const listed = await userContext.run(attacker, () => call("GET", `/sessions/${victim.id}/created`));
	expect(JSON.stringify(listed.data ?? {})).not.toContain(sessionId);
});

test("the owner keeps full access to their own session", async () => {
	const sessionId = await victimSession();
	const snapshot = await userContext.run(victim, () => call("PUT", `/sessions/${sessionId}/snapshot`, {}));
	expect(snapshot.status).toBe(200);
	expect(snapshot.data.result.available.createSessionArguments.secretPrompt).toBe("the merger closes on friday");
	expect((await userContext.run(victim, () => call("PUT", `/sessions/${sessionId}/settings`, { theme: "dark" }))).status).toBe(200);
	expect((await userContext.run(victim, () => call("GET", `/sessions/${sessionId}/snapshots/latest`))).data.settings.theme).toBe("dark");
	expect((await userContext.run(victim, () => call("DELETE", `/sessions/${sessionId}`))).status).toBe(200);
});

test("an admin can still reach any session", async () => {
	const sessionId = await victimSession();
	const snapshot = await userContext.run({ ...fallbackUser, isAdmin: true }, () => call("PUT", `/sessions/${sessionId}/snapshot`, {}));
	expect(snapshot.status).toBe(200);
});
