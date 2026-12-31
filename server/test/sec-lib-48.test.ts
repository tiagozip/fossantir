import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let bobCookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_lib_48", {
		FOSSANTIR_RATE_LIMIT_PG_WRITE_RPM: "100000",
	});
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	expect(setup.status).toBe(200);
	const aliceCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: aliceCookie },
		body: JSON.stringify({ username: "bob", displayName: "Bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
}, 180_000);

afterAll(() => server.stop());

const post = (path: string, body: unknown) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: bobCookie },
		body: JSON.stringify(body),
	});

const nested = (depth: number) => `${"(".repeat(depth)}1${")".repeat(depth)}`;

const closure = (program: string) => ({
	unparsedProgram: { program, typedInputs: [], returnType: "NUMBER" },
});

test("deeply nested formulas get a diagnostic, not a server error", async () => {
	const check = await post("/codex-hub/api/v1/dsl/check", closure(nested(30000)));
	expect(check.status).toBe(200);
	const body = await check.json();
	expect(body.isValid).toBe(false);
	expect(body.diagnostics.length).toBeGreaterThan(0);
	const evaluate = await post("/codex-hub/api/v1/dsl/evaluate", {
		dslClosure: closure(nested(30000)),
		evaluations: [{ arguments: [] }],
	});
	expect(evaluate.status).toBe(200);
	expect((await evaluate.json()).type).toBe("diagnostics");
	const chained = await post("/codex-hub/api/v1/dsl/evaluate", {
		dslClosure: closure(Array(60000).fill("1").join("+")),
		evaluations: [{ arguments: [] }],
	});
	expect(chained.status).toBe(200);
	expect((await chained.json()).type).toBe("diagnostics");
	const sane = await post("/codex-hub/api/v1/dsl/evaluate", {
		dslClosure: closure(nested(40)),
		evaluations: [{ arguments: [] }],
	});
	expect((await sane.json()).results).toEqual([1]);
});

test("deeply nested computation trees are refused cleanly", async () => {
	const depth = 52000;
	const open = '{"identifier":{"id":"unit-conversion","namespace":"com.palantir.codex.core"},"parameterizedConfig":{"unit-from":"m","unit-to":"km"},"children":[';
	const leaf = '{"identifier":{"id":"point-set","namespace":"com.palantir.codex.core"},"parameterizedConfig":{"type":"numeric","numeric":{"points":[]}},"children":[]}';
	const raw = `{"node":${open.repeat(depth)}${leaf}${"]}".repeat(depth)}}`;
	const response = await fetch(`${origin}/codex-hub/api/v1/computation/output`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: bobCookie },
		body: raw,
	});
	expect(response.status).toBe(400);
	const alive = await post("/codex-hub/api/v1/dsl/check", closure("1 + 1"));
	expect(alive.status).toBe(200);
});
