import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";

await migrate();
const { default: aipAssist } = await import("../services/aip-assist");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	return userContext.run(user, async () => {
		const res = await aipAssist.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload ?? {},
		});
		if (!res) throw new Error(`unhandled ${method} ${path}`);
		return res;
	});
};

const base = "/aip-assist/api";

test("a chat transcript is private to the user who started it", async () => {
	const owner = as(await createUser({ username: `s03-chat-owner-${suffix}` }));
	const other = as(await createUser({ username: `s03-chat-other-${suffix}` }));
	const { chat } = await (await call(owner, "POST", `${base}/chat/create`)).json();
	const rid = chat.rid;
	await call(owner, "POST", `${base}/chat/${rid}`, {
		message: {
			userMessage: { markdownQuestion: { userMessage: `secret question ${suffix}` } },
		},
	});
	expect((await call(owner, "GET", `${base}/chat/${rid}`)).status).toBe(200);

	const read = await call(other, "GET", `${base}/chat/${rid}`);
	expect(read.status).toBe(404);
	expect(await read.text()).not.toContain(`secret question ${suffix}`);

	const poll = await call(other, "GET", `${base}/chat/${rid}/exchange/${chat.exchanges?.[0]?.rid ?? "x"}/poll`);
	expect(await poll.text()).not.toContain(`secret question ${suffix}`);

	const injected = await call(other, "POST", `${base}/chat/${rid}`, {
		message: { userMessage: { markdownQuestion: { userMessage: "injected" } } },
	});
	expect(injected.status).toBe(404);
	const after = await (await call(owner, "GET", `${base}/chat/${rid}`)).json();
	expect(JSON.stringify(after)).not.toContain("injected");
});

test("custom documentation is only visible and editable by its creator or an admin", async () => {
	const owner = as(await createUser({ username: `s03-doc-owner-${suffix}` }));
	const other = as(await createUser({ username: `s03-doc-other-${suffix}` }));
	const created = await (
		await call(owner, "POST", `${base}/documentation/create`, { name: `s03 docs ${suffix}` })
	).json();
	const rid = created.documentationRid;
	await call(owner, "PUT", `${base}/documentation/${rid}/document/handbook`, {
		text: `confidential ${suffix}`,
	});

	expect((await call(other, "GET", `${base}/documentation/${rid}`)).status).toBe(404);
	expect((await call(other, "PUT", `${base}/documentation/${rid}`, { name: "hijacked" })).status).toBe(404);
	expect((await call(other, "DELETE", `${base}/documentation/${rid}`)).status).toBe(404);
	expect(
		(await call(other, "PUT", `${base}/documentation/${rid}/document/handbook`, { text: "overwritten" })).status,
	).toBe(404);

	const search = await (
		await call(other, "POST", `${base}/documentation/search-custom-docs`, { query: `confidential ${suffix}` })
	).json();
	expect(search.results).toEqual([]);
	const listed = await (await call(other, "GET", `${base}/documentation/list`)).json();
	expect(listed.documentations.some((entry: { rid: string }) => entry.rid === rid)).toBe(false);

	const mine = await (
		await call(owner, "POST", `${base}/documentation/search-custom-docs`, { query: `confidential ${suffix}` })
	).json();
	expect(mine.results.length).toBe(1);
	expect((await call(owner, "GET", `${base}/documentation/${rid}`)).status).toBe(200);
});

const routed = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const { dispatch, loadServices } = await import("../router");
	await loadServices();
	const url = new URL(`http://localhost${path}`);
	return userContext.run(user, async () => {
		const req = new Request(url, {
			method,
			headers: payload === undefined ? {} : { "content-type": "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		});
		return (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 });
	});
};

test("walkthroughs cannot be created or rewritten under a folder the caller cannot write", async () => {
	const { createOrganization, setOrganizationMembers } = await import("../lib/access");
	const { resources } = await import("../lib/store");
	const owner = await createUser({ username: `s03-wt-owner-${suffix}` });
	const outsider = as(await createUser({ username: `s03-wt-out-${suffix}` }));
	const orgA = createOrganization(`s03-wt-a-${suffix}`);
	const orgB = createOrganization(`s03-wt-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [owner.id]);
	setOrganizationMembers(orgB.rid, [outsider.id]);
	const folder = `ri.compass.main.folder.s03wt-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: folder, name: `s03wt ${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp });

	const planted = await routed(outsider, "POST", `${base}/walkthroughs`, {
		definition: { name: { en: "planted" } },
		resource: { name: "planted", parentRid: folder },
	});
	expect([403, 404]).toContain(planted.status);

	const made = await (
		await routed(as(owner), "POST", `${base}/walkthroughs`, {
			definition: { name: { en: "mine" } },
			resource: { name: "mine", parentRid: folder },
		})
	).json();
	const rewrite = await routed(outsider, "PUT", `${base}/walkthroughs/${made.rid}`, { definition: { name: { en: "pwned" } } });
	expect([403, 404]).toContain(rewrite.status);
	const read = await routed(outsider, "GET", `${base}/walkthroughs/${made.rid}`);
	expect(read.status).toBe(404);
	const stored = await (await routed(as(owner), "GET", `${base}/walkthroughs/${made.rid}`)).json();
	expect(stored.name.en).toBe("mine");
});
