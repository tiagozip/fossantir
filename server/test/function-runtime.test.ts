import { expect, test } from "bun:test";
import { runFunction } from "../lib/function-runtime";
import executor from "../services/function-executor";
import { registerSourceFunction } from "../services/function-registry";

const execCall = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/function-executor/api${path}`);
	const response = await executor.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	if (!response) throw new Error("executor did not handle the request");
	return response.json();
};

const numbers = [
	{ name: "a", required: true, dataType: { type: "double", double: {} } },
	{ name: "b", required: true, dataType: { type: "double", double: {} } },
];

const register = (
	source: string,
	extra: Partial<Parameters<typeof registerSourceFunction>[0]> = {},
) => {
	const result = registerSourceFunction({
		displayName: "test fn",
		source,
		inputs: numbers,
		output: { type: "double", double: {} },
		...extra,
	});
	if ("error" in result) throw new Error(result.error);
	return result;
};

const run = async (
	functionRid: string,
	version: string,
	parameters: Record<string, unknown>,
) =>
	(
		await execCall(`/functions/${functionRid}/versions/${version}/execute`, {
			parameters,
		})
	).executionResult;

test("a registered typescript function adds numbers", async () => {
	const { functionRid, functionVersion } = register(
		"export default (a: number, b: number): number => a + b;",
	);
	expect(await run(functionRid, functionVersion, { a: 2, b: 3.5 })).toEqual({
		type: "success",
		success: { returnValue: 5.5 },
	});
});

test("conjure typed parameters are unwrapped and the result is wrapped back", async () => {
	const { functionRid, functionVersion } = register(
		"export function add(a, b) { return a + b; }",
		{ entry: "add", language: "javascript" },
	);
	const result = await run(functionRid, functionVersion, {
		a: { type: "double", double: 1.25 },
		b: { type: "double", double: 2 },
	});
	expect(result.success.returnValue).toEqual({ type: "double", double: 3.25 });
});

test("invalid inputs name the offending parameters", async () => {
	const { functionRid, functionVersion } = register(
		"export default (a, b) => a + b;",
	);
	const result = await run(functionRid, functionVersion, { a: "x" });
	expect(result.type).toBe("failed");
	expect(result.failed.type).toBe("invalidInputs");
	expect(result.failed.invalidInputs).toEqual([
		{ parameterId: "a" },
		{ parameterId: "b" },
	]);
});

test("output is coerced to the declared type", async () => {
	const ok = await runFunction({
		source: "export default () => '42'",
		signature: { inputs: [], output: { type: "integer", integer: {} } },
		input: {},
	});
	expect(ok).toMatchObject({ ok: true, value: 42 });
	const bad = await runFunction({
		source: "export default () => ({ nope: true })",
		signature: { inputs: [], output: { type: "double", double: {} } },
		input: {},
	});
	expect(bad).toMatchObject({ ok: false, error: { type: "invalidOutput" } });
});

test("a function reads objects through ctx", { timeout: 90000 }, async () => {
	const { pageObjectSet } = await import("../services/object-set-service");
	await pageObjectSet({ type: "base", base: { objectTypeId: "flights" } }, [], 1);
	const { functionRid, functionVersion } = register(
		`export default async (limit: number, ctx: any) => {
			const page = await ctx.objects.page({ type: "base", base: { objectTypeId: "flights" } }, { pageSize: limit });
			return page.objects.length;
		}`,
		{
			inputs: [
				{
					name: "limit",
					required: true,
					dataType: { type: "integer", integer: {} },
				},
			],
			output: { type: "integer", integer: {} },
		},
	);
	const result = await run(functionRid, functionVersion, { limit: 2 });
	expect(result).toEqual({ type: "success", success: { returnValue: 2 } });
	const direct = await runFunction({
		source:
			"export default async (ctx) => { console.log('hi', {a: 1}); return (await ctx.objects.page({ type: 'base', base: { objectTypeId: 'flights' } }, { pageSize: 1 })).total }",
		signature: { inputs: [] },
		input: {},
	});
	expect(direct.logs[0]).toMatchObject({
		level: "info",
		message: 'hi {"a":1}',
	});
	expect(direct.ok && Number(direct.value)).toBeGreaterThan(0);
});

test("an endless loop times out and keeps its logs", async () => {
	const started = Date.now();
	const result = await runFunction({
		source: "export default () => { console.log('start'); while (true) {} }",
		signature: { inputs: [] },
		input: {},
		timeoutMs: 300,
	});
	expect(Date.now() - started).toBeLessThan(3000);
	expect(result).toMatchObject({ ok: false, error: { type: "timeout" } });
	expect(result.logs[0]?.message).toBe("start");
});

test("a timeout surfaces as a runtime error through the executor", async () => {
	const { functionRid, functionVersion } = register(
		"export default (a, b) => { while (true) {} }",
	);
	const result = await run(functionRid, functionVersion, { a: 1, b: 2 });
	expect(result.failed.type).toBe("runtimeError");
	expect(result.failed.runtimeError.parameters.errorType).toBe("timeout");
}, 20000);

test("memory hogs are stopped", async () => {
	const result = await runFunction({
		source:
			"export default () => { const keep = []; while (true) keep.push(new Array(200000).fill(7)); }",
		signature: { inputs: [] },
		input: {},
		timeoutMs: 10000,
		memoryLimitMb: 100,
	});
	expect(result).toMatchObject({ ok: false, error: { type: "memoryLimit" } });
}, 20000);

test("a throwing function yields the error shape", async () => {
	const { functionRid, functionVersion } = register(
		"export default (a, b) => { throw new TypeError('boom ' + a); }",
	);
	const result = await run(functionRid, functionVersion, { a: 1, b: 2 });
	expect(result.type).toBe("failed");
	expect(result.failed.type).toBe("runtimeError");
	expect(result.failed.runtimeError.message).toBe("boom 1");
	expect(result.failed.runtimeError.parameters).toEqual({
		errorType: "runtime",
		errorName: "TypeError",
	});
	expect(result.failed.runtimeError.stacktrace).toContain("boom 1");
});

test("network, imports and syntax errors are rejected", async () => {
	const fetched = await runFunction({
		source: "export default async () => { await fetch('http://127.0.0.1:1'); }",
		signature: { inputs: [] },
		input: {},
	});
	expect(fetched).toMatchObject({
		ok: false,
		error: { message: "network access is disabled in functions" },
	});
	const imported = await runFunction({
		source: "import fs from 'node:fs'; export default () => fs",
		signature: { inputs: [] },
		input: {},
	});
	expect(imported).toMatchObject({ ok: false, error: { type: "compile" } });
	const syntax = await runFunction({
		source: "export default () => {",
		signature: { inputs: [] },
		input: {},
	});
	expect(syntax).toMatchObject({ ok: false, error: { type: "compile" } });
});

test("the latest semver resolves and runs", async () => {
	const first = register("export default (a, b) => a + b;", {
		version: "1.2.0",
	});
	const more = (source: string, version: string) =>
		register(source, {
			functionRid: first.functionRid,
			displayName: "test fn",
			version,
		});
	more("export default (a, b) => a * b;", "1.10.0");
	more("export default (a, b) => a - b;", "1.9.5");
	more("export default (a, b) => 0;", "2.0.0-rc1");
	const resolved = await execCall(
		`/functions/${first.functionRid}/resolveVersionRange`,
		{ range: { type: "latestPublished", latestPublished: {} } },
	);
	expect(resolved.version).toBe("2.0.0-rc1");
	expect(
		await run(first.functionRid, "1.10.0", { a: 3, b: 4 }),
	).toEqual({ type: "success", success: { returnValue: 12 } });
});

test("a version bump without an explicit version follows the newest release", async () => {
	const first = register("export default (a, b) => a + b;", {
		version: "1.9.0",
	});
	register("export default (a, b) => a + b;", {
		functionRid: first.functionRid,
		displayName: "test fn",
		version: "1.10.0",
	});
	const auto = register("export default (a, b) => a + b;", {
		functionRid: first.functionRid,
		displayName: "test fn",
	});
	expect(auto.functionVersion).toBe("1.10.1");
});

test("async execution completes with the runtime result", async () => {
	const { functionRid, functionVersion } = register(
		"export default async (a, b) => a + b;",
	);
	const started = await execCall(
		`/functions/${functionRid}/versions/${functionVersion}/executeAsync`,
		{ parameters: { a: 1, b: 2 } },
	);
	const result = await execCall("/executeAsync/result", {
		executionId: started.executionId,
	});
	expect(result.status).toBe("SUCCEEDED");
	expect(result.executionResult.succeeded.result.returnValue).toBe(3);
});
