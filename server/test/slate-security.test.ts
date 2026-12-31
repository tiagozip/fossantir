import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const owner: CurrentUser = {
	id: crypto.randomUUID(),
	username: "slate-owner",
	displayName: "Owner",
	email: "owner@example.com",
	isAdmin: false,
};

const attacker: CurrentUser = {
	id: crypto.randomUUID(),
	username: "slate-attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(user, () => dispatch(req, url, url.pathname));
	return { status: result?.status ?? 0, json: await result?.json().catch(() => undefined) };
};

const createDocument = async (user: CurrentUser, name: string) => {
	const created = await call(user, "POST", "/slate/api/documents", {
		name,
		permalink: `${name}-${crypto.randomUUID()}`,
		model: { variables: { secret: "owner only" } },
	});
	expect(created.status).toBe(200);
	return created.json as { rid: string; locator: string };
};

test("another user cannot read a private slate document by its locator", async () => {
	const doc = await createDocument(owner, "private-read");
	const read = await call(attacker, "GET", `/slate/api/documents/${doc.locator}`);
	expect(read.status).toBe(404);
	const byRid = await call(attacker, "GET", `/slate/api/documents/${doc.rid}`);
	expect(byRid.status).toBe(404);
	const mine = await call(owner, "GET", `/slate/api/documents/${doc.locator}`);
	expect(mine.status).toBe(200);
	expect(mine.json.model.variables.secret).toBe("owner only");
});

test("another user cannot overwrite a private slate document", async () => {
	const doc = await createDocument(owner, "private-write");
	const update = await call(attacker, "PUT", `/slate/api/documents/${doc.locator}`, {
		name: "hijacked",
		model: { variables: { secret: "attacker" } },
	});
	expect(update.status).toBe(404);
	const mine = await call(owner, "GET", `/slate/api/documents/${doc.locator}`);
	expect(mine.json.name).toBe("private-write");
	expect(mine.json.model.variables.secret).toBe("owner only");
});

test("another user cannot delete a private slate document", async () => {
	const doc = await createDocument(owner, "private-delete");
	const removed = await call(attacker, "DELETE", `/slate/api/documents/${doc.locator}`);
	expect(removed.status).toBe(404);
	expect((await call(owner, "GET", `/slate/api/documents/${doc.locator}`)).status).toBe(200);
});

test("the document listing hides other users' private documents", async () => {
	const doc = await createDocument(owner, "private-list");
	for (const path of ["/slate/api/documents", "/slate/api/v2", "/slate/api/documents/search"]) {
		const listed = await call(attacker, "GET", path);
		expect(JSON.stringify(listed.json)).not.toContain(doc.rid);
	}
	const mine = await call(owner, "GET", "/slate/api/documents");
	expect(JSON.stringify(mine.json)).toContain(doc.rid);
});

test("a document shared with the organization is readable by other signed-in users", async () => {
	const created = await call(owner, "POST", "/slate/api/documents", {
		name: "shared",
		permalink: `shared-${crypto.randomUUID()}`,
		documentVisibility: "ORGANIZATION",
	});
	const doc = created.json as { locator: string };
	expect((await call(attacker, "GET", `/slate/api/documents/${doc.locator}`)).status).toBe(200);
	expect((await call(attacker, "PUT", `/slate/api/documents/${doc.locator}`, { name: "nope" })).status).toBe(403);
});

test("an admin keeps full access to every slate document", async () => {
	const doc = await createDocument(owner, "admin-access");
	expect((await call(fallbackUser, "GET", `/slate/api/documents/${doc.locator}`)).status).toBe(200);
	expect((await call(fallbackUser, "DELETE", `/slate/api/documents/${doc.locator}`)).status).toBe(200);
});

test("application user storage is private to each user", async () => {
	const docId = `storage-${crypto.randomUUID()}`;
	const put = await call(owner, "PUT", `/slate/api/application-user-storage/${docId}`, { favoritePageIds: ["owner-page"] });
	expect(put.status).toBe(200);
	const seen = await call(attacker, "GET", `/slate/api/application-user-storage/${docId}`);
	expect(JSON.stringify(seen.json)).not.toContain("owner-page");
	await call(attacker, "PUT", `/slate/api/application-user-storage/${docId}`, { favoritePageIds: ["attacker-page"] });
	const mine = await call(owner, "GET", `/slate/api/application-user-storage/${docId}`);
	expect(mine.json.favoritePageIds).toEqual(["owner-page"]);
});

test("an ordinary user cannot rewrite the shared custom resources", async () => {
	const name = `style-${crypto.randomUUID()}.css`;
	const put = await call(attacker, "PUT", `/slate/api/custom-resources/${name}?version=0`);
	expect(put.status).toBe(403);
	const current = await call(fallbackUser, "GET", `/slate/api/custom-resources/${name}`);
	expect(current.status).toBe(200);
	const adminPut = await call(fallbackUser, "PUT", `/slate/api/custom-resources/${name}?version=0`);
	expect(adminPut.status).toBe(200);
});

test("an ordinary user cannot change data source permissions", async () => {
	const name = `source-${crypto.randomUUID()}`;
	const patch = await call(attacker, "POST", `/slate/api/data-sources/${name}/patch`, [
		{ patchOperation: "ADD", roleGrant: { role: "owner", principal: { type: "USER", id: attacker.id } } },
	]);
	expect(patch.status).toBe(403);
	const read = await call(owner, "GET", `/slate/api/data-sources/${name}/permission`);
	expect(JSON.stringify(read.json)).not.toContain(attacker.id);
});
