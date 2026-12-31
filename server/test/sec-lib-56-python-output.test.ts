import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

test("a published python function cannot exhaust server memory by flooding stdout", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const user = await createUser({ username: `py-flood-${suffix}`, isAdmin: false });
	const me = { id: user.id, username: user.username, displayName: user.displayName, email: user.email, isAdmin: false };
	const call = (path: string, payload: unknown) =>
		userContext.run(me, async () => {
			const url = new URL(path, "http://localhost");
			const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(payload) }), url, url.pathname);
			return response!.json() as Promise<any>;
		});
	const published = await call("/function-registry/api/functions/source", {
		displayName: `flood ${suffix}`,
		language: "python",
		entry: "flood",
		source: "import os\ndef flood():\n    b = b'x' * (1 << 20)\n    while True:\n        os.write(1, b)\n",
		inputs: [],
		version: "1.0.0",
	});
	const before = process.memoryUsage().rss;
	const result = await call(`/function-executor/api/functions/${published.functionRid}/versions/1.0.0/execute`, { parameters: {} });
	const grown = process.memoryUsage().rss - before;
	expect(result.executionResult.type).toBe("failed");
	expect(String(result.executionResult.failed.runtimeError?.message)).toContain("output exceeded");
	expect(grown).toBeLessThan(512 * 1024 * 1024);
}, 60000);
