import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("posting shares updates the recipient's inbox and count only once", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	const other = { ...fallbackUser, id: crypto.randomUUID() };
	const another = { ...fallbackUser, id: crypto.randomUUID() };
	const count = async () => (await call("/compass/api/shares/new")).json();
	const before = await count();
	for (let i = 0; i < 2; i++) {
		expect((await call(`/compass/api/shares/${rid}`, "POST", { principalIds: [fallbackUser.id] })).status).toBe(204);
	}
	expect((await call(`/compass/api/shares/${rid}`, "POST", { principalIds: [other.id, another.id] })).status).toBe(204);
	expect((await call(`/compass/api/shares/${rid}`, "POST", { principalIds: "invalid" })).status).toBe(400);
	const rejectedRecipient = crypto.randomUUID();
	expect((await call(`/compass/api/shares/${rid}`, "POST", { principalIds: [rejectedRecipient, ""] })).status).toBe(400);
	expect(await pg`select key from kv where namespace = ${`compass-shares:${rejectedRecipient}`}`).toHaveLength(0);
	expect((await call("/compass/api/shares/ri.compass.main.folder.missing", "POST", { principalIds: [rejectedRecipient] })).status).toBe(404);
	const inbox = await (await call("/compass/api/shares")).json();
	expect(inbox.resources.filter((r: { rid: string }) => r.rid === rid)).toEqual([
		expect.objectContaining({ rid, name: "Demo Project" }),
	]);
	expect(await count()).toBe(Math.max(before, 1));
	const rows = await pg`select key, value from kv where namespace = ${`compass-shares:${other.id}`}`;
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({ key: rid, value: { shared: true } });
	const anotherRows = await pg`select key from kv where namespace = ${`compass-shares:${another.id}`}`;
	expect(anotherRows).toEqual([{ key: rid }]);
	await userContext.run(other, async () => {
		expect(await count()).toBe(1);
		expect((await (await call("/compass/api/shares")).json()).resources).toEqual([
			expect.objectContaining({ rid, name: "Demo Project" }),
		]);
	});
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID() }, async () => {
		expect(await count()).toBe(0);
		expect((await (await call("/compass/api/shares")).json()).resources).toEqual([]);
	});
});
