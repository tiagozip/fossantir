import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let mallory: CurrentUser;
let admin: CurrentUser;

const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `sbs-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `sbs-mallory-${suffix}`, isAdmin: false }));
	admin = as(await createUser({ username: `sbs-admin-${suffix}`, isAdmin: true }), true);
});

test("pending block set versions and products belong to their creator", async () => {
	const market = `ri.marketplace.main.marketplace.sbs-${suffix}`;
	const created = await (await call(alice, "POST", `/block-sets/v2/${market}/version`, { metadata: { label: "private draft" } })).json();
	const id = created.blockSetVersionId;
	const product = created.blockSetId;
	expect((await call(alice, "PUT", `/block-sets/v2/pending/version/${id}/specs`, { blocks: { a: { kind: "dataset" } } })).status).toBe(200);

	const listed = await (await call(mallory, "GET", `/block-sets/v2/pending/list?marketplaceRid=${market}`)).json();
	expect(listed.values.map((v: { blockSetVersionId: string }) => v.blockSetVersionId)).not.toContain(id);
	expect((await call(mallory, "GET", `/block-sets/v2/pending/version/${id}/metadata`)).status).toBe(404);
	expect((await call(mallory, "GET", `/block-sets/${market}/version/${id}`)).status).toBe(404);
	expect((await call(mallory, "PUT", `/block-sets/v3/pending/version/${id}/metadata`, { label: "pwned" })).status).toBe(404);
	expect((await call(mallory, "POST", `/block-sets/${market}/version/${id}/abort`)).status).toBe(404);
	expect((await call(mallory, "POST", `/block-sets/v2/pending/version/${id}/finalize`, {})).status).toBe(404);
	const batch = await (await call(mallory, "POST", "/block-sets/v2/pending/version/metadata/batchGet", { blockSetVersionIds: [id] })).json();
	expect(batch.metadata).toEqual({});
	expect((await call(mallory, "POST", "/block-sets/v3/pending/versions/metadata/batchUpdate", { updates: { [id]: { label: "pwned" } } })).status).toBe(404);

	const own = await (await call(alice, "GET", `/block-sets/v2/pending/version/${id}/metadata`)).json();
	expect(own.metadata.label).toBe("private draft");
	expect((await call(alice, "POST", `/block-sets/v2/pending/version/${id}/finalize`, {})).status).toBe(200);

	expect((await call(mallory, "GET", `/block-sets/${market}/version/${id}`)).status).toBe(200);
	expect((await call(mallory, "PUT", `/block-sets/${product}/metadata`, { name: "defaced" })).status).toBe(403);
	expect((await call(mallory, "POST", `/block-sets/${product}/deprecate`)).status).toBe(403);
	expect((await call(mallory, "POST", `/block-sets/v2/${market}/version`, { blockSetId: product, metadata: { label: "hijack" } })).status).toBe(403);
	expect((await call(mallory, "GET", `/block-sets/${product}/metadata`)).status).toBe(200);

	expect((await call(alice, "PUT", `/block-sets/${product}/metadata`, { name: "mine" })).status).toBe(200);
	expect((await call(admin, "POST", `/block-sets/${product}/deprecate`)).status).toBe(200);
});
