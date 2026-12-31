import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";
let analyst = "";
let outsider = "";
let producerJwt = "";
const ids: Record<string, string> = {};
const call = (path: string, method = "GET", body?: unknown, session = admin) => fetch(`${server.origin}${path}`, { method, headers: { cookie: session, origin: server.origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const produce = (body: unknown, jwt = producerJwt, query = "?preview=true") =>
	fetch(`${server.origin}/api/gotham/v1/inbox/messages${query}`, { method: "POST", headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const inbox = async (session: string) => (await (await call("/gotham/api/v1/inboxmessages", "GET", undefined, session)).json()).data as Record<string, unknown>[];
const user = async (username: string) => {
	const r = await call("/fossantir/api/admin/users", "POST", { username, displayName: username, password: `${username}-password-123` });
	expect(r.status).toBe(200);
	ids[username] = (await r.json()).id;
	return (await login(server.origin, username, `${username}-password-123`)).cookie;
};
const group = async (name: string, members: string[]) => {
	const created = await (await call("/fossantir/api/admin/groups", "POST", { name })).json();
	expect((await call(`/fossantir/api/admin/groups/${created.id}`, "PUT", { members })).status).toBe(200);
};
const message = (over: Record<string, unknown> = {}) => ({
	sender: { displayName: "Harbor sensor feed" },
	title: { value: "Vessel loitering near pier 4" },
	security: { portionMarkings: ["SENSITIVE"] },
	groupRecipients: [{ name: "harbor-watch" }],
	body: { value: "Track **1042** stopped for 40 minutes", formatStyle: "MARKDOWN" },
	...over,
});

beforeAll(async () => {
	server = await startServer(`fossantir_inbox_producer_${Date.now()}`, { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "producer-test-pass" });
	admin = (await login(server.origin, "admin", "producer-test-pass")).cookie;
	analyst = await user("analyst");
	outsider = await user("outsider");
	await user("sensor");
	producerJwt = (await login(server.origin, "sensor", "sensor-password-123")).jwt;
	await group("harbor-watch", [ids.analyst]);
}, 600_000);
afterAll(async () => {
	await server?.stop();
});

test("only members of the producer group may send, and only in preview", async () => {
	expect((await produce({ messages: [message()] })).status).toBe(403);
	await group("External Inbox Alert Producers", [ids.sensor]);
	expect((await produce({ messages: [message()] }, producerJwt, "")).status).toBe(400);
	expect(await inbox(analyst)).toEqual([]);
});

test("sent messages reach every active group member's inbox and nobody else", async () => {
	const r = await produce({ messages: [message()] });
	expect(r.status).toBe(200);
	const { responses, failures } = await r.json();
	expect(failures).toEqual([]);
	expect(responses).toHaveLength(1);
	const [row] = await inbox(analyst);
	expect(row).toMatchObject({ key: `external:${responses[0].sourceId}`, sourceId: responses[0].sourceId, alertType: "external", title: "Vessel loitering near pier 4", detail: "Track **1042** stopped for 40 minutes", formatStyle: "MARKDOWN", markings: ["SENSITIVE"], from: "Harbor sensor feed", href: "" });
	expect(await inbox(outsider)).toEqual([]);
	expect((await call(`/gotham/api/v1/inboxmessages/${row.id}`, "GET", undefined, outsider)).status).toBe(404);
	await call("/gotham/api/v1/notifications", "POST", { key: row.key, read: true, starred: true }, analyst);
	expect((await (await call("/gotham/api/v1/notifications", "GET", undefined, analyst)).json()).data).toContainEqual(expect.objectContaining({ key: row.key, read: true, starred: true }));
});

test("resending the same message reports a conflict without duplicating it", async () => {
	const before = (await inbox(analyst)).length;
	const fresh = message({ title: { value: "Second alert" }, body: { value: "plain", formatStyle: "UNFORMATTED" } });
	const { responses, failures } = await (await produce({ messages: [message(), fresh] })).json();
	expect(failures).toHaveLength(1);
	expect(failures[0].reason).toBe("CONFLICTING_SOURCE_ID");
	expect(responses.map((x: { sourceId: string }) => x.sourceId)).not.toContain(failures[0].sourceId);
	expect(responses).toHaveLength(1);
	expect((await inbox(analyst)).length).toBe(before + 1);
});

test("one invalid message rejects the whole request before anything is sent", async () => {
	const before = (await inbox(analyst)).length;
	const bad = [
		message({ title: { value: "ok one" } }),
		message({ title: { value: "unknown group" }, groupRecipients: [{ name: "nope" }] }),
	];
	const r = await produce({ messages: bad });
	expect(r.status).toBe(400);
	expect((await r.json()).parameters).toMatchObject({ messageIndex: 1, field: "groupRecipients.name" });
	for (const broken of [message({ body: { value: "x", formatStyle: "HTML" } }), message({ sender: {} }), message({ groupRecipients: [{ name: "harbor-watch", realm: "elsewhere" }] }), message({ security: undefined })]) expect((await produce({ messages: [broken] })).status).toBe(400);
	expect((await inbox(analyst)).length).toBe(before);
});
