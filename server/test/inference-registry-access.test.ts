import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.registry-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let stranger: CurrentUser;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	[owner, viewer, stranger] = await Promise.all(["registry-owner", "registry-viewer", "registry-stranger"].map((name) => newUser(name)));
	const at = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const kinds = [
	{
		noun: "MatchCondition",
		key: "matchCondition",
		route: "match-condition",
		request: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "ssn", columnNameRegex: "ssn" } },
	},
	{
		noun: "InferenceAction",
		key: "inferenceAction",
		route: "inference-action",
		request: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark", markingIds: [] } },
	},
];

describe.each(kinds)("$noun registry", ({ noun, key, route, request }) => {
	const base = `/foundry-inference/api/${route}`;
	const put = async (user: CurrentUser, scopingEntityRid: string) => {
		const response = await call(user, "POST", `${base}/put${noun}ForScope`, { scope: { scopingEntityRid, configScopeType: "NAMESPACE_SCOPED" }, [`${key}Request`]: request });
		expect(response.status).toBe(200);
		return (await response.json())[`${key}Rid`] as string;
	};
	const read = async (user: CurrentUser, rid: string) => {
		const one = await (await call(user, "POST", `${base}/get${noun}s`, { [`${key}Rids`]: [rid] })).json();
		const all = await (await call(user, "GET", `${base}/getAll${noun}s`)).json();
		return { one: one[`${key}s`].length, listed: JSON.stringify(all).includes(rid) };
	};

	test("entries follow the access of the scope they belong to", async () => {
		const rid = await put(owner, project);
		expect(await read(viewer, rid)).toEqual({ one: 1, listed: true });
		expect(await read(stranger, rid)).toEqual({ one: 0, listed: false });
		for (const user of [viewer, stranger]) {
			const refused = await (await call(user, "POST", `${base}/delete${noun}sByRids`, { [`${key}Rids`]: [rid] })).json();
			expect(refused[`deleted${noun}s`]).toEqual([]);
			expect(refused[`undeletable${noun}s`][rid]?.type).toBe("permissionDenied");
			expect((await call(user, "POST", `${base}/update${noun}`, { [`${key}Rid`]: rid, [`updated${noun}`]: request })).status).toBe(403);
		}
		expect(await read(owner, rid)).toEqual({ one: 1, listed: true });
		const removed = await (await call(owner, "POST", `${base}/delete${noun}sByRids`, { [`${key}Rids`]: [rid] })).json();
		expect(removed[`deleted${noun}s`]).toEqual([rid]);
	});

	test("an entry in a shared scope is removed only by its creator", async () => {
		const scope = { scopingEntityRid: `shared-${suffix}`, configScopeType: "NAMESPACE_SCOPED" };
		const rid = await put(owner, scope.scopingEntityRid);
		const refused = await (await call(stranger, "POST", `${base}/delete${noun}sForScope`, { scope })).json();
		expect(refused[`undeletable${noun}s`][rid]?.type).toBe("permissionDenied");
		expect((await read(owner, rid)).one).toBe(1);
		const removed = await (await call(owner, "POST", `${base}/delete${noun}sForScope`, { scope })).json();
		expect(removed[`deleted${noun}s`]).toEqual([rid]);
	});

	test("an entry in a scope that is not a stored resource is read only by its creator and admins", async () => {
		const scope = { scopingEntityRid: `unstored-${suffix}`, configScopeType: "NAMESPACE_SCOPED" };
		const rid = await put(owner, scope.scopingEntityRid);
		const admin = await newUser("registry-admin", true);
		const scoped = async (user: CurrentUser) => (await (await call(user, "POST", `${base}/get${noun}sForScope`, { scope })).json())[`${key}s`].length;
		for (const user of [owner, admin]) {
			expect(await read(user, rid)).toEqual({ one: 1, listed: true });
			expect(await scoped(user)).toBe(1);
		}
		expect(await read(stranger, rid)).toEqual({ one: 0, listed: false });
		expect(await scoped(stranger)).toBe(0);
	});
});
