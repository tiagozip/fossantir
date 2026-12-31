import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_phono2");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "Bob", password: "bob password 1" });
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
	const category = await (await call(adminCookie, "POST", "/multipass/api/authz/markings/categories/v2", { displayName: "Sens" })).json();
	const marking = await (
		await call(adminCookie, "POST", `/multipass/api/authz/markings/categories/${category.category.id}/markings/v2`, {
			displayName: "Secret",
			principalIdsToGrant: [],
		})
	).json();
	markingId = marking.marking.id;
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqphono2" })).json();
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${dataset.rid}/rows`, [
		{ id: "1", covert_field: "TOPSECRET-PHONO" },
	]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${dataset.rid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("phonograph2 reads of a marked dataset's object type are refused", async () => {
	const list = await call(bobCookie, "GET", "/phonograph2/api/objects/types/zqphono2/objects");
	const listText = await list.text();
	expect(listText).not.toContain("TOPSECRET-PHONO");
	const one = await call(bobCookie, "GET", "/phonograph2/api/objects/types/zqphono2/objects/1");
	const oneText = await one.text();
	expect(oneText).not.toContain("TOPSECRET-PHONO");
	const props = await call(bobCookie, "GET", "/phonograph2/api/objects/types/zqphono2/objects/1/properties");
	expect(await props.text()).not.toContain("TOPSECRET-PHONO");
	const rid = "ri.phonograph2-objects.main.object.zqphono2.1";
	for (const [method, path, body] of [
		["GET", "/phonograph2/api/objects/types"],
		["GET", "/phonograph2/api/objects/types/zqphono2"],
		["GET", "/phonograph2/api/objects/storage/load/objectTypes/zqphono2"],
		["POST", "/phonograph2/api/objects/load", { objectIdentifiers: [{ objectTypeId: "zqphono2", primaryKeyValues: { id: "1" } }] }],
		["POST", "/phonograph2/api/objects/storage/load/objectsByLocator", { objectTypeId: "zqphono2", primaryKeyValues: { id: "1" } }],
		["POST", "/phonograph2/api/objects/storage/load/objectsByLocators", [{ objectTypeId: "zqphono2", primaryKeyValues: { id: "1" } }]],
		["POST", "/phonograph2/api/objects/search", { query: "TOPSECRET" }],
		["GET", "/phonograph2/api/objects/search?q=TOPSECRET"],
		["POST", "/phonograph2/api/objects/storage/load/objects", { objectRids: [rid] }],
	] as [string, string, unknown?][]) {
		const text = await (await call(bobCookie, method, path, body)).text();
		expect([path, text.includes("TOPSECRET-PHONO") || text.includes("covert_field")]).toEqual([path, false]);
	}
});

test("entity resolution hides marked object types and their records", async () => {
	const types = await (await call(bobCookie, "GET", "/fossantir/api/entity-resolution/object-types")).json();
	expect(types.some((t: { id: string }) => t.id === "zqphono2")).toBe(false);
	const candidates = await call(bobCookie, "POST", "/fossantir/api/entity-resolution/candidates", { objectTypes: ["zqphono2"] });
	expect(candidates.status).toBe(404);
});

test("a marking holder still reads phonograph2 objects", async () => {
	const me = await (await call(bobCookie, "GET", "/multipass/api/me")).json();
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [me.id], principalIdsToRevoke: [] },
	]);
	const list = await call(bobCookie, "GET", "/phonograph2/api/objects/types/zqphono2/objects");
	expect(await list.text()).toContain("TOPSECRET-PHONO");
});
