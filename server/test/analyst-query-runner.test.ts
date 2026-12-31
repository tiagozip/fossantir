import { afterAll, beforeAll, expect, test } from "bun:test";
import { extractSql, validateReadOnly } from "../lib/analyst-runner";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import aipAnalyst from "../services/aip-analyst";

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-analyst/api${suffix}`);
	const response = await aipAnalyst.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

const script: string[] = [];
const prompts: string[] = [];
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	server = Bun.serve({
		port: 6411,
		async fetch(req) {
			const body = (await req.json()) as {
				messages: { content: string }[];
			};
			prompts.push(body.messages.at(-1)?.content ?? "");
			const text = script.shift() ?? "";
			const event = JSON.stringify({ choices: [{ delta: { content: text } }] });
			return new Response(`data: ${event}\n\ndata: [DONE]\n\n`, {
				headers: { "content-type": "text/event-stream" },
			});
		},
	});
	const stamp = new Date().toISOString();
	await saveProvider({
		id: "runner-fake",
		name: "Runner Fake",
		type: "openai-compatible",
		baseUrl: "http://127.0.0.1:6411",
		apiKey: null,
		keyHint: null,
		models: ["scripted"],
		createdAt: stamp,
		updatedAt: stamp,
	});
});

afterAll(async () => {
	server.stop(true);
	await removeProvider("runner-fake");
});

const newAnalysis = async () =>
	(
		await (
			await call("POST", "/analysis/create", { analysisName: "Runner" })
		).json()
	).analysisRid as string;

const ask = async (rid: string, question: string, extra = {}) =>
	(
		await (
			await call("POST", "/analysis/runner/ask", {
				analysisRid: rid,
				question,
				datasetRids: ["ri.foundry.main.dataset.flights"],
				...extra,
			})
		).json()
	).step;

test("read-only validation rejects writes and multiple statements", () => {
	expect(validateReadOnly("SELECT 1").ok).toBe(true);
	expect(validateReadOnly("with a as (select 1) select * from a;").ok).toBe(
		true,
	);
	expect(validateReadOnly("select 'drop table x' as note").ok).toBe(true);
	expect(validateReadOnly("DROP TABLE flights").ok).toBe(false);
	expect(validateReadOnly("select 1; drop table flights").ok).toBe(false);
	expect(
		validateReadOnly("select 1 -- ok\n; delete from flights").ok,
	).toBe(false);
	expect(
		validateReadOnly("with x as (delete from flights returning *) select * from x")
			.ok,
	).toBe(false);
	expect(extractSql("```sql\nselect 1\n```")).toBe("select 1");
});

test("a bad query is repaired, executed and summarized, then persisted", async () => {
	const rid = await newAnalysis();
	script.push(
		"SELECT origin, no_such_column FROM flights",
		"SELECT origin, delay_min FROM flights WHERE delay_min > 10 ORDER BY delay_min DESC",
		"two flights were delayed by more than ten minutes, the worst from BOS.",
	);
	const step = await ask(
		rid,
		"which flights were delayed more than 10 minutes?",
	);
	expect(step.attempts).toHaveLength(1);
	expect(step.attempts[0].error.length).toBeGreaterThan(0);
	expect(step.error).toBeNull();
	expect(step.columns.map((column: { name: string }) => column.name)).toEqual([
		"origin",
		"delay_min",
	]);
	expect(step.rows).toEqual([
		["BOS", 45],
		["JFK", 12],
	]);
	expect(step.summary).toContain("BOS");
	expect(
		prompts.some(
			(prompt) =>
				prompt.includes("no_such_column") && prompt.includes("failed with"),
		),
	).toBe(true);

	const stored = await (
		await call("GET", `/analysis/runner/steps/${rid}`)
	).json();
	expect(stored.steps).toHaveLength(1);
	expect(stored.steps[0].stepId).toBe(step.stepId);
});

test("a DROP statement is rejected and never executed", async () => {
	const rid = await newAnalysis();
	script.push(
		"DROP TABLE flights",
		"DROP TABLE flights",
		"DROP TABLE flights",
		"DROP TABLE flights",
	);
	const step = await ask(rid, "clean up");
	expect(step.error).toContain("read-only");
	expect(step.attempts).toHaveLength(4);
	expect(step.rows).toEqual([]);
	expect(step.summary).toBeNull();
	script.push("SELECT count(*) AS n FROM flights", "there are some flights.");
	const check = await ask(rid, "how many flights?");
	expect(check.error).toBeNull();
	expect(check.rows[0][0]).toBeGreaterThan(0);
});

test("steps are ordered and can branch from an earlier step", async () => {
	const rid = await newAnalysis();
	script.push("SELECT origin FROM flights", "origins listed.");
	const first = await ask(rid, "list origins");
	script.push("SELECT count(*) AS n FROM flights", "counted.");
	const second = await ask(rid, "count flights");
	script.push("SELECT max(delay_min) AS m FROM flights", "max delay found.");
	const branch = await ask(rid, "max delay instead", {
		fromStepId: first.stepId,
	});
	expect(second.parentStepId).toBe(first.stepId);
	expect(second.branchId).toBe(first.branchId);
	expect(branch.parentStepId).toBe(first.stepId);
	expect(branch.branchId).not.toBe(first.branchId);
	expect(prompts.at(-2)).toContain("list origins");
	expect(prompts.at(-2)).not.toContain("count flights");

	const all = await (
		await call("GET", `/analysis/runner/steps/${rid}`)
	).json();
	expect(all.steps.map((step: { question: string }) => step.question)).toEqual(
		["list origins", "count flights", "max delay instead"],
	);
	const path = await (
		await call("GET", `/analysis/runner/steps/${rid}?stepId=${branch.stepId}`)
	).json();
	expect(path.steps.map((step: { stepId: string }) => step.stepId)).toEqual([
		first.stepId,
		branch.stepId,
	]);
});

test("unknown analysis, empty question and unknown step are refused", async () => {
	const unknown = await call("POST", "/analysis/runner/ask", {
		analysisRid: "nope",
		question: "x",
	});
	expect(unknown.status).toBe(404);
	const rid = await newAnalysis();
	const blank = await call("POST", "/analysis/runner/ask", {
		analysisRid: rid,
		question: " ",
	});
	expect(blank.status).toBe(400);
	const stepless = await call("POST", "/analysis/runner/ask", {
		analysisRid: rid,
		question: "x",
		fromStepId: "nope",
	});
	expect(stepless.status).toBe(404);
});

test("a front-end save keeps the recorded steps", async () => {
	const rid = await newAnalysis();
	script.push("SELECT 1 AS one FROM flights LIMIT 1", "one.");
	await ask(rid, "one?");
	const latest = await (
		await call("GET", `/analysis/get-latest/${rid}`)
	).json();
	await call("POST", "/analysis/update", {
		analysisRid: rid,
		expectedLatestVersion: latest.analysisVersion,
		analysisContent: { analystAnalysisContentV1: { tabs: [], settings: {} } },
	});
	const stored = await (
		await call("GET", `/analysis/runner/steps/${rid}`)
	).json();
	expect(stored.steps).toHaveLength(1);
});
