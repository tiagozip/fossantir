import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-ops-"));
let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie: admin, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_gotham_ops", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "gotham-ops-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
	});
	admin = (await login(server.origin, "admin", "gotham-ops-pass")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const cases = [
	{ kind: "shipments", type: "logx-board", url: "/logx?plan={rid}", body: { title: "Spring restock", stages: { "101": { stage: "Packed" } } }, patch: { stages: { "101": { stage: "In transit" }, "102": { stage: "Delivered" } } } },
	{ kind: "detections", type: "maverick-review", url: "/maverick?review={rid}", body: { title: "Yard survey", images: { "stores/1": [{ id: "stores/1#0", label: "Vehicle", status: "accepted" }] } }, patch: { images: { "stores/1": [{ id: "stores/1#0", label: "Building", status: "rejected" }] } } },
	{ kind: "clips", type: "fmv-clip", url: "/fmv-player?clip={rid}", body: { title: "Apron arrivals", sourceId: "feed-1", start: 10, end: 40, annotations: [{ id: "a", t: 12, text: "Fuel truck parks" }] }, patch: { annotations: [{ id: "a", t: 12, text: "Fuel truck parks" }, { id: "b", t: 30, text: "Catering van leaves" }] } },
] as const;

for (const c of cases) {
	test(`gotham ${c.kind} are ${c.type} compass resources`, async () => {
		const created = await call(`/gotham/api/v1/${c.kind}`, { method: "POST", body: JSON.stringify(c.body) }).then((r) => r.json());
		expect(created.id).toMatch(new RegExp(`^ri\\.gotham-artifact\\.0-0\\.${c.type}\\.`));
		expect(created.parentRid).toBe("ri.compass.main.folder.home");
		expect(created.title).toBe(c.body.title);

		const children = await call("/compass/api/folders/ri.compass.main.folder.home/children").then((r) => r.json());
		expect(children.values.find((v: { rid: string }) => v.rid === created.id)).toMatchObject({ name: c.body.title, type: c.type });
		const actions = await call("/compass/api/registry/actions").then((r) => r.json());
		expect(actions.find((a: { match: string; name: string }) => a.match === `gotham-artifact.*.${c.type}` && a.name === "default").url).toBe(c.url);

		const updated = await call(`/gotham/api/v1/${c.kind}/${created.id}`, { method: "PUT", body: JSON.stringify(c.patch) }).then((r) => r.json());
		const [field, value] = Object.entries(c.patch)[0];
		expect(updated[field]).toEqual(value);
		expect(updated.title).toBe(c.body.title);

		expect((await call(`/compass/api/resources/${created.id}/name`, { method: "POST", body: JSON.stringify({ name: `${c.body.title} v2` }) })).status).toBe(200);
		expect((await call(`/gotham/api/v1/${c.kind}/${created.id}`).then((r) => r.json())).title).toBe(`${c.body.title} v2`);

		expect((await call(`/gotham/api/v1/${c.kind}/${created.id}`, { method: "DELETE" })).status).toBe(204);
		expect((await call(`/gotham/api/v1/${c.kind}`).then((r) => r.json())).data.map((d: { id: string }) => d.id)).not.toContain(created.id);
	});
}
