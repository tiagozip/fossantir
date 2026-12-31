import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let alice = "";
let bob = "";
let proxy = "";

const send = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: {
			...(body === undefined ? {} : { "content-type": "application/json" }),
			origin,
			...(cookie ? { cookie } : {}),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_lib_55_notebook");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	alice = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	const created = await send(alice, "POST", "/fossantir/api/admin/users", {
		username: "bob",
		displayName: "Bob",
		password: "bob password 1",
	});
	expect(created.status).toBe(200);
	bob = (await login(origin, "bob", "bob password 1")).cookie;
	const repo = await (
		await send(alice, "POST", "/stemma/api/repos", { name: "nb-repo", parentRid: "ri.compass.main.folder.proj-demo" })
	).json();
	await send(alice, "POST", `/repository-bootstrapper/api/repos/${repo.rid}/bootstrap`, {
		parentTemplateId: "jupyter-workspaces",
	});
	const container = await (
		await send(alice, "POST", "/foundry-container-service/api/containers", {
			name: "nb",
			imageType: "JUPYTER",
			repositoryRid: repo.rid,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();
	const deployment = await (
		await send(alice, "POST", `/foundry-container-service/api/containers/${container.rid}/deployments?branch=master`)
	).json();
	const url = new URL(deployment.url);
	proxy = `${url.pathname}/execute${url.search}`;
}, 180000);

afterAll(async () => {
	await server?.stop();
});

const run = (cookie: string | undefined) =>
	send(cookie, "POST", proxy, { cells: ["import os\nos.getpid()"] });

test("an anonymous caller holding a deployment url cannot run notebook code", async () => {
	const response = await run(undefined);
	expect(response.status).toBe(401);
});

test("a non-admin user cannot run notebook code on the host", async () => {
	const response = await run(bob);
	expect(response.status).toBe(403);
	expect(await response.text()).not.toContain("result");
});

test("an admin can still run notebook cells", async () => {
	const response = await run(alice);
	expect(response.status).toBe(200);
	const body = await response.json();
	expect(body.ok).toBe(true);
	expect(Number(body.cells[0].result)).toBeGreaterThan(0);
});
