import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";
import { capToken } from "../../scripts/cap-token.cjs";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let alice = { cookie: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_audit");
	origin = server.origin;
	const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
		fetch(`${origin}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", origin, ...headers },
			body: JSON.stringify(body),
		});
	await post("/login/setup", { username: "root", password: "root password 1" });
	admin = await login(origin, "root", "root password 1");
	await post(
		"/fossantir/api/admin/users",
		{ username: "alice", password: "alice password 1" },
		{ cookie: admin.cookie },
	);
	alice = await login(origin, "alice", "alice password 1");
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const get = (path: string, cookie: string) =>
	fetch(`${origin}${path}`, { headers: { cookie } });
const entries = async (query = "") =>
	(await get(`/fossantir/api/audit-log?${query}`, admin.cookie).then((r) => r.json())) as {
		values: Record<string, any>[];
		nextPageToken: string | null;
	};

test("logins and failed logins are recorded", async () => {
	await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username: "alice", password: "wrong wrong" }),
	});
	const failed = await entries("action=auth.login.password&outcome=failure");
	expect(failed.values[0].actorUsername).toBeNull();
	expect(failed.values[0].detail.username).toBe("alice");
	const ok = await entries("action=auth.login.password&outcome=success&actor=alice");
	expect(ok.values.length).toBe(1);
	expect(ok.values[0].authKind).toBe("login");
});

test("mutating requests are recorded with actor, status and rid", async () => {
	const rid = "ri.compass.main.folder.audit-test";
	await fetch(`${origin}/compass/api/folders/${rid}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: alice.cookie },
		body: "{}",
	});
	const page = await entries(`actor=alice&rid=${rid}`);
	expect(page.values.length).toBe(1);
	expect(page.values[0]).toMatchObject({
		action: "post compass",
		method: "POST",
		service: "compass",
		actorUsername: "alice",
		authKind: "session",
	});
	expect(typeof page.values[0].status).toBe("number");
	expect(page.values[0].path).toContain(rid);
});

test("plain reads are not recorded", async () => {
	await get("/multipass/api/me", alice.cookie);
	const reads = await entries("actor=alice&method=GET");
	expect(reads.values.length).toBe(0);
});

test("denied admin calls and rejected tokens are recorded", async () => {
	const denied = await get("/control-panel/api/enrollments/rids", alice.cookie);
	expect(denied.status).toBe(403);
	await fetch(`${origin}/compass/api/folders/home/v2`, {
		headers: { authorization: "Bearer a.b.c" },
	});
	const page = await entries("outcome=denied");
	expect(page.values.some((e) => e.actorUsername === "alice" && e.status === 403)).toBe(true);
	expect(page.values.some((e) => e.action === "auth.token-rejected")).toBe(true);
});

test("the log is admin only, paged, exportable and self scoped", async () => {
	expect((await get("/fossantir/api/audit-log", alice.cookie)).status).toBe(403);
	expect((await get("/fossantir/api/audit-log/export", alice.cookie)).status).toBe(403);
	const first = await entries("limit=2");
	expect(first.values.length).toBe(2);
	expect(first.nextPageToken).toBeTruthy();
	const second = await entries(`limit=2&pageToken=${first.nextPageToken}`);
	expect(second.values[0].id).toBeLessThan(first.values[1].id);
	const csv = await get("/fossantir/api/audit-log/export?actor=alice", admin.cookie);
	expect(csv.headers.get("content-type")).toContain("text/csv");
	expect((await csv.text()).split("\n")[0]).toStartWith("id,ts,action");
	const mine = await get("/fossantir/api/audit-log/me", alice.cookie).then((r) => r.json());
	expect(mine.values.length).toBeGreaterThan(0);
	expect(mine.values.every((e: any) => e.actorUsername === "alice")).toBe(true);
	expect((await get("/fossantir/api/audit-log?since=nope", admin.cookie)).status).toBe(400);
});

test("clients can append entries and logout is recorded", async () => {
	const created = await fetch(`${origin}/fossantir/api/audit-log`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: alice.cookie },
		body: JSON.stringify({ action: "open", rid: "ri.x.y.z.1" }),
	});
	expect(created.status).toBe(201);
	expect(await created.json()).toMatchObject({ action: "client.open", actorUsername: "alice", rid: "ri.x.y.z.1" });
	const bad = await fetch(`${origin}/fossantir/api/audit-log`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: alice.cookie },
		body: JSON.stringify({ action: "" }),
	});
	expect(bad.status).toBe(400);
	await fetch(`${origin}/logout`, { headers: { cookie: alice.cookie }, redirect: "manual" });
	const out = await entries("action=auth.logout&actor=alice");
	expect(out.values.length).toBe(1);
});

test("prune removes old entries", async () => {
	await Bun.sleep(1100);
	const res = await fetch(`${origin}/fossantir/api/audit-log/prune`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie: admin.cookie },
		body: JSON.stringify({ olderThanDays: 0.00001 }),
	});
	expect(res.status).toBe(200);
	expect((await res.json()).removed).toBeGreaterThan(0);
});
