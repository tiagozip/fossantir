import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { runFunction } from "../lib/function-runtime";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(payload) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return response!.json();
};
const inputs = [{ name: "a", required: true, dataType: { type: "double", double: {} } }, { name: "b", required: true, dataType: { type: "double", double: {} } }];
const output = { type: "double", double: {} };

test("publishes versioned Python functions and executes persisted source with typed parameters", async () => {
	const first = await call("/function-registry/api/functions/source", { displayName: "Python addition", language: "python", entry: "add", source: "def add(a, b):\n    print('adding')\n    return a + b\n", inputs, output, version: "1.0.0" });
	const execute = (version: string, parameters: unknown) => call(`/function-executor/api/functions/${first.functionRid}/versions/${version}/execute`, { parameters });
	const result = await execute("1.0.0", { a: { type: "double", double: 3 }, b: { type: "double", double: 4.5 } });
	expect(result.executionResult).toEqual({ type: "success", success: { returnValue: { type: "double", double: 7.5 } } });
	expect(result.logs[0].message).toBe("adding");
	await call("/function-registry/api/functions/source", { functionRid: first.functionRid, displayName: "Python multiplication", language: "python", source: "async def multiply(a, b):\n    return a * b\n", inputs, output, version: "1.1.0" });
	expect((await execute("1.1.0", { a: 3, b: 4 })).executionResult.success.returnValue).toBe(12);
	expect((await execute("1.0.0", { a: 3, b: 4 })).executionResult.success.returnValue).toBe(7);
	expect((await execute("1.0.0", { a: "wrong", b: 4 })).executionResult.failed.invalidInputs).toEqual([{ parameterId: "a" }]);
	const records = await kvGet<any[]>("function-registry", "logic-functions");
	const record = records?.find((entry) => entry.functionRid === first.functionRid);
	expect(record.sources["1.0.0"].language).toBe("python");
	expect(record.sources["1.1.0"].source).toContain("a * b");
});

test("Python functions enforce output types and report syntax and runtime failures", async () => {
	const run = (source: string) => runFunction({ language: "python", source, signature: { inputs: [], output }, input: {} });
	expect(await run("def compute():\n    return '42'\n")).toMatchObject({ ok: true, value: 42 });
	expect(await run("def compute():\n    return {}\n")).toMatchObject({ ok: false, error: { type: "invalidOutput" } });
	expect(await run("def compute(:\n    pass\n")).toMatchObject({ ok: false, error: { type: "compile", name: "SyntaxError" } });
	expect(await run("def compute():\n    raise ValueError('broken')\n")).toMatchObject({ ok: false, error: { type: "runtime", name: "ValueError", message: "broken" } });
});

test("Python execution is isolated from host files, secrets and network and bounds resources", async () => {
	const run = (source: string, options = {}) => runFunction({ language: "python", source, signature: { inputs: [] }, input: {}, ...options });
	expect(await run("import os\ndef compute():\n    return os.environ.get('FOSSANTIR_PG')\n")).toMatchObject({ ok: true, value: null });
	expect(await run("def compute():\n    return open('/etc/passwd').read()\n")).toMatchObject({ ok: false, error: { name: "FileNotFoundError" } });
	expect(await run("import socket\ndef compute():\n    return socket.create_connection(('127.0.0.1', 5433), 0.2)\n")).toMatchObject({ ok: false, error: { type: "runtime" } });
	expect(await run("def compute():\n    while True:\n        pass\n", { timeoutMs: 300 })).toMatchObject({ ok: false, error: { type: "timeout" } });
	expect(await run("def compute():\n    return 'x' * (1024 * 1024 * 512)\n", { memoryLimitMb: 64 })).toMatchObject({ ok: false, error: { type: "memoryLimit" } });
}, 240_000);
