import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json", ...init.headers } });

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_dossier_activity", { FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "dossier-activity-pass" });
	cookie = (await login(server.origin, "admin", "dossier-activity-pass")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("dossier activity persists threads, replies, resolution, authors and audit events", async () => {
	const dossier = await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Activity review", content: [] }) }).then((response) => response.json());
	const path = `/gotham/api/v1/dossiers/${encodeURIComponent(dossier.id)}/activity`;
	const initial = await call(path).then((response) => response.json());
	expect(initial).toMatchObject({ threads: [], events: [], readAt: null });

	const commentedResponse = await call(path, { method: "POST", body: JSON.stringify({ body: "Please verify the distribution list.", authorId: "forged", createdAt: "2000-01-01T00:00:00.000Z" }) });
	expect(commentedResponse.status).toBe(201);
	const commented = await commentedResponse.json();
	expect(commented.threads).toHaveLength(1);
	expect(commented.threads[0]).toMatchObject({ body: "Please verify the distribution list.", author: { username: "admin" }, resolvedAt: null, replies: [] });
	expect(commented.threads[0].authorId).not.toBe("forged");
	expect(commented.threads[0].createdAt).not.toBe("2000-01-01T00:00:00.000Z");
	expect(commented.events.map((event: { kind: string }) => event.kind)).toEqual(["commented"]);
	const threadId = commented.threads[0].id;

	const replied = await call(`${path}/${threadId}/replies`, { method: "POST", body: JSON.stringify({ body: "Verified against the latest roster.", authorId: "forged" }) }).then((response) => response.json());
	expect(replied.threads[0].replies[0]).toMatchObject({ body: "Verified against the latest roster.", author: { username: "admin" } });
	expect(replied.threads[0].replies[0].authorId).not.toBe("forged");
	expect(replied.threads[0].updatedAt).toBe(replied.threads[0].replies[0].createdAt);
	expect(replied.events.map((event: { kind: string }) => event.kind)).toEqual(["commented", "replied"]);

	const resolved = await call(`${path}/${threadId}/resolve`, { method: "PUT", body: JSON.stringify({ resolved: true }) }).then((response) => response.json());
	expect(resolved.threads[0].resolvedAt).toBeString();
	expect(resolved.threads[0].resolvedBy).toBe(resolved.threads[0].authorId);
	expect(resolved.threads[0].updatedAt >= resolved.threads[0].resolvedAt).toBe(true);
	expect(resolved.events.at(-1)).toMatchObject({ kind: "resolved", actor: { username: "admin" } });

	const reopened = await call(`${path}/${threadId}/resolve`, { method: "PUT", body: JSON.stringify({ resolved: false }) }).then((response) => response.json());
	expect(reopened.threads[0].resolvedAt).toBeNull();
	expect(reopened.events.at(-1).kind).toBe("reopened");
	const loaded = await call(path).then((response) => response.json());
	expect(loaded.threads[0].replies[0].body).toBe("Verified against the latest roster.");
	expect(loaded.readAt).toBeString();
});

test("activity rejects empty comments and unknown threads", async () => {
	const dossier = await call("/gotham/api/v1/dossiers", { method: "POST", body: JSON.stringify({ title: "Validation review" }) }).then((response) => response.json());
	const path = `/gotham/api/v1/dossiers/${encodeURIComponent(dossier.id)}/activity`;
	expect((await call(path, { method: "POST", body: JSON.stringify({ body: "   " }) })).status).toBe(400);
	expect((await call(`${path}/${crypto.randomUUID()}/replies`, { method: "POST", body: JSON.stringify({ body: "reply" }) })).status).toBe(404);
	expect((await call(`${path}/not-a-uuid/replies`, { method: "POST", body: JSON.stringify({ body: "reply" }) })).status).toBe(404);
	expect((await call(path, { method: "DELETE" })).status).toBe(405);
});
