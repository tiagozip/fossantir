import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const member = (name: string) => ({
	id: crypto.randomUUID(),
	username: name,
	displayName: name,
	email: "",
	isAdmin: false,
	roles: [],
});
const alice = member("marble-alice");
const mallory = member("marble-mallory");

const call = (user: typeof alice, method: string, path: string, body?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost/ai-fde/api/layers/v1${path}`);
		const response = await dispatch(
			new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }),
			url,
			url.pathname,
		);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

test("marble layers can only be changed by their creator or an admin", async () => {
	const created = await call(alice, "POST", "/create", { metadata: { layerMinimumZoom: 1, layerMaximumZoom: 9 } });
	expect(created.status).toBe(200);
	const rid = (await created.json()).layerRid as string;
	const path = `/${encodeURIComponent(rid)}`;
	expect((await call(mallory, "POST", `${path}/update`, { metadata: { layerMaximumZoom: 3 } })).status).toBe(403);
	expect((await call(mallory, "POST", `${path}/register-sync`)).status).toBe(403);
	expect((await call(mallory, "DELETE", `${path}/delete`)).status).toBe(403);
	const read = await call(mallory, "GET", path);
	expect(read.status).toBe(200);
	const layer = await read.json();
	expect(layer.metadata.layerMaximumZoom).toBe(9);
	expect(layer.createdBy).toBeUndefined();
	expect((await call(alice, "POST", `${path}/update`, { metadata: { layerMaximumZoom: 8 } })).status).toBe(204);
	expect((await call(fallbackUser, "DELETE", `${path}/delete`)).status).toBe(204);
	expect((await call(alice, "GET", path)).status).toBe(404);
});
