import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const asUser = (id: string) => ({ ...fallbackUser, id, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] });
const owner = asUser(`owner-${crypto.randomUUID()}`);
const attacker = asUser(`attacker-${crypto.randomUUID()}`);

const call = async (user: ReturnType<typeof asUser> | undefined, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const run = async () => {
		const response = await dispatch(
			new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }),
			url,
			url.pathname,
		);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return { status: response.status, body: response.status === 204 ? undefined : await response.json() };
	};
	return user ? userContext.run(user, run) : run();
};

const semantic = "/language-model-service/api/semantics/v1";

test("another user cannot overwrite or delete documents of a shared semantic index they do not own", async () => {
	const rid = `ri.language-model-service.main.semantic-index.${crypto.randomUUID()}`;
	expect((await call(owner, "PUT", `${semantic}/indexes/${rid}`, { name: "kb" })).status).toBe(200);
	const seeded = await call(owner, "POST", `${semantic}/indexes/${rid}/documents/update`, { documents: [{ documentId: "a", text: "original", metadata: {} }] });
	expect(seeded.status).toBe(200);
	const poison = await call(attacker, "POST", `${semantic}/indexes/${rid}/documents/update`, { documents: [{ documentId: "a", text: "poisoned", metadata: {} }], deletedDocuments: [] });
	expect(poison.status).toBe(403);
	const wipe = await call(attacker, "DELETE", `${semantic}/indexes/${rid}`);
	expect(wipe.status).toBe(403);
	const read = await call(owner, "POST", `${semantic}/indexes/${rid}/documents/get`, { documents: ["a"] });
	expect(read.body.documents[0].text).toBe("original");
});

const catalog = "/time-series-catalog/api/catalog/series";

test("another user cannot overwrite, delete or add locators to a series they did not create", async () => {
	const id = `series-${crypto.randomUUID()}`;
	expect((await call(owner, "PUT", `${catalog}/${id}`, { name: "mine" })).status).toBe(200);
	expect((await call(attacker, "PUT", `${catalog}/${id}`, { name: "hijacked" })).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/batch-upsert`, { [id]: { name: "hijacked" } })).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/batch-delete`, [id])).status).toBe(403);
	expect((await call(attacker, "PUT", `${catalog}/${id}/data-locators`, { dataset: "x" })).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/data-locators/batch-put`, { [id]: { dataset: "x" } })).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/data-locators/batch-delete`, [id])).status).toBe(403);
	const still = await call(owner, "GET", `${catalog}/${id}`);
	expect(still.body.name).toBe("mine");
	expect((await call(owner, "PUT", `${catalog}/${id}`, { name: "renamed" })).status).toBe(200);
});

test("another user cannot replace or delete a derived series they did not create", async () => {
	const derivedSeriesId = `ri.time-series-catalog.main.derived-series.${crypto.randomUUID()}`;
	expect((await call(owner, "POST", `${catalog}/derived`, { derivedSeriesId, expression: "a+b" })).status).toBe(200);
	expect((await call(attacker, "POST", `${catalog}/derived`, { derivedSeriesId, expression: "evil" })).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/derived/batch`, [{ derivedSeriesId, expression: "evil" }])).status).toBe(403);
	expect((await call(attacker, "POST", `${catalog}/derived/batch-delete`, [derivedSeriesId])).status).toBe(403);
	expect((await call(owner, "GET", `${catalog}/derived/${derivedSeriesId}`)).body.expression).toBe("a+b");
});
