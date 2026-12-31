import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import {
	catalog,
	keyHintOf,
	removeProvider,
	saveProvider,
} from "../lib/llm-providers";
import agentEngine from "../services/agent-engine";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

const providerId = "agent-engine-test";
const slowProviderId = "agent-engine-slow";
const base = "/agent-engine/api";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await agentEngine.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	});
	if (!response) throw new Error(`${method} ${path} returned no response`);
	return { status: response.status, data: (await response.json()) as any };
};

const createSession = async (agentLocator: Record<string, any>, extra = {}) => {
	const { data } = await call("POST", `${base}/sessions`, {
		agentLocator,
		...extra,
	});
	expect(typeof data.id).toBe("string");
	return data.id as string;
};

const agentLocator = (agentDefinitionRid: string, version?: string) => ({
	type: "agentDefinition",
	agentDefinition: { agentDefinitionRid, version },
});

const byId = (ids: string[]) =>
	call("PUT", `${base}/sessions/metadata/by-id`, { ids });

const byFilter = (filter: unknown, page?: Record<string, unknown>) =>
	call("PUT", "/agent-engine/api/sessions/metadata/by-filter", { filter, ...page });

const idsOf = (data: any) =>
	data.sessions.map(
		(entry: any) => entry.sessionMetadata.sessionId,
	) as string[];

const snapshot = async (sessionId: string, consistencyKey?: unknown) => {
	const { status, data } = await call("PUT", `/agent-engine/api/sessions/${sessionId}/snapshot`, {
		consistencyKey,
	});
	expect(status).toBe(200);
	return data.result as any;
};

const itemAt = (result: any, index: number) =>
	result.available.snapshot.contextItems[
		result.available.snapshot.contextItemOrder[index]
	].data;

const messages = (result: any) =>
	result.available.snapshot.contextItemOrder
		.map((id: string) => result.available.snapshot.contextItems[id])
		.filter((item: any) => item.type.endsWith("-message"));

const sendUserMessage = (sessionId: string, text: string) =>
	call("POST", `/agent-engine/api/sessions/${sessionId}/event`, {
		id: crypto.randomUUID(),
		event: {
			type: "@platform/send-user-message",
			payload: { parts: [{ type: "text", text }] },
		},
	});

const sendAsync = (sessionId: string, text: string) =>
	call("POST", `/agent-engine/api/sessions/${sessionId}/event/async`, {
		id: crypto.randomUUID(),
		event: {
			type: "@platform/send-user-message",
			payload: { parts: [{ type: "text", text }] },
		},
	});

const settle = async (sessionId: string, index: number, status: string) => {
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		const result = await snapshot(sessionId);
		if (itemAt(result, index).status?.type === status) return result;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error(`session ${sessionId} item ${index} never reached ${status}`);
};

const provider = (id: string, baseUrl: string, createdAt: string) => ({
	id,
	name: id,
	type: "anthropic" as const,
	baseUrl,
	apiKey: `sk-${id}`,
	keyHint: keyHintOf(`sk-${id}`),
	models: ["fake-claude"],
	createdAt,
	updatedAt: createdAt,
});

let fake: FakeProvider;
let slow: FakeProvider;
let slowModel: string;

beforeAll(async () => {
	await migrate();
	fake = startFakeProvider();
	slow = startFakeProvider(0, { delayMs: 400 });
	await saveProvider(
		provider(providerId, fake.url, "2026-01-01T00:00:00.000Z"),
	);
	await saveProvider(
		provider(slowProviderId, slow.url, "2026-01-01T00:00:01.000Z"),
	);
	slowModel =
		catalog().find((model) => model.provider.id === slowProviderId)?.apiName ??
		"";
});

afterAll(async () => {
	await removeProvider(providerId);
	await removeProvider(slowProviderId);
	fake.stop();
	slow.stop();
});

test("creating a session twice with one idempotency key returns the same session", async () => {
	const agent = agentLocator("ri.agent-engine.main.definition.idem");
	const first = await createSession(agent, { idempotencyKey: "key-1" });
	const second = await createSession(agent, { idempotencyKey: "key-1" });
	const other = await createSession(agent, { idempotencyKey: "key-2" });
	expect(second).toBe(first);
	expect(other).not.toBe(first);
});

test("by-id returns metadata for known sessions and skips unknown ones", async () => {
	const agent = agentLocator("ri.agent-engine.main.definition.by-id");
	const sessionId = await createSession(agent, {
		callerRid: "ri.multipass..token.abc",
	});
	const { data } = await byId([sessionId, "ri.agent-engine.main.session.nope"]);
	expect(Object.keys(data.sessions)).toEqual([sessionId]);
	const entry = data.sessions[sessionId];
	expect(entry.type).toBe("sessionMetadata");
	expect(entry.sessionMetadata.sessionId).toBe(sessionId);
	expect(entry.sessionMetadata.agentLocator).toEqual(agent);
	expect(entry.sessionMetadata.callerRid).toBe("ri.multipass..token.abc");
	expect(entry.sessionMetadata.status).toEqual({ type: "live", live: {} });
	expect(entry.sessionMetadata.created.userId).toBe(fallbackUser.id);
});

test("by-id redacts a session owned by someone else", async () => {
	const sessionId = await userContext.run(
		{ ...fallbackUser, id: "another-user", username: "someone-else" },
		() =>
			createSession(agentLocator("ri.agent-engine.main.definition.redacted")),
	);
	const { data } = await byId([sessionId]);
	const entry = data.sessions[sessionId];
	expect(entry.type).toBe("redactedSessionMetadata");
	expect(entry.redactedSessionMetadata.sessionId).toBe(sessionId);
	expect(entry.redactedSessionMetadata.created.userId).toBe("another-user");
	expect(entry.redactedSessionMetadata.agentLocator).toBeUndefined();
});

test("by-filter matches on agent, version, caller and creating user", async () => {
	const rid = "ri.agent-engine.main.definition.filter";
	const agent = agentLocator(rid, "3");
	const mine = await createSession(agent, {
		callerRid: "ri.multipass..token.mine",
	});
	const versionless = await createSession(agentLocator(rid), {
		callerRid: "ri.multipass..token.mine",
	});
	const otherCaller = await createSession(agent, {
		callerRid: "ri.multipass..token.theirs",
	});
	const otherAgentRid = "ri.agent-engine.main.definition.other";
	const otherAgent = await createSession(agentLocator(otherAgentRid, "3"));

	const ids = async (filter: unknown) => idsOf((await byFilter(filter)).data);
	const agentDefinitionRid = rid;

	expect(
		await ids({ type: "byAgent", byAgent: { agentDefinitionRid } }),
	).toEqual(expect.arrayContaining([mine, versionless, otherCaller]));
	expect(
		await ids({
			type: "byAgent",
			byAgent: { agentDefinitionRid: otherAgentRid },
		}),
	).toEqual([otherAgent]);
	expect(
		(
			await ids({
				type: "byAgentAndVersion",
				byAgentAndVersion: { agentDefinitionRid, specVersion: "3" },
			})
		).sort(),
	).toEqual([mine, otherCaller].sort());
	expect(
		await ids({
			type: "byAgentAndCreatingUser",
			byAgentAndCreatingUser: { agentDefinitionRid, userId: "someone-else" },
		}),
	).toEqual([]);
	expect(
		await ids({
			type: "byAgentAndCaller",
			byAgentAndCaller: {
				agentDefinitionRid,
				callerRid: "ri.multipass..token.theirs",
			},
		}),
	).toEqual([otherCaller]);
	expect(
		await ids({
			type: "byAgentAndVersionAndAndCallerAndCreatingUser",
			byAgentAndVersionAndAndCallerAndCreatingUser: {
				agentDefinitionRid,
				specVersion: "3",
				callerRid: "ri.multipass..token.mine",
				userId: fallbackUser.id,
			},
		}),
	).toEqual([mine]);
});

test("by-filter lists trusted agent sessions by creating user", async () => {
	const trustedAgentRid = "ri.agent-engine.main.trusted-agent.chatbot";
	const sessionId = await createSession({
		type: "trustedAgent",
		trustedAgent: { trustedAgentRid },
	});
	const { data } = await byFilter({
		type: "byTrustedAgentAndCreatingUser",
		byTrustedAgentAndCreatingUser: { trustedAgentRid, userId: fallbackUser.id },
	});
	expect(idsOf(data)).toEqual([sessionId]);
});

test("by-filter pages with a page token and stops when the list runs out", async () => {
	const agentDefinitionRid = "ri.agent-engine.main.definition.paged";
	const filter = { type: "byAgent", byAgent: { agentDefinitionRid } };
	const created = [] as string[];
	for (let i = 0; i < 3; i++)
		created.push(await createSession(agentLocator(agentDefinitionRid)));
	const first = await byFilter(filter, { pageSize: 2 });
	expect(first.data.sessions).toHaveLength(2);
	expect(first.data.nextPageToken).not.toBeNull();
	const second = await byFilter(filter, {
		pageSize: 2,
		pageToken: first.data.nextPageToken,
	});
	expect(second.data.sessions).toHaveLength(1);
	expect(second.data.nextPageToken).toBeNull();
	expect([...idsOf(first.data), ...idsOf(second.data)].sort()).toEqual(
		created.sort(),
	);
});

test("dispatching a user message runs the agent and stores the reply", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.run-loop"),
	);
	const dispatched = await sendUserMessage(sessionId, "hello agent");
	expect(dispatched.data.result.type).toBe("handled");
	const result = await snapshot(sessionId);
	expect(result.type).toBe("available");
	expect(result.available.status).toEqual({ type: "live", live: {} });
	expect(messages(result)).toEqual([
		{
			type: "@platform/user-message",
			data: { parts: [{ type: "text", text: "hello agent" }] },
		},
		{
			type: "@platform/assistant-message",
			data: {
				parts: [{ type: "text", text: "Fake claude says: hello agent" }],
				toolResults: {},
				status: { type: "completed" },
			},
		},
	]);
	expect(result.available.snapshot.agentState).toEqual({
		"@platform": { assistantStatus: { type: "stopped" } },
	});
	expect(fake.seen.at(-1)?.path).toBe("/v1/messages");
	expect(fake.seen.at(-1)?.body.system).toContain("Agent Engine");
});

test("the run loop replays earlier turns to the model", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.history"),
	);
	await sendUserMessage(sessionId, "first");
	await sendUserMessage(sessionId, "second");
	const body = fake.seen.at(-1)?.body as any;
	expect(body.messages.map((message: any) => message.role)).toEqual([
		"user",
		"assistant",
		"user",
	]);
	expect(body.messages[0].content[0].text).toBe("first");
	expect(body.messages[1].content[0].text).toBe("Fake claude says: first");
	const result = await snapshot(sessionId);
	expect(messages(result)).toHaveLength(4);
	expect(messages(result)[3].data.parts[0].text).toBe(
		"Fake claude says: second",
	);
});

test("async dispatch is accepted and the snapshot fills in behind it", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.async"),
		{ arguments: { model: slowModel } },
	);
	const accepted = await sendAsync(sessionId, "asynchronously");
	expect(accepted.data.result.type).toBe("accepted");
	expect(
		typeof accepted.data.result.accepted.consistencyKey.sequenceNumber,
	).toBe("number");
	const generating = await snapshot(sessionId);
	expect(itemAt(generating, 0).parts[0].text).toBe("asynchronously");
	expect(itemAt(generating, 1).status).toEqual({ type: "generating" });
	expect(itemAt(generating, 1).parts).toEqual([]);
	const settled = await settle(sessionId, 1, "completed");
	expect(itemAt(settled, 1).parts[0].text).toBe(
		"Fake claude says: asynchronously",
	);
});

test("sequence numbers only go up across snapshots", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.sequence"),
		{ arguments: { model: slowModel } },
	);
	const seen = [
		(await snapshot(sessionId)).available.snapshot.consistencyKey
			.sequenceNumber,
	];
	await sendAsync(sessionId, "count");
	seen.push(
		(await snapshot(sessionId)).available.snapshot.consistencyKey
			.sequenceNumber,
	);
	await settle(sessionId, 1, "completed");
	seen.push(
		(await snapshot(sessionId)).available.snapshot.consistencyKey
			.sequenceNumber,
	);
	expect(seen[1]).toBeGreaterThan(seen[0]);
	expect(seen[2]).toBeGreaterThan(seen[1]);
});

test("a stop event interrupts the turn in flight", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.stop"),
		{ arguments: { model: slowModel } },
	);
	await sendAsync(sessionId, "take your time");
	const running = await snapshot(sessionId);
	expect(running.available.snapshot.agentState).toEqual({
		"@platform": { assistantStatus: { type: "running" } },
	});
	expect(itemAt(running, 1).status).toEqual({ type: "generating" });
	await call("POST", `${base}/sessions/${sessionId}/event`, {
		id: "event-stop",
		event: { type: "@platform/stop", payload: {} },
	});
	const stopped = await settle(sessionId, 1, "terminated");
	expect(itemAt(stopped, 1).status).toEqual({
		type: "terminated",
		reason: { type: "interrupted" },
	});
	expect(itemAt(stopped, 1).parts).toEqual([]);
	expect(stopped.available.snapshot.agentState).toEqual({
		"@platform": { assistantStatus: { type: "stopped" } },
	});
});

test("cancelling a session marks it canceled", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.cancel"),
	);
	const result = await call("PUT", `/agent-engine/api/sessions/${sessionId}/cancel`);
	expect(result.status).toBe(200);
	const canceled = await snapshot(sessionId);
	expect(canceled.available.status).toEqual({ type: "canceled", canceled: {} });
	const { data } = await byId([sessionId]);
	expect(data.sessions[sessionId].sessionMetadata.status).toEqual({
		type: "canceled",
		canceled: {},
	});
});

test("a snapshot for a newer consistency key comes back behind", async () => {
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.behind"),
	);
	const result = await snapshot(sessionId, { sequenceNumber: 99 });
	expect(result.type).toBe("behind");
	expect(typeof result.behind.consistencyKey.sequenceNumber).toBe("number");
});

test("unknown sessions and definitions answer 404", async () => {
	const missing = await call(
		"PUT",
		`${base}/sessions/ri.agent-engine.main.session.nope/snapshot`,
		{},
	);
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("AgentEngine:SessionNotFound");
	const definition = await call("GET", `${base}/definitions/nope`);
	expect(definition.status).toBe(404);
	expect(definition.data.errorName).toBe("AgentEngine:DefinitionNotFound");
});

test("an agent with no configured model still answers", async () => {
	await removeProvider(providerId);
	await removeProvider(slowProviderId);
	const sessionId = await createSession(
		agentLocator("ri.agent-engine.main.definition.no-model"),
	);
	await sendUserMessage(sessionId, "anyone there?");
	const result = await snapshot(sessionId);
	expect(messages(result)[1].data.parts[0].text).toContain(
		"No language model is configured",
	);
	expect(messages(result)[1].data.status).toEqual({ type: "completed" });
});
