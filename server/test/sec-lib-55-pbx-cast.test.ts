import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, compileExpression, lit, normalizeType } from "../lib/pbx-expressions";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let bob = "";
const root = mkdtempSync(join(tmpdir(), "sec-lib-55-"));
const secretDir = join(root, "datasets", "secrets");

beforeAll(async () => {
	mkdirSync(secretDir, { recursive: true });
	writeFileSync(join(secretDir, "secret.csv"), "pltcorp-top-secret\n");
	server = await startServer("fossantir_test_sec_lib_55_pbx", { FOSSANTIR_DATA_DIR: root });
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	const alice = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: alice },
		body: JSON.stringify({ username: "bob", displayName: "Bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = (await login(origin, "bob", "bob password 1")).cookie;
}, 180000);

afterAll(async () => {
	await server?.stop();
	rmSync(root, { recursive: true, force: true });
});

const chars = (text: string) => [...text].map((c) => `chr(${c.charCodeAt(0)})`).join("||");

test("a signed-in user cannot inject sql through a decimal cast type", async () => {
	const evil = `decimal(1,1)),(select/**/string_agg(content,'|')/**/from/**/read_text(${chars(`${secretDir}/*`)}))--`;
	const response = await fetch(`${origin}/ai-fde/api/examples/run`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: bob },
		body: JSON.stringify({ expressionId: "cast", arguments: { value: "x", type: evil } }),
	});
	const text = await response.text();
	expect(text).not.toContain("pltcorp-top-secret");
	expect(JSON.parse(text).type).toBe("error");
});

test("decimal types only accept a precision and a scale", () => {
	expect(normalizeType("decimal(10,2)")).toBe("decimal(10,2)");
	expect(normalizeType("DECIMAL( 38 , 0 )")).toBe("decimal(38,0)");
	for (const bad of ["decimal(1,1)) union select 1 --", "decimal(99,1)", "decimal(2,5)", "decimal(a,b)"])
		expect(() => normalizeType(bad)).toThrow();
	expect(() => compileExpression(lit("1", "decimal(1,1)) or (1=1"))).toThrow();
	expect(compileExpression(call("cast", [lit("1.5"), lit("decimal(4,2)")])).sql).toBe("TRY_CAST('1.5' AS DECIMAL(4,2))");
});
