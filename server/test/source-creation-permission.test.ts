import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { addMember, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type SourceCreators, setSourceCreationSettings, sourceCreationSettings } from "../lib/source-creation-settings";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const admin: CurrentUser = { id: crypto.randomUUID(), username: `src-admin-${suffix}`, displayName: "admin", email: "", isAdmin: true };
let member: CurrentUser;
let outsider: CurrentUser;
let groupId: string;
let original: Awaited<ReturnType<typeof sourceCreationSettings>>;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const call = (user: CurrentUser, method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("", { status: 599 }));
};

const flag = async (user: CurrentUser) => {
	const response = await call(user, "POST", "/graphql-gateway/api/bulk", {
		requests: [{ hash: "h1", name: "Op", variables: {} }],
		operations: { h1: "query Op { globalPermissions { canCreateMagritteSourceV2 _id } }" },
	});
	expect(response.status).toBe(200);
	const match = (await response.text()).match(/"canCreateMagritteSourceV2":(true|false)/);
	if (!match) throw new Error("canCreateMagritteSourceV2 missing from the response");
	return match[1] === "true";
};

const createAttempts = (user: CurrentUser) => [
	() => call(user, "POST", "/magritte-coordinator/api/sources", { name: `s-${suffix}`, source: { type: "inline-rows" } }),
	() => call(user, "POST", "/magritte-coordinator/api/source-store/source/v3", { name: `s-${suffix}`, source: { type: "inline-rows" } }),
	() => call(user, "POST", "/magritte-coordinator/api/source-store/source/v2", { name: `s-${suffix}`, source: { type: "inline-rows" } }),
	() => call(user, "PUT", "/ai-fde/api/data-connections/source", { name: `s-${suffix}`, sourceType: "inline-rows" }),
];

const mode = (creators: SourceCreators) => setSourceCreationSettings(creators, creators === "groups" ? [groupId] : []);

beforeAll(async () => {
	original = await sourceCreationSettings();
	member = as(await createUser({ username: `src-member-${suffix}`, isAdmin: false }));
	outsider = as(await createUser({ username: `src-outsider-${suffix}`, isAdmin: false }));
	groupId = (await createGroup(`source-creators-${suffix}`)).id;
	await addMember(groupId, member.id);
	await loadServices();
});

afterAll(async () => {
	await setSourceCreationSettings(original.creators, original.groupIds);
});

describe("canCreateMagritteSourceV2", () => {
	test("everyone is the default", async () => {
		await setSourceCreationSettings("everyone", []);
		expect((await sourceCreationSettings()).creators).toBe("everyone");
	});

	const expected: Record<SourceCreators, [string, boolean][]> = {
		everyone: [["admin", true], ["member", true], ["outsider", true]],
		admins: [["admin", true], ["member", false], ["outsider", false]],
		groups: [["admin", true], ["member", true], ["outsider", false]],
	};
	for (const [creators, cases] of Object.entries(expected) as [SourceCreators, [string, boolean][]][])
		for (const [who, allowed] of cases)
			test(`${creators}: ${who} gets ${allowed}`, async () => {
				await mode(creators);
				const user = who === "admin" ? admin : who === "member" ? member : outsider;
				expect(await flag(user)).toBe(allowed);
			});
});

describe("the server refuses source creation the setting does not allow", () => {
	test("admins only: a normal user is refused on every create endpoint", async () => {
		await mode("admins");
		for (const attempt of createAttempts(outsider)) expect((await attempt()).status).toBe(403);
	});

	test("groups: a user outside the chosen groups is refused and a member is not", async () => {
		await mode("groups");
		for (const attempt of createAttempts(outsider)) expect((await attempt()).status).toBe(403);
		for (const attempt of createAttempts(member)) expect((await attempt()).status).toBe(200);
	});

	test("admins can always create", async () => {
		await mode("admins");
		for (const attempt of createAttempts(admin)) expect((await attempt()).status).toBe(200);
	});

	test("everyone: a normal user can create", async () => {
		await mode("everyone");
		for (const attempt of createAttempts(outsider)) expect((await attempt()).status).toBe(200);
	});

	test("only admins can change the setting", async () => {
		const denied = await call(outsider, "PUT", "/fossantir/api/admin/source-creation", { creators: "everyone" });
		expect(denied.status).toBe(403);
		const bad = await call(admin, "PUT", "/fossantir/api/admin/source-creation", { creators: "nobody" });
		expect(bad.status).toBe(400);
		const ok = await call(admin, "PUT", "/fossantir/api/admin/source-creation", { creators: "groups", groupIds: [groupId] });
		expect(await ok.json()).toEqual({ creators: "groups", groupIds: [groupId] });
	});
});
