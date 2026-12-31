import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_warroom_concurrent", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "warroom-concurrent-pass",
	});
	cookie = (await login(server.origin, "admin", "warroom-concurrent-pass")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) } });

const newRoom = async (title: string) =>
	call("/gotham/api/v1/rooms", { method: "POST", body: JSON.stringify({ title, status: "active", objects: [], tasks: [], members: [], log: [] }) }).then((r) => r.json());

const put = (id: string, body: Record<string, unknown>) => call(`/gotham/api/v1/rooms/${id}`, { method: "PUT", body: JSON.stringify(body) });

const get = (id: string) => call(`/gotham/api/v1/rooms/${id}`).then((r) => r.json());

test("a stale room write is refused instead of overwriting the other editor", async () => {
	const created = await newRoom("Incident");
	expect(created.revision).toBe(0);
	const mine = await get(created.id);
	const theirs = await get(created.id);
	const first = await put(theirs.id, { ...theirs, tasks: [{ id: "t1", text: "Clear the road", owner: "", done: false }] });
	expect(first.status).toBe(200);
	expect((await first.json()).revision).toBe(1);
	const second = await put(mine.id, { ...mine, tasks: [{ id: "t2", text: "Move the truck", owner: "", done: false }] });
	expect(second.status).toBe(409);
	const conflict = await second.json();
	expect(conflict.errorName).toBe("Gotham:RoomRevisionConflict");
	const stored = await get(created.id);
	expect(stored.tasks.map((t: { id: string }) => t.id)).toEqual(["t1"]);
	expect(stored.revision).toBe(1);
	const merged = await put(created.id, { ...stored, tasks: [...stored.tasks, { id: "t2", text: "Move the truck", owner: "", done: false }] });
	expect(merged.status).toBe(200);
	expect((await get(created.id)).tasks.map((t: { id: string }) => t.id)).toEqual(["t1", "t2"]);
});

test("a write without a revision still saves and advances the revision", async () => {
	const created = await newRoom("Legacy writer");
	const response = await put(created.id, { title: "Legacy writer", status: "monitoring", objects: [], tasks: [], members: [], log: [] });
	expect(response.status).toBe(200);
	const stored = await get(created.id);
	expect(stored.status).toBe("monitoring");
	expect(stored.revision).toBe(1);
});
