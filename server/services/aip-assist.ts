import { conjureErrorResponse } from "../lib/conjure";
import { handleDocumentation } from "../lib/aip-assist-documentation";
import { kvGet, kvSet, pg } from "../db";
import {
	createWalkthroughEntry,
	flushWalkthroughState,
	getWalkthroughDefinition,
	loadWalkthroughDefinitions,
	updateWalkthroughEntry,
	type WalkthroughDefinition,
	walkthroughRidsForApplication,
	walkthroughRidsForResource,
} from "../lib/walkthrough-store";
import { answerText } from "../lib/llm-completion";
import { catalog, loadProviders } from "../lib/llm-providers";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

type Exchange = {
	rid: string;
	finished: boolean;
	cancelled?: boolean;
	messages: { id: string; timestamp: string; message: unknown }[];
};

type Chat = { rid: string; exchanges: Exchange[]; createdAt: string; ownerId?: string };

const chats = new Map<string, Chat>(
	Object.entries((await kvGet<Record<string, Chat>>("aip-assist", "chats")) ?? {}),
);

const ownChat = (rid: string) => {
	const chat = chats.get(rid);
	if (!chat) return undefined;
	const user = currentUser();
	if (chat.ownerId === user.id) return chat;
	if (chat.ownerId === undefined && user.isAdmin) return chat;
	return undefined;
};

const saveChats = () => kvSet("aip-assist", "chats", Object.fromEntries(chats));

const userMessage = (text: string) => ({
	type: "userMessage",
	userMessage: {
		type: "markdownQuestion",
		markdownQuestion: { userMessage: text },
	},
});

const agentMessage = (text: string) => ({
	type: "agentMessage",
	agentMessage: { type: "markdown", markdown: { agentMessage: text } },
});

const questionOf = (message: unknown): string => {
	const wrapped = message as
		| Record<string, Record<string, Record<string, Record<string, string>>>>
		| undefined;
	const inner = (wrapped?.message ?? wrapped) as typeof wrapped;
	return (
		inner?.userMessage?.markdownQuestion?.userMessage ??
		inner?.markdownQuestion?.userMessage ??
		""
	);
};

const svc: Service = {
	name: "aip-assist",
	prefix: "/aip-assist/api",
	handle: async (ctx) => {
		const { path, method, body } = ctx;
		const rest = path.slice("/aip-assist/api".length);

		if (rest === "/chat/checkAvailability" && method === "GET") {
			await loadProviders();
			return json({ available: catalog().length > 0 });
		}
		if (rest === "/chat/checkPublicDocsIndicesAvailable" && method === "GET") {
			const [index] = await pg`select exists(select 1 from aip_assist_documentation d join aip_assist_documents f on f.documentation_rid = d.rid where d.data->>'public' = 'true') as available`;
			return json({ available: index.available });
		}

		if (rest.startsWith("/documentation/")) return handleDocumentation(ctx, rest);

		if (rest === "/chat/create" && method === "POST") {
			const rid = `ri.aip-assist.main.chat.${crypto.randomUUID()}`;
			const chat: Chat = {
				rid,
				exchanges: [],
				createdAt: new Date().toISOString(),
				ownerId: currentUser().id,
			};
			chats.set(rid, chat);
			await saveChats();
			return json({ chat });
		}

		const parts = rest.split("/").filter(Boolean);
		if (parts[0] === "walkthroughs") {
			if (parts.length === 1 && method === "POST") {
				const input = ((await body()) ?? {}) as {
					definition?: Partial<WalkthroughDefinition>;
					resource?: { name?: string; parentRid?: string; description?: string };
				};
				const created = createWalkthroughEntry(input);
				await flushWalkthroughState();
				return json({ rid: created.rid });
			}
			if (
				parts.length === 2 &&
				parts[1] === "bulk-metadata" &&
				method === "POST"
			) {
				const input = ((await body()) ?? {}) as {
					walkthroughRids?: string[];
					rids?: string[];
				};
				const rids = input.walkthroughRids ?? input.rids ?? [];
				const definitions = await loadWalkthroughDefinitions(rids);
				const results: Record<string, unknown> = {};
				for (const [rid, def] of Object.entries(definitions)) {
					results[rid] = {
						rid,
						name: def.name,
						description: def.description,
						settings: def.settings,
						icon: def.icon,
					};
				}
				return json({ results });
			}
			if (parts.length === 3 && parts[1] === "resource" && method === "GET") {
				const resourceRid = decodeURIComponent(parts[2]);
				const results: Record<string, WalkthroughDefinition> = {};
				for (const rid of walkthroughRidsForResource(resourceRid)) {
					const def = getWalkthroughDefinition(rid);
					if (def) results[rid] = def;
				}
				return json({ results });
			}
			if (
				parts.length === 3 &&
				parts[1] === "application" &&
				method === "GET"
			) {
				const appId = decodeURIComponent(parts[2]);
				const results: Record<string, WalkthroughDefinition> = {};
				for (const rid of walkthroughRidsForApplication(appId)) {
					const def = getWalkthroughDefinition(rid);
					if (def) results[rid] = def;
				}
				return json({ results });
			}
			if (parts.length === 2 && parts[1] && method === "GET") {
				const rid = decodeURIComponent(parts[1]);
				const def = (await loadWalkthroughDefinitions([rid]))[rid];
				if (!def) return conjureErrorResponse("NOT_FOUND");
				return json(def);
			}
			if (parts.length === 2 && parts[1] && method === "PUT") {
				const rid = decodeURIComponent(parts[1]);
				const input = ((await body()) ?? {}) as {
					definition?: WalkthroughDefinition;
				};
				const def =
					input.definition ??
					(input as unknown as WalkthroughDefinition);
				if (byRid(rid)?.type !== "aip-assist-walkthrough") return conjureErrorResponse("NOT_FOUND");
				if (!def.name || !def.settings || !Array.isArray(def.steps)) return conjureErrorResponse("INVALID_ARGUMENT");
				updateWalkthroughEntry(rid, def);
				await flushWalkthroughState();
				return json({});
			}
			if (
				parts.length === 3 &&
				parts[1] &&
				parts[2] === "metadata" &&
				method === "GET"
			) {
				const rid = decodeURIComponent(parts[1]);
				const def = (await loadWalkthroughDefinitions([rid]))[rid];
				if (!def) return conjureErrorResponse("NOT_FOUND");
				return json({
					rid,
					name: def.name,
					description: def.description,
					linkedAssets: def.linkedAssets,
					settings: def.settings,
					icon: def.icon,
				});
			}
		}

		if (parts[0] !== "chat" || !parts[1]) return undefined;
		const chatRid = decodeURIComponent(parts[1]);

		if (parts.length === 2 && method === "GET") {
			const chat = ownChat(chatRid);
			if (!chat) return conjureErrorResponse("NOT_FOUND");
			return json({ chat });
		}

		if (parts.length === 2 && method === "POST") {
			if (chats.has(chatRid) && !ownChat(chatRid)) return conjureErrorResponse("NOT_FOUND");
			const chat = ownChat(chatRid) ?? {
				rid: chatRid,
				exchanges: [],
				createdAt: new Date().toISOString(),
				ownerId: currentUser().id,
			};
			chats.set(chatRid, chat);
			const input = (await body()) as { message?: unknown } | undefined;
			const question = questionOf(input?.message);
			const now = new Date().toISOString();
			const exchangeRid = `ri.aip-assist.main.exchange.${crypto.randomUUID()}`;
			const answerId = crypto.randomUUID();
			const model = catalog()[0];
			const exchange: Exchange = {
				rid: exchangeRid,
				finished: false,
				messages: [{
					id: crypto.randomUUID(),
					timestamp: now,
					message: input?.message ?? userMessage(question),
				}],
			};
			chat.exchanges.push(exchange);
			await saveChats();
			const answer = model
				? await answerText(model, question)
				: "No models are enabled. Add a provider in AI models to answer questions.";
			if (exchange.cancelled) return json({ cancelled: true });
			exchange.messages.push({ id: answerId, timestamp: now, message: agentMessage(answer) });
			exchange.finished = true;
			await saveChats();
			const stream = `---- CHAT EXCHANGE RID: ${exchangeRid} ----\n---- FINAL ANSWER CHAT MESSAGE ID: ${answerId} ----\n---- FINAL ANSWER BEGINS ----\n${answer}`;
			return new Response(stream, {
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		}

		if (parts[2] === "exchange" && parts[3]) {
			const exchangeRid = decodeURIComponent(parts[3]);
			if (parts[4] === "poll" && method === "GET") {
				const exchange = ownChat(chatRid)?.exchanges.find(
					(e) => e.rid === exchangeRid,
				);
				return json({
					exchange: exchange ?? {
						rid: exchangeRid,
						finished: true,
						messages: [],
					},
				});
			}
			if (parts[4] === "cancel" && method === "POST") {
				const exchange = ownChat(chatRid)?.exchanges.find((entry) => entry.rid === exchangeRid);
				if (!exchange) return conjureErrorResponse("NOT_FOUND");
				if (exchange.finished) return json({});
				exchange.cancelled = true;
				exchange.finished = true;
				await saveChats();
				return json({});
			}
		}

		if (parts[2] === "related-questions" && method === "GET") {
			const chat = ownChat(chatRid);
			if (!chat) return conjureErrorResponse("NOT_FOUND");
			const questions = [...new Set(chat.exchanges.filter((exchange) => !exchange.cancelled).flatMap((exchange) => exchange.messages.map((message) => questionOf(message.message))).filter(Boolean))];
			return json({ relatedQuestions: questions.slice(-3).map((question) => `What changed since: ${question.replace(/\?$/, "")}?`) });
		}
		if (parts[2] === "eval" && method === "POST") {
			const chat = ownChat(chatRid);
			if (!chat) return conjureErrorResponse("NOT_FOUND");
			const input = await body();
			const model = catalog()[0];
			if (!model) return conjureErrorResponse("INVALID_ARGUMENT");
			const transcript = chat.exchanges.flatMap((exchange) => exchange.messages).map((message) => JSON.stringify(message.message)).join("\n");
			const suggestion = await answerText(model, `Evaluate this chat and suggest an improvement.\nRequest: ${JSON.stringify(input)}\nTranscript: ${transcript}`);
			await kvSet("aip-assist-evaluations", chatRid, { input, suggestion, evaluatedAt: new Date().toISOString() });
			return json({ suggestion });
		}
		return undefined;
	},
};

export default svc;
