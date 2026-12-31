import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const path = "/code-assist-proxy/api/external-transforms-preview-config/setup-external-transform";
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin });

const call = (user: CurrentUser, method: string, data?: unknown, delegate?: string) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const headers: Record<string, string> = { "content-type": "application/json" };
		if (delegate) headers["On-Behalf-Of"] = delegate;
		const response = await dispatch(new Request(url, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
		if (!response) throw new Error("unhandled");
		return response;
	});

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `etc-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `etc-mallory-${suffix}`, isAdmin: false }));
});

test("a user cannot delete another user's setup through On-Behalf-Of", async () => {
	const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	expect((await call(alice, "POST", { repositoryRid: rid })).status).toBe(200);
	const attack = await call(mallory, "DELETE", undefined, alice.id);
	expect(attack.status).toBe(403);
	const forged = await call(mallory, "POST", { repositoryRid: `ri.stemma.main.repository.${crypto.randomUUID()}` }, alice.id);
	expect(forged.status).toBe(403);
	const own = await call(alice, "DELETE", undefined, alice.id);
	expect((await own.json()).removedRepositoryRids).toContain(rid);
});
