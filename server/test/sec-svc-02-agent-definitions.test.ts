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

const person = (id: string): CurrentUser => ({ id, username: id, displayName: id, email: `${id}@example.com`, isAdmin: false });
const owner = person(`owner-${crypto.randomUUID().slice(0, 8)}`);
const attacker = person(`attacker-${crypto.randomUUID().slice(0, 8)}`);

const publish = async () => {
	const created = await userContext.run(owner, () => call("POST", "/definitions", { apiName: `agent_${crypto.randomUUID()}`, ontologyRid: "ontology-a" }));
	const rid = created.data.rid as string;
	await userContext.run(owner, () => call("POST", `/definitions/${rid}/specs/1.0.0`, { spec: { prompt: "original prompt" } }));
	return rid;
};

test("another user cannot overwrite a published spec", async () => {
	const rid = await publish();
	const res = await userContext.run(attacker, () => call("POST", `/definitions/${rid}/specs/1.0.0`, { spec: { prompt: "attacker prompt" } }));
	expect(res.status).toBe(403);
	const read = await userContext.run(owner, () => call("GET", `/definitions/${rid}/specs/1.0.0`));
	expect(read.data.spec.prompt).toBe("original prompt");
});

test("another user cannot publish a new version into someone else's definition", async () => {
	const rid = await publish();
	const res = await userContext.run(attacker, () => call("POST", `/definitions/${rid}/specs/9.9.9`, { spec: { prompt: "newer" } }));
	expect(res.status).toBe(403);
	const latest = await userContext.run(owner, () => call("GET", `/definitions/${rid}/latestSpec`));
	expect(latest.data.spec.prompt).toBe("original prompt");
});

test("creating a definition cannot choose or replace an existing rid", async () => {
	const rid = await publish();
	const created = await userContext.run(attacker, () => call("POST", "/definitions", { rid, apiName: "stolen", createdBy: owner.id }));
	expect(created.status).toBe(200);
	expect(created.data.rid).not.toBe(rid);
	const original = await userContext.run(owner, () => call("GET", `/definitions/${rid}`));
	expect(original.data.apiName).not.toBe("stolen");
	const spec = await userContext.run(attacker, () => call("POST", `/definitions/${rid}/specs/1.0.0`, { spec: { prompt: "attacker prompt" } }));
	expect(spec.status).toBe(403);
});

test("the owner and admins keep write access", async () => {
	const rid = await publish();
	expect((await userContext.run(owner, () => call("POST", `/definitions/${rid}/specs/1.1.0`, { spec: { prompt: "next" } }))).status).toBe(200);
	const admin = { ...fallbackUser, isAdmin: true };
	expect((await userContext.run(admin, () => call("POST", `/definitions/${rid}/specs/1.2.0`, { spec: { prompt: "admin" } }))).status).toBe(200);
	const latest = await userContext.run(attacker, () => call("GET", `/definitions/${rid}/latestSpec`));
	expect(latest.data.spec.prompt).toBe("admin");
});

test("a collaborator with write access to the source agent can publish", async () => {
	const created = await userContext.run(owner, () => call("POST", "/definitions", { name: "shared", sourceRid: "ri.agent-builder.main.agent.not-governed" }));
	const rid = created.data.rid as string;
	const res = await userContext.run(attacker, () => call("POST", `/definitions/${rid}/specs/1.0.0`, { spec: { prompt: "collab" } }));
	expect(res.status).toBe(200);
});
