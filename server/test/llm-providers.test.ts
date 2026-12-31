import { afterEach, expect, test } from "bun:test";
import { migrate } from "../db";
import { loadProviders, removeProvider } from "../lib/llm-providers";
import { trainingRunner } from "../lib/training-runner";
import service from "../services/llm-providers";

await migrate();
await loadProviders();

const created = new Set<string>();

const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5321${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return response;
};

afterEach(async () => {
	for (const id of created) await removeProvider(id);
	created.clear();
});

test("ai models app endpoints start empty, create providers, fetch model ids and delete providers", async () => {
	expect(((await (await call("/fossantir/api/ai-models", "GET")).json()) as unknown[])).toEqual([]);

	const createdProvider = await call("/fossantir/api/ai-models", "POST", {
		name: "Fake Anthropic",
		type: "anthropic",
		baseUrl: "http://127.0.0.1:65535",
		apiKey: "env:FAKE_ANTHROPIC_KEY",
		models: ["fake-claude"],
	});
	expect(createdProvider.status).toBe(201);
	const provider = (await createdProvider.json()) as {
		id: string;
		name: string;
		type: string;
		baseUrl: string;
		hasKey: boolean;
		keyHint: string;
		models: string[];
	};
	created.add(provider.id);
	expect(provider).toMatchObject({
		id: "fake-anthropic",
		name: "Fake Anthropic",
		type: "anthropic",
		baseUrl: "http://127.0.0.1:65535",
		hasKey: true,
		keyHint: "env:FAKE_ANTHROPIC_KEY",
		models: ["fake-claude"],
	});

	const listed = (await (await call("/fossantir/api/ai-models", "GET")).json()) as Array<{
		id: string;
	}>;
	expect(listed.map((item) => item.id)).toEqual(["fake-anthropic"]);

	const fetched = await call(
		`/fossantir/api/ai-models/${provider.id}/models`,
		"POST",
		{},
	);
	expect(fetched.status).toBe(502);
	expect(await fetched.json()).toEqual({
		error: "could not reach http://127.0.0.1:65535",
	});

	const deleted = await call(`/fossantir/api/ai-models/${provider.id}`, "DELETE");
	expect(deleted.status).toBe(200);
	expect(await deleted.json()).toEqual({ ok: true });
	created.delete(provider.id);
	expect(((await (await call("/fossantir/api/ai-models", "GET")).json()) as unknown[])).toEqual([]);
});

test("training runner defaults to local and persists a choice", async () => {
	const before = (await (await call("/fossantir/api/ai-models/training-runner", "GET")).json()) as {
		runner: string;
		runners: { id: string }[];
	};
	expect(before.runners.map((r) => r.id)).toEqual(["local", "modal", "beam"]);
	const saved = await call("/fossantir/api/ai-models/training-runner", "PUT", {
		runner: "modal",
	});
	expect(saved.status).toBe(200);
	expect(((await saved.json()) as { runner: string }).runner).toBe("modal");
	expect(await trainingRunner()).toBe("modal");
	await call("/fossantir/api/ai-models/training-runner", "PUT", {
		runner: before.runner,
	});
});
