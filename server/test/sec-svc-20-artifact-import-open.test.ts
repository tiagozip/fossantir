import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 }));
};

test("without organizations another user still cannot touch an import they did not create", async () => {
	await loadServices();
	const alice = as(await createUser({ username: `sec20-ai2-alice-${suffix}`, isAdmin: false }));
	const stranger = as(await createUser({ username: `sec20-ai-stranger-${suffix}`, isAdmin: false }));
	const namespace = `remote-namespace-${suffix}`;
	const created = await call(alice, "PUT", "/artifact-import/create", { foundryNamespaceRid: namespace, gothamNamespaceRid: "remote" });
	const rid = (await created.json()).artifactImportRid as string;
	expect((await call(stranger, "GET", `/artifact-import/${rid}`)).status).toBe(404);
	expect((await call(stranger, "PUT", `/artifact-import/${rid}/pause`)).status).toBe(404);
	expect((await call(stranger, "DELETE", `/artifact-import/${rid}`)).status).toBe(404);
	expect(await (await call(stranger, "GET", `/artifact-import/${namespace}/all`)).json()).toEqual([]);
	const mine = await (await call(alice, "GET", `/artifact-import/${namespace}/all`)).json();
	expect(mine.map((entry: { artifactImportRid: string }) => entry.artifactImportRid)).toEqual([rid]);
	expect((await (await call(alice, "GET", `/artifact-import/${rid}`)).json()).status).toBe("ENABLED");
	expect((await call(alice, "DELETE", `/artifact-import/${rid}`)).status).toBe(200);
});
