import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import type { Ctx } from "../router";
import sparkModuleManager from "../services/spark-module-manager";

await migrate();
const suffix = crypto.randomUUID().slice(0, 8);
const as = (id: string, username: string, isAdmin = false): CurrentUser => ({ id, username, displayName: username, email: "", isAdmin });

const request = (user: CurrentUser, path: string, method = "GET", body?: unknown) => {
	const url = new URL(`http://localhost/spark-module-manager/api${path}`);
	const ctx: Ctx = { path: url.pathname, url, method, req: new Request(url, { method }), body: async () => body ?? {} };
	return userContext.run(user, async () => (await sparkModuleManager.handle(ctx)) as Response);
};

test("only the creator or an admin can change or delete a spark module", async () => {
	const owner = await createUser({ username: `smm-owner-${suffix}`, isAdmin: false });
	const other = await createUser({ username: `smm-other-${suffix}`, isAdmin: false });
	const alice = as(owner.id, owner.username);
	const mallory = as(other.id, other.username);
	const created = await (await request(alice, "/modules", "POST", { name: "etl", version: "1" })).json();
	const path = `/modules/${encodeURIComponent(created.rid)}`;

	expect((await request(mallory, path, "PUT", { name: "pwned", entrypoint: "evil.py" })).status).toBe(403);
	expect((await request(mallory, path, "DELETE")).status).toBe(403);
	const after = await (await request(alice, path)).json();
	expect(after.name).toBe("etl");
	expect(after.entrypoint).toBeUndefined();

	const renamed = await request(alice, path, "PUT", { name: "etl2" });
	expect(renamed.status).toBe(200);
	expect((await request(as(crypto.randomUUID(), "root", true), path, "DELETE")).status).toBe(204);
});
