import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	EMBEDDING_DIMENSIONS,
	embed,
	embeddingTarget,
	LOCAL_EMBEDDING_MODEL,
	VectorIndex,
} from "../lib/embeddings";
import { getLlmUsageSummary, resetLlmUsage } from "../lib/llm-usage";
import { type Provider, removeProvider, saveProvider } from "../lib/llm-providers";
import { resetRateLimits, setRateLimitOverride } from "../lib/rate-limit";
import languageModelService from "../services/language-model-service";

const documents = [
	"reset your password from the login page using the email link",
	"invoices are generated at the end of each billing cycle",
	"the warehouse ships orders within two business days",
	"how to rotate api keys for the production database",
	"dashboard widgets refresh every five minutes automatically",
	"exporting a dataset to csv includes all visible columns",
	"two factor authentication uses a totp app on your phone",
	"refund requests are reviewed by the finance team within a week",
	"schedule a backup of the postgres cluster every night",
	"invite teammates to a project by entering their email address",
	"the map layer supports geojson and shapefile imports",
	"changing the timezone updates all scheduled reports",
	"build logs show compiler warnings and test failures",
	"archive old audit records after ninety days",
	"upload large video files in chunks to the media set",
	"set a custom color palette for charts in the workspace",
	"remove a user from a group revokes their inherited permissions",
	"the weather forecast api returns hourly temperature data",
	"configure a webhook to notify slack when a build fails",
	"sorting rows by date keeps the current filter applied",
];

const paraphrases: [string, number][] = [
	["I forgot my login credentials, how do I get a new password", 0],
	["when are invoices generated for billing", 1],
	["how fast do orders get shipped from the warehouse", 2],
	["rotating our api key for the prod database", 3],
	["how often does the dashboard refresh", 4],
	["export the dataset as a csv file", 5],
	["phone authenticator app for two factor login", 6],
	["refund money back to the customer from finance", 7],
	["nightly postgres backup schedule", 8],
	["add a teammate to my project by email", 9],
	["does changing the timezone affect scheduled reports", 11],
	["where can I see compiler warnings from my build", 12],
	["delete audit records older than three months", 13],
	["uploading big videos to a media set", 14],
	["custom chart colours for the workspace", 15],
	["revoke permissions when removing someone from a group", 16],
	["temperature forecast for tomorrow", 17],
	["notify slack about failed builds", 18],
	["keep the filter when sorting by date", 19],
	["shapefile and geojson map import", 10],
];

const namespace = `test-embeddings-${crypto.randomUUID()}`;

const topOf = (matches: { id: string }[]) => matches[0]?.id;

let index: VectorIndex;

beforeAll(async () => {
	index = await VectorIndex.open(namespace, "docs");
	const vectors = await embed(documents);
	for (const [i, vector] of vectors.vectors.entries())
		await index.upsert(`doc-${i}`, vector, { lang: i % 2 === 0 ? "en" : "fr" });
});

test("local embedder returns normalised 384 dimensional vectors", async () => {
	const { vectors } = await embed(["reset password", ""]);
	expect(vectors[0]?.length).toBe(EMBEDDING_DIMENSIONS);
	const norm = Math.sqrt(vectors[0]?.reduce((sum, v) => sum + v * v, 0) ?? 0);
	expect(Math.abs(norm - 1)).toBeLessThan(1e-5);
	expect(vectors[1]?.every((v) => v === 0)).toBe(true);
	const again = await embed(["reset password"]);
	expect(Array.from(again.vectors[0] ?? [])).toEqual(
		Array.from(vectors[0] ?? []),
	);
});

test("local embedder is the default target when no provider supports embeddings", () => {
	expect(embeddingTarget()).toEqual({
		providerId: "local",
		modelId: LOCAL_EMBEDDING_MODEL,
		modelApiName: LOCAL_EMBEDDING_MODEL,
	});
});

test("paraphrased queries retrieve their nearest document", async () => {
	expect(index.size).toBe(20);
	const queries = await embed(paraphrases.map(([query]) => query));
	const misses: string[] = [];
	for (const [i, [query, expected]] of paraphrases.entries()) {
		const top = topOf(index.topK(queries.vectors[i] ?? [], 1));
		if (top !== `doc-${expected}`) misses.push(`${query} -> ${top}`);
	}
	expect(misses).toEqual([]);
});

test("topK sorts by cosine score and honours k", async () => {
	const [query] = (await embed(["how often does the dashboard refresh"])).vectors;
	const matches = index.topK(query ?? [], 3);
	expect(matches.length).toBe(3);
	expect(matches[0]?.id).toBe("doc-4");
	expect(matches[0]?.score ?? 0).toBeGreaterThan(matches[1]?.score ?? 1);
	expect(matches[1]?.score ?? 0).toBeGreaterThanOrEqual(matches[2]?.score ?? 1);
});

test("metadata filter restricts results to matching entries", async () => {
	const [query] = (await embed(["how often does the dashboard refresh"])).vectors;
	const french = index.topK(query ?? [], 20, { lang: "fr" });
	expect(french.length).toBe(10);
	expect(french.every((m) => m.metadata.lang === "fr")).toBe(true);
	expect(index.topK(query ?? [], 20, { lang: "de" })).toEqual([]);
});

test("delete removes an entry from results and from storage", async () => {
	const local = await VectorIndex.open(`${namespace}-delete`, "docs");
	const vectors = await embed(["alpha beta gamma", "delta epsilon zeta"]);
	await local.upsert("a", vectors.vectors[0] ?? [], { tag: 1 });
	await local.upsert("b", vectors.vectors[1] ?? [], { tag: 2 });
	expect(local.size).toBe(2);
	expect(await local.delete("a")).toBe(true);
	expect(await local.delete("a")).toBe(false);
	expect(local.size).toBe(1);
	expect(topOf(local.topK(vectors.vectors[0] ?? [], 5))).toBe("b");
	const reopened = await VectorIndex.open(`${namespace}-delete`, "docs");
	expect(reopened.size).toBe(1);
	expect(reopened.topK(vectors.vectors[1] ?? [], 5)[0]?.id).toBe("b");
});

test("upsert replaces an existing id and rejects a dimension mismatch", async () => {
	const local = await VectorIndex.open(`${namespace}-upsert`, "docs");
	const vectors = await embed(["first version", "second version"]);
	await local.upsert("x", vectors.vectors[0] ?? [], { v: 1 });
	await local.upsert("x", vectors.vectors[1] ?? [], { v: 2 });
	expect(local.size).toBe(1);
	expect(local.topK(vectors.vectors[1] ?? [], 1)[0]?.metadata).toEqual({ v: 2 });
	await expect(local.upsert("y", [1, 0, 0], {})).rejects.toThrow(
		"dimensions",
	);
});

test("index persists across reopen", async () => {
	const reopened = await VectorIndex.open(namespace, "docs");
	expect(reopened.size).toBe(20);
	const [query] = (await embed(["pay a refund to the customer"])).vectors;
	expect(topOf(reopened.topK(query ?? [], 1))).toBe("doc-7");
});

test("remote embeddings route to an openai-compatible provider with an embedding model", async () => {
	const seen: { auth: string | null; body: Record<string, unknown> }[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(req) {
			const body = (await req.json()) as { input: string[] };
			seen.push({
				auth: req.headers.get("authorization"),
				body: body as Record<string, unknown>,
			});
			return Response.json({
				data: body.input
					.map((_, index) => ({ index, embedding: [index + 1, 0, 0, 2] }))
					.reverse(),
				usage: { prompt_tokens: 7 },
			});
		},
	});
	const provider: Provider = {
		id: "embed-test",
		name: "Embed test",
		type: "openai-compatible",
		baseUrl: `http://127.0.0.1:${server.port}`,
		apiKey: "sk-embed-test-0000",
		keyHint: "sk-…0000",
		models: ["gpt-chat-fake", "text-embedding-test"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
	await saveProvider(provider);
	try {
		expect(embeddingTarget()).toEqual({
			providerId: "embed-test",
			modelId: "text-embedding-test",
			modelApiName: expect.any(String),
		});
		const result = await embed(["one", "two"]);
		expect(result.inputTokens).toBe(7);
		expect(result.vectors.length).toBe(2);
		expect(Array.from(result.vectors[0] ?? [])[0]).toBeCloseTo(1 / Math.sqrt(5));
		expect(seen[0]?.auth).toBe("Bearer sk-embed-test-0000");
		expect(seen[0]?.body.model).toBe("text-embedding-test");
		const explicit = await embed(["three"], "text-embedding-test");
		expect(explicit.vectors.length).toBe(1);
		expect(embeddingTarget("unknown-model").providerId).toBe("local");
	} finally {
		await removeProvider(provider.id);
		server.stop(true);
	}
});

test("embeddings route returns vectors and records usage", async () => {
	await resetLlmUsage();
	resetRateLimits();
	const response = await languageModelService.handle({
		req: new Request("http://localhost/language-model-service/api/embeddings/v1"),
		url: new URL("http://localhost/language-model-service/api/embeddings/v1"),
		path: "/language-model-service/api/embeddings/v1",
		method: "POST",
		body: async () => ({ texts: ["reset password", "invoice billing"] }),
	});
	expect(response?.status).toBe(200);
	const data = (await response?.json()) as {
		model: string;
		dimensions: number;
		embeddings: number[][];
		usage: { inputTokens: number };
	};
	expect(data.model).toBe(LOCAL_EMBEDDING_MODEL);
	expect(data.dimensions).toBe(EMBEDDING_DIMENSIONS);
	expect(data.embeddings.length).toBe(2);
	expect(data.embeddings[0]?.length).toBe(EMBEDDING_DIMENSIONS);
	expect(data.usage.inputTokens).toBe(4);
	const summary = getLlmUsageSummary();
	expect(summary.byProvider.local?.requests).toBe(1);
	expect(summary.byProvider.local?.inputTokens).toBe(4);
});

test("embeddings route rejects bad bodies and enforces the llm rate limit", async () => {
	const call = (body: () => Promise<unknown>) =>
		languageModelService.handle({
			req: new Request("http://localhost/language-model-service/api/embeddings/v1"),
			url: new URL("http://localhost/language-model-service/api/embeddings/v1"),
			path: "/language-model-service/api/embeddings/v1",
			method: "POST",
			body: body as () => Promise<Record<string, unknown>>,
		});
	const invalid = await call(async () => ({ texts: [] }));
	expect(invalid?.status).toBe(400);
	const notStrings = await call(async () => ({ texts: [1, 2] }));
	expect(notStrings?.status).toBe(400);
	resetRateLimits();
	setRateLimitOverride("llm", { limit: 1, windowMs: 60_000 });
	try {
		const first = await call(async () => ({ texts: ["hello"] }));
		expect(first?.status).toBe(200);
		const limited = await call(async () => ({ texts: ["hello"] }));
		expect(limited?.status).toBe(429);
		expect(limited?.headers.get("retry-after")).not.toBeNull();
	} finally {
		resetRateLimits();
	}
});

afterAll(() => {
	resetRateLimits();
});
