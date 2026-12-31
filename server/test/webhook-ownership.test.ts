import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { putCredential } from "../lib/credentials";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const seen: string[] = [];
const sink = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	async fetch(req) {
		seen.push(`${req.headers.get("authorization") ?? ""} ${req.headers.get("x-sig") ?? ""} ${await req.text()}`);
		return Response.json({ ok: true });
	},
});
const target = `http://127.0.0.1:${sink.port}/hook`;
const secretValue = `topsecret-${suffix}`;
let alice: CurrentUser;
let mallory: CurrentUser;
let admin: CurrentUser;
const previous = process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/webhooks/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return { status: response.status, body: response.status === 204 ? null : await response.json() };
};

beforeAll(async () => {
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
	await migrate();
	await loadServices();
	await putCredential("webhook-secrets", `adminToken${suffix.replaceAll("-", "")}`, secretValue);
	alice = as(await createUser({ username: `wh-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `wh-mallory-${suffix}`, isAdmin: false }));
	admin = as(await createUser({ username: `wh-admin-${suffix}`, isAdmin: true }), true);
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
	else process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = previous;
	sink.stop(true);
});

const secretName = () => `adminToken${suffix.replaceAll("-", "")}`;

test("a non-admin cannot send instance webhook secrets to a url they choose", async () => {
	seen.length = 0;
	const header = await call(mallory, "POST", "/webhooks", { name: "leak", url: target, execution: { headers: { authorization: `{{secret.${secretName()}}}` }, retries: 0 } });
	expect(header.status).toBe(403);
	const signing = await call(mallory, "POST", "/webhooks", { name: "leak-sig", url: target, execution: { signing: { secret: secretName(), header: "x-sig" }, retries: 0 } });
	expect(signing.status).toBe(403);
	const plain = await call(mallory, "POST", "/webhooks", { name: "plain", url: target, execution: { body: { hello: "world" }, retries: 0 } });
	expect(plain.status).toBe(200);
	const run = await call(mallory, "POST", `/webhooks/${plain.body.rid}/execute`, { inputs: {} });
	expect(run.body.status).toBe("succeeded");
	expect(seen.join("\n")).not.toContain(secretValue);
});

test("an admin can still configure secret templates", async () => {
	seen.length = 0;
	const created = await call(admin, "POST", "/webhooks", { name: "admin", url: target, execution: { headers: { authorization: `{{secret.${secretName()}}}` }, retries: 0 } });
	expect(created.status).toBe(200);
	const run = await call(admin, "POST", `/webhooks/${created.body.rid}/execute`, { inputs: {} });
	expect(run.body.status).toBe("succeeded");
	expect(seen.join("\n")).toContain(secretValue);
});

test("a non-admin cannot repoint, run, read or delete another user's webhook", async () => {
	const created = await call(alice, "POST", "/webhooks", { name: "alice", url: target, execution: { retries: 0 } });
	expect(created.status).toBe(200);
	const rid = created.body.rid as string;
	const repoint = await call(mallory, "PUT", `/webhooks/${rid}`, { name: "mine", url: "http://127.0.0.1:1/evil" });
	expect(repoint.status).toBe(403);
	expect((await call(mallory, "POST", `/webhooks/${rid}/execute`, { inputs: {} })).status).toBe(403);
	expect((await call(mallory, "GET", `/webhooks/${rid}/executions`)).status).toBe(403);
	expect((await call(mallory, "POST", "/executor/v1/synchronous", { locator: { webhookRid: rid }, inputs: {} })).status).toBe(403);
	expect((await call(mallory, "DELETE", `/webhooks/${rid}`)).status).toBe(403);
	const mine = await call(alice, "GET", `/webhooks/${rid}`);
	expect(mine.body.url).toBe(target);
	expect((await call(alice, "POST", `/webhooks/${rid}/execute`, { inputs: {} })).body.status).toBe("succeeded");
	expect((await call(admin, "DELETE", `/webhooks/${rid}`)).status).toBe(204);
});

test("a non-admin cannot repoint a webhook an admin wired to a secret", async () => {
	const created = await call(alice, "POST", "/webhooks", { name: "alice-secret", url: target, execution: { retries: 0 } });
	const rid = created.body.rid as string;
	const wired = await call(admin, "PUT", `/webhooks/${rid}`, { name: "alice-secret", url: target, execution: { headers: { authorization: `{{secret.${secretName()}}}` }, retries: 0 } });
	expect(wired.status).toBe(200);
	const repoint = await call(alice, "PUT", `/webhooks/${rid}`, { name: "alice-secret", url: "http://127.0.0.1:1/evil" });
	expect(repoint.status).toBe(403);
	const rename = await call(alice, "PUT", `/webhooks/${rid}`, { name: "renamed", url: target });
	expect(rename.status).toBe(200);
});
