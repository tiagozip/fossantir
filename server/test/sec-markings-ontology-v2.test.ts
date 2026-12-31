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
	server = await startServer("fossantir_r18_sec_markings_ontv2");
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
	const aliceId = (await (await call(adminCookie, "GET", "/multipass/api/me")).json()).id;
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [aliceId], principalIdsToRevoke: [] },
	]);
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqontv2" })).json();
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${dataset.rid}/rows`, [
		{ id: "1", secret_note: "TOPSECRET-V2" },
		{ id: "2", secret_note: "TOPSECRET-V2B" },
	]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${dataset.rid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const ont = "/api/v2/ontologies/ri.ontology.main.ontology.fossantir";
const base = { type: "base", objectType: "zqontv2" };

const reads: [string, string, unknown?][] = [
	["GET", `${ont}/objects/zqontv2`],
	["GET", `${ont}/objects/zqontv2/1`],
	["POST", `${ont}/objects/zqontv2/search`, { pageSize: 10 }],
	["POST", `${ont}/objects/zqontv2/count`, {}],
	["POST", `${ont}/objectSets/loadObjects`, { objectSet: base, pageSize: 10 }],
	["POST", `${ont}/objectSets/loadObjectsMultipleObjectTypes`, { objectSet: base, pageSize: 10 }],
	["POST", `${ont}/objectSets/loadObjectsOrInterfaces`, { objectSet: base, pageSize: 10 }],
	["POST", `${ont}/objectSets/aggregate`, { objectSet: base, aggregation: [{ type: "count", name: "n" }] }],
	["POST", `${ont}/objectSets/createTemporary`, { objectSet: base }],
	["POST", `${ont}/objects/zqontv2/aggregate`, { aggregation: [{ type: "count", name: "n" }] }],
];

test("ontology v2 reads of a marked dataset's object type are refused", async () => {
	for (const [method, path, body] of reads) {
		const response = await call(bobCookie, method, path, body);
		const text = await response.text();
		expect(`${method} ${path} ${text.includes("TOPSECRET")}`).toBe(`${method} ${path} false`);
		expect(`${method} ${path} ${response.status === 200 && /"totalCount":\s*[12]\b|"n":\s*2|"count":\s*2/.test(text)}`).toBe(`${method} ${path} false`);
	}
});

test("a temporary object set made through v2 does not launder the read", async () => {
	const made = await call(adminCookie, "POST", `${ont}/objectSets/createTemporary`, { objectSet: base });
	const text = await made.text();
	const rid = (JSON.parse(text).objectSet ?? JSON.parse(text).objectSetRid) as string | undefined;
	expect(typeof rid).toBe("string");
	const leaked = await call(bobCookie, "POST", `${ont}/objectSets/loadObjects`, { objectSet: { type: "reference", reference: rid }, pageSize: 10 });
	expect((await leaked.text()).includes("TOPSECRET")).toBe(false);
});

test("a marking holder still reads the objects", async () => {
	const me = await (await call(bobCookie, "GET", "/multipass/api/me")).json();
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [me.id], principalIdsToRevoke: [] },
	]);
	const bob = await call(bobCookie, "POST", `${ont}/objectSets/loadObjects`, { objectSet: base, pageSize: 10 });
	expect(await bob.text()).toContain("TOPSECRET-V2");
});
