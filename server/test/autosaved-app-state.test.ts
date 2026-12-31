import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api${path}`);
	const response = await dispatch(new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(value),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("autosaved app state preserves each version and secure locator", async () => {
	const session = crypto.randomUUID();
	const path = `/autosaved/${session}/secret/0`;
	const state = { type: "search", search: { keywords: "builds" } };
	const saved = await call(path, state);
	expect(saved.status).toBe(200);
	expect((await saved.json()).locator).toEqual({ sessionId: session, secureStateId: "secret", version: 0 });
	const loaded = await call(`/autosaved/get/${session}/secret/0`, {});
	expect(loaded.status).toBe(200);
	const stored = (await loaded.json()).success.state;
	expect(stored.state).toEqual(state);
	expect(stored.locator).toEqual({ sessionId: session, secureStateId: "secret", version: 0 });
	expect(Number.isFinite(Date.parse(stored.metadata.createdAt))).toBe(true);
	expect(typeof stored.metadata.createdBy).toBe("string");
	await call(`/autosaved/${session}/secret/1`, { type: "search", search: { keywords: "datasets" } });
	expect((await (await call(`/autosaved/get/${session}/secret/1`, {})).json()).success.state.state.search.keywords).toBe("datasets");
	expect((await (await call(`/autosaved/get/${session}/secret/0`, {})).json()).success.state.state.search.keywords).toBe("builds");
	expect((await call(`/autosaved/get/${session}/other/0`, {})).status).toBe(404);
	const replacement = { type: "search", search: { keywords: "updated builds" } };
	expect((await call(`/autosaved/${session}/secret/0`, replacement)).status).toBe(200);
	expect((await (await call(`/autosaved/get/${session}/secret/0`, {})).json()).success.state.state).toEqual(replacement);
	expect((await (await call(`/autosaved/get/${session}/secret/1`, {})).json()).success.state.state.search.keywords).toBe("datasets");
	const invalid = await call(`/autosaved/${session}/secret/latest`, replacement);
	expect(invalid.status).toBe(400);
	expect((await call(`/autosaved/get/${session}/secret/-1`, {})).status).toBe(400);
	expect((await (await call(`/autosaved/get/${session}/secret/0`, {})).json()).success.state.state).toEqual(replacement);
});
