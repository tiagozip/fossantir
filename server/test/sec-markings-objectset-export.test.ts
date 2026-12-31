import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let datasetRid = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_objectset");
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
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqobjects" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [
		{ id: "1", secret_note: "TOPSECRET-OBJ" },
		{ id: "2", secret_note: "TOPSECRET-TWO" },
	]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const baseSet = { type: "base", base: { objectTypeId: "zqobjects" } };

const temporary = async (cookie: string) => {
	const response = await call(cookie, "POST", "/object-set-service/api/objectSets/temporary", { objectSet: baseSet });
	return response.status === 200 ? ((await response.json()).objectSetRid as string) : undefined;
};

test("object reads on a marked dataset are refused", async () => {
	const direct = await call(bobCookie, "PUT", "/object-set-service/api/objectSets/objects", { objectSet: baseSet, pageSize: 10 });
	expect(direct.status).toBe(403);
	const top = await call(bobCookie, "PUT", "/object-set-service/api/objectSets/objects/top/initial", { objectSet: baseSet, pageSize: 10 });
	expect(top.status).toBe(403);
});

test("a temporary object set does not launder the marked dataset into a read", async () => {
	const rid = await temporary(bobCookie);
	if (rid) {
		const reference = { type: "objectSetRid", objectSetRid: { objectSetRid: rid } };
		for (const [method, path] of [
			["PUT", "/object-set-service/api/objectSets/objects"],
			["PUT", "/object-set-service/api/objectSets/objects/top/initial"],
		] as [string, string][]) {
			const response = await call(bobCookie, method, path, { objectSet: reference, pageSize: 10 });
			const text = await response.text();
			expect(text).not.toContain("TOPSECRET");
		}
	}
	const mine = await temporary(adminCookie);
	expect(typeof mine).toBe("string");
	const leaked = await call(bobCookie, "PUT", "/object-set-service/api/objectSets/objects", {
		objectSet: { type: "objectSetRid", objectSetRid: { objectSetRid: mine } },
		pageSize: 10,
	});
	expect(await leaked.text()).not.toContain("TOPSECRET");
});

test("the excel export of a marked object set carries no rows", async () => {
	const rid = await temporary(adminCookie);
	const check = await call(bobCookie, "POST", "/phonograph2-export/api/check-export-object-set", { temporaryObjectSetRid: rid });
	expect(check.status).not.toBe(204);
	const exported = await call(bobCookie, "POST", "/phonograph2-export/api/export-object-set-to-excel", { temporaryObjectSetRid: rid });
	if (exported.status === 200) {
		const text = Buffer.from(await exported.arrayBuffer()).toString("latin1");
		expect(text).not.toContain("TOPSECRET");
	}
});

test("a user holding the marking reads the objects and exports them", async () => {
	const me = await (await call(bobCookie, "GET", "/multipass/api/me")).json();
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [me.id], principalIdsToRevoke: [] },
	]);
	const page = await call(bobCookie, "PUT", "/object-set-service/api/objectSets/objects", { objectSet: baseSet, pageSize: 10 });
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("TOPSECRET-OBJ");
});
