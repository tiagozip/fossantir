import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.config-${suffix}`;
const dataset = `ri.foundry.main.dataset.config-${suffix}`;
const listener = "/foundry-inference/api/inference-event-listener";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let stranger: CurrentUser;
let admin: CurrentUser;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	[owner, viewer, stranger] = await Promise.all(["config-owner", "config-viewer", "config-stranger"].map((name) => newUser(name)));
	admin = await newUser("config-admin", true);
	const at = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	resources.push({ rid: dataset, name: dataset, type: "dataset", parent: project, createdBy: owner.id, createdAt: at, updatedAt: at });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	state.roleGrants[dataset] = [owner, viewer, stranger].map(({ id }) => ({ role: id === owner.id ? "compass:manage" : "compass:view", principal: { type: "USER" as const, id } }));
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const make = async (configScope: { scopingEntityRid: string; configScopeType: string }) => {
	const response = await call(owner, "POST", `${listener}/autoInferenceConfig`, {
		configScope,
		configName: "recurring",
		isActive: true,
		resourceLogicalMatchers: [[{ matcherType: "INCLUDE", resourceMatcher: { type: "compassMatcher", compassMatcher: { resourceRid: dataset, datasetBranches: [] } } }]],
	});
	expect(response.status).toBe(200);
	return (await response.json()) as string;
};

const listed = async (user: CurrentUser, scope: object, configRid: string) => {
	const has = async (response: Response) => response.ok && ((await response.json()) as { configRid: string }[]).some((item) => item.configRid === configRid);
	return {
		scope: await has(await call(user, "POST", `${listener}/autoInferenceConfigsByScope`, scope)),
		applicable: await has(await call(user, "GET", `${listener}/getApplicableAutoInferenceConfigsForResource?resourceRid=${dataset}`)),
		one: (await call(user, "GET", `${listener}/autoInferenceConfig?configRid=${configRid}`)).status === 200,
	};
};
const visible = { scope: true, applicable: true, one: true };
const hidden = { scope: false, applicable: false, one: false };

test("a recurring scan of a project is listed only for people who can read the project", async () => {
	const scope = { scopingEntityRid: project, configScopeType: "PROJECT_SCOPED" };
	const configRid = await make(scope);
	for (const user of [owner, viewer, admin]) expect(await listed(user, scope, configRid)).toEqual(visible);
	expect(await listed(stranger, scope, configRid)).toEqual(hidden);
});

test("a recurring scan of an organization is listed and run only by its creator and admins", async () => {
	const scope = { scopingEntityRid: `ri.multipass..organization.${suffix}`, configScopeType: "ORGANIZATION_SCOPED" };
	const configRid = await make(scope);
	for (const user of [owner, admin]) expect(await listed(user, scope, configRid)).toEqual(visible);
	expect(await listed(stranger, scope, configRid)).toEqual(hidden);
	expect((await call(stranger, "POST", `${listener}/triggerQuery`, { configRid })).status).toBe(403);
	for (const user of [owner, admin]) expect((await call(user, "POST", `${listener}/triggerQuery`, { configRid })).status).toBe(200);
});

test("only people of an organization create scans, conditions and actions scoped to it", async () => {
	const member = await newUser("config-member");
	const organization = createOrganization(`config-${suffix}`).rid;
	setOrganizationMembers(organization, [member.id]);
	const scope = { scopingEntityRid: organization, configScopeType: "ORGANIZATION_SCOPED" };
	const elsewhere = { scopingEntityRid: `ri.multipass..organization.own-${suffix}`, configScopeType: "ORGANIZATION_SCOPED" };
	const attempt = async (user: CurrentUser) => {
		const own = await (await call(user, "POST", `${listener}/autoInferenceConfig`, { configScope: elsewhere, configName: "own" })).json();
		return [
			await call(user, "POST", `${listener}/autoInferenceConfig`, { configScope: scope, configName: "planted" }),
			await call(user, "PUT", `${listener}/autoInferenceConfig`, { configRid: own, configScope: scope, configName: "moved" }),
			await call(user, "POST", "/foundry-inference/api/dispatch-v2/runInferrerV8", { scopeRid: organization, triggerQuery: { matchConditionRids: [], inferenceActionRids: [], scanParameters: {} } }),
			await call(user, "POST", "/foundry-inference/api/match-condition/putMatchConditionForScope", { scope, matchConditionRequest: { type: "regexMatchCondition", regexMatchCondition: { matchConditionName: "any", columnNameRegex: ".*" } } }),
			await call(user, "POST", "/foundry-inference/api/inference-action/putInferenceActionForScope", { scope, inferenceActionRequest: { type: "applyMarkingsAction", applyMarkingsAction: { inferenceActionName: "mark", markingIds: [] } } }),
		].map(({ status }) => status);
	};
	const listed = async () => ((await (await call(admin, "POST", `${listener}/autoInferenceConfigsByScope`, scope)).json()) as unknown[]).length;
	expect(await attempt(stranger)).toEqual([403, 403, 403, 403, 403]);
	expect(await listed()).toBe(0);
	expect(await attempt(admin)).toEqual([200, 200, 200, 200, 200]);
	const created = await call(member, "POST", `${listener}/autoInferenceConfig`, { configScope: scope, configName: "ours" });
	expect(created.status).toBe(200);
	expect(await listed()).toBe(3);
});
