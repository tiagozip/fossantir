import { afterAll, beforeAll, expect, test } from "bun:test";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import { resolveQuery } from "../services/graphql-gateway";
import experiments from "../services/models-experiments";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const res = await experiments.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	return res as Response;
};

const base = "/models/api/experiments";
let fake: FakeProvider;

const logged = async () => {
	const { rid } = await (await call("POST", base, { name: "explain run" })).json();
	await call("POST", `${base}/${rid}/log/parameters`, { parameters: { lr: 0.01 } });
	await call("POST", `${base}/${rid}/log/series/batch`, {
		series: {
			loss: [
				{ step: 0, value: 2 },
				{ step: 1, value: 0.5 },
				{ step: 2, value: 0.7 },
			],
		},
	});
	return rid as string;
};

beforeAll(() => {
	fake = startFakeProvider();
});

afterAll(async () => {
	await removeProvider("explain-fake");
	fake.stop();
});

test("explain falls back to the series ranges without a model", async () => {
	if (catalog().length > 0) return;
	const rid = await logged();
	const { explanation } = await (await call("PUT", `${base}/llm/${rid}/explain`, { locale: "en" })).json();
	expect(explanation).toContain("loss: 3 points, first 2, last 0.7, min 0.5 at step 1, max 2 at step 0");
	expect(explanation).toContain("No language model is configured");
});

test("explain asks the configured language model with the series facts", async () => {
	await saveProvider({
		id: "explain-fake",
		name: "Explain fake",
		type: "anthropic",
		baseUrl: fake.url,
		apiKey: "sk-test-key-123456",
		keyHint: "sk-…3456",
		models: ["fake-claude"],
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	});
	const rid = await logged();
	const empty = (await (await call("POST", base, { name: "empty" })).json()).rid;
	expect((await (await call("GET", `${base}/llm/${rid}/can-explain`)).json()).canExplain).toBe(true);
	expect((await (await call("GET", `${base}/llm/${empty}/can-explain`)).json()).canExplain).toBe(false);
	const { explanation } = await (await call("PUT", `${base}/llm/${rid}/explain`, { locale: "pt" })).json();
	const sent = JSON.stringify(fake.seen.filter((item) => item.path === "/v1/messages").at(-1)?.body);
	expect(sent).toContain("locale pt");
	expect(sent).toContain("min 0.5 at step 1");
	expect(explanation.length).toBeGreaterThan(0);
	expect(explanation).not.toContain("No language model is configured");
	expect((await call("PUT", `${base}/llm/ri.models.main.experiment.missing/explain`)).status).toBe(404);
	const data = resolveQuery(
		"query CanExplainSummaryQuery($experimentRid: RID!) {\n  modelExperiment(experimentRid: $experimentRid) {\n    canExplainExperiment\n    _id\n  }\n}",
		{ experimentRid: rid },
	) as Record<string, any>;
	expect(data.modelExperiment.canExplainExperiment).toBe(true);
});
