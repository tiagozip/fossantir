import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const as = (u: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin });
let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const res = await userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
	return { status: res.status, data: await res.json().catch(() => ({})) };
};

beforeAll(async () => {
	alice = as(await createUser({ username: `sv12x-alice-${suffix}`, isAdmin: false }));
	bob = as(await createUser({ username: `sv12x-bob-${suffix}`, isAdmin: false }));
	await loadServices();
});

afterAll(() => undefined);

for (const base of ["/documentation/api", "/aip-assist/api"]) {
	test(`custom documentation is private to its owner through ${base}`, async () => {
		const created = await call(alice, "POST", `${base}/documentation/create`, { name: `sv12-${suffix}`, owner: "someone-else" });
		const rid = created.data.documentationRid as string;
		expect(rid).toBeTruthy();
		expect((await call(alice, "PUT", `${base}/documentation/${rid}/document/plan`, { text: "alice launch codes" })).status).toBe(200);

		expect((await call(bob, "GET", `${base}/documentation/${rid}`)).status).not.toBe(200);
		const documents = await call(bob, "PUT", `${base}/documentation/${rid}/documents`, {});
		expect(JSON.stringify(documents.data)).not.toContain("launch codes");
		const search = await call(bob, "POST", `${base}/documentation/search-custom-docs`, { query: "launch" });
		expect(JSON.stringify(search.data)).not.toContain("launch codes");
		const list = await call(bob, "GET", `${base}/documentation/list`);
		expect(JSON.stringify(list.data)).not.toContain(rid);
		const status = await call(bob, "GET", `${base}/documentation/sync-status`);
		expect(JSON.stringify(status.data)).not.toContain(rid);

		expect((await call(bob, "PUT", `${base}/documentation/${rid}`, { name: "pwned" })).status).not.toBe(200);
		expect((await call(bob, "PUT", `${base}/documentation/${rid}/document/plan`, { text: "pwned" })).status).not.toBe(200);
		expect((await call(bob, "DELETE", `${base}/documentation/${rid}/document/plan`)).status).not.toBe(200);
		expect((await call(bob, "DELETE", `${base}/documentation/${rid}`)).status).not.toBe(200);

		const own = await call(alice, "GET", `${base}/documentation/${rid}`);
		expect(own.data.documentation.name).toBe(`sv12-${suffix}`);
		expect(own.data.documentation.ownerId).toBe(alice.id);
		const ownDocs = await call(alice, "PUT", `${base}/documentation/${rid}/documents`, {});
		expect(ownDocs.data.documents[0].text).toBe("alice launch codes");
		expect((await call(alice, "DELETE", `${base}/documentation/${rid}`)).status).toBe(200);
	});
}
