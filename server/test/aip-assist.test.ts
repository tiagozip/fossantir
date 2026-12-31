import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import { startFakeProvider } from "./llm-fake-provider";
import aipAssist from "../services/aip-assist";

const fake = startFakeProvider(0, { delayMs: 400 });

beforeAll(async () => {
	await saveProvider({
		id: "aip-assist-test",
		name: "AIP assist test",
		type: "anthropic",
		baseUrl: fake.url,
		apiKey: "sk-test-key-123456",
		keyHint: "sk-…3456",
		models: ["fake-claude"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
});

afterAll(async () => {
	await removeProvider("aip-assist-test");
	fake.stop();
});

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const bodyText = payload === undefined ? undefined : JSON.stringify(payload);
	const req = new Request(url, {
		method,
		body: bodyText,
		headers: bodyText ? { "content-type": "application/json" } : undefined,
	});
	const res = await aipAssist.handle({
		path,
		url,
		method,
		req,
		body: async () => payload ?? {},
	});
	expect(res?.status).toBe(200);
	return res as Response;
};

test("aip-assist availability reflects models and indexed public documentation", async () => {
	await expect(
		(await call("/aip-assist/api/chat/checkAvailability")).json(),
	).resolves.toEqual({ available: true });
	await expect(
		(
			await call("/aip-assist/api/chat/checkPublicDocsIndicesAvailable")
		).json(),
	).resolves.toEqual({ available: false });
	const documentation = await (
		await call("/aip-assist/api/documentation/create", "POST", {
			name: "Public handbook",
			public: true,
		})
	).json();
	await call(
		`/aip-assist/api/documentation/${documentation.documentationRid}/document/handbook`,
		"PUT",
		{ text: "public documentation" },
	);
	await expect(
		(
			await call("/aip-assist/api/chat/checkPublicDocsIndicesAvailable")
		).json(),
	).resolves.toEqual({ available: true });
	await call(`/aip-assist/api/documentation/${documentation.documentationRid}`, "DELETE");
	await expect(
		(
			await call(
				"/aip-assist/api/documentation/check-custom-docs-availability",
				"POST",
				{},
			)
		).json(),
	).resolves.toEqual({ available: false });
});

test("aip-assist chat lifecycle answers through the first enabled model and stores a finished exchange", async () => {
	const created = (await (
		await call("/aip-assist/api/chat/create", "POST", {})
	).json()) as { chat: { rid: string; exchanges: unknown[]; createdAt: string } };
	expect(created.chat.rid).toStartWith("ri.aip-assist.main.chat.");
	expect(created.chat.exchanges).toEqual([]);
	expect(new Date(created.chat.createdAt).toString()).not.toBe("Invalid Date");

	const question = "what datasets are here?";
	const sent = await call(`/aip-assist/api/chat/${created.chat.rid}`, "POST", {
		message: {
			type: "userMessage",
			userMessage: {
				type: "markdownQuestion",
				markdownQuestion: { userMessage: question },
			},
		},
	});
	const stream = await sent.text();
	expect(stream).toContain("---- CHAT EXCHANGE RID: ");
	expect(stream).toContain("---- FINAL ANSWER CHAT MESSAGE ID: ");
	expect(stream).toContain("---- FINAL ANSWER BEGINS ----");
	expect(stream).toContain(`Fake claude says: ${question}`);
	const upstream = fake.seen.at(-1);
	expect(upstream?.path).toBe("/v1/messages");
	expect(upstream?.auth).toBe("sk-test-key-123456");
	expect(upstream?.body.model).toBe("fake-claude");
	expect(upstream?.body.messages?.[0]?.content?.[0]?.text).toBe(question);

	const exchangeRid = stream.match(/CHAT EXCHANGE RID: (.+) ----/)?.[1];
	expect(exchangeRid).toBeDefined();
	const polled = (await (
		await call(
			`/aip-assist/api/chat/${created.chat.rid}/exchange/${exchangeRid}/poll`,
		)
	).json()) as {
		exchange: {
			rid: string;
			finished: boolean;
			messages: Array<{
				message: { agentMessage?: { markdown?: { agentMessage?: string } } };
			}>;
		};
	};
	expect(polled.exchange.rid).toBe(exchangeRid);
	expect(polled.exchange.finished).toBe(true);
	expect(polled.exchange.messages).toHaveLength(2);
	expect(
		polled.exchange.messages[1]?.message?.agentMessage?.markdown?.agentMessage,
	).toContain(`Fake claude says: ${question}`);
	const stored = await kvGet<Record<string, unknown>>("aip-assist", "chats");
	expect(stored?.[created.chat.rid]).toBeDefined();

	const loaded = await (
		await call(`/aip-assist/api/chat/${created.chat.rid}`)
	).json();
	expect(loaded.chat.exchanges[0].messages).toHaveLength(2);
	const related = await (
		await call(`/aip-assist/api/chat/${created.chat.rid}/related-questions`)
	).json();
	expect(related.relatedQuestions).toEqual([
		"What changed since: what datasets are here?",
	]);
	await expect(
		(
			await call(
				`/aip-assist/api/chat/${created.chat.rid}/exchange/${exchangeRid}/cancel`,
				"POST",
				{},
			)
		).json(),
	).resolves.toEqual({});
	const cancelled = await (
		await call(
			`/aip-assist/api/chat/${created.chat.rid}/exchange/${exchangeRid}/poll`,
		)
	).json();
	expect(cancelled.exchange.finished).toBe(true);
	expect(cancelled.exchange.messages).toHaveLength(2);
	const evaluation = await (
		await call(`/aip-assist/api/chat/${created.chat.rid}/eval`, "POST", {
			criterion: "specificity",
		})
	).json();
	expect(evaluation.suggestion).toContain("Fake claude says:");
	const savedEvaluation = await kvGet<{ suggestion: string }>(
		"aip-assist-evaluations",
		created.chat.rid,
	);
	expect(savedEvaluation?.suggestion).toBe(evaluation.suggestion);
});

test("cancelling a pending exchange prevents a late answer from being saved", async () => {
	const { chat } = await (await call("/aip-assist/api/chat/create", "POST")).json();
	const path = `/aip-assist/api/chat/${chat.rid}`;
	const sending = call(path, "POST", {});
	const deadline = Date.now() + 3000;
	const waitForExchange = async (): Promise<{ rid: string; finished: boolean }> => {
		const loaded = await (await call(path)).json();
		if (loaded.chat.exchanges[0]) return loaded.chat.exchanges[0];
		if (Date.now() > deadline) throw new Error("exchange did not start");
		await Bun.sleep(5);
		return waitForExchange();
	};
	const pending = await waitForExchange();
	expect(pending.finished).toBe(false);
	await call(`${path}/exchange/${pending.rid}/cancel`, "POST");
	expect(await (await sending).json()).toEqual({ cancelled: true });
	const { exchange } = await (await call(`${path}/exchange/${pending.rid}/poll`)).json();
	expect(exchange.finished).toBe(true);
	expect(exchange.cancelled).toBe(true);
	expect(exchange.messages).toHaveLength(1);
});
