import { expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { EVERYONE_ID } from "../lib/authz";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/multipass";
import { call } from "./conjure-call";

test("organization scoped-session settings are persisted separately", async () => {
 const first = `/multipass/api/sessions/organization-management/${crypto.randomUUID()}`;
 const second = `/multipass/api/sessions/organization-management/${crypto.randomUUID()}`;
 expect(await (await call(service,"GET",first)).json()).toEqual({enabled:false});
 const settings = {enabled:true,unscopedAccessGroups:{allowGroups:["group-a"],denyGroups:[]},selectionStrategy:"ALWAYS_SHOW",groupScopingEligibility:{type:"onlyGroups",onlyGroups:{groupIds:["group-a"]}}};
 expect((await call(service,"PUT",first,settings)).status).toBe(204);
 expect(await (await call(service,"GET",first)).json()).toEqual(settings);
 expect(await (await call(service,"GET",second)).json()).toEqual({enabled:false});
 expect((await call(service,"PUT",first,{enabled:"yes"})).status).toBe(400);
 expect((await userContext.run({ ...fallbackUser, isAdmin: false }, () => call(service, "PUT", first, { enabled: false }))).status).toBe(403);
 expect(await (await call(service,"GET",first)).json()).toEqual(settings);
 expect((await call(service,"PUT",first,{enabled:false})).status).toBe(204);
 expect(await (await call(service,"GET",first)).json()).toEqual({enabled:false});
});

test("organization settings decide who may use an unscoped session", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const user = await createUser({ username: `scoped-${suffix}`, isAdmin: false });
	const organization = createOrganization(`scoped-${suffix}`).rid;
	setOrganizationMembers(organization, [user.id]);
	const path = `/multipass/api/sessions/organization-management/${organization}`;
	const selection = "/multipass/api/sessions/selection";
	const asMember = <T>(run: () => Promise<T>) =>
		userContext.run({ ...fallbackUser, id: user.id, username: user.username, isAdmin: false, sessionId: suffix }, run);
	const info = () => asMember(async () => (await call(service, "GET", selection)).json());
	const unscope = () => asMember(async () => (await call(service, "POST", selection, { type: "unscoped", unscoped: {} })).status);
	const configure = async (settings: unknown) => expect((await call(service, "PUT", path, settings)).status).toBe(204);

	expect(await info()).toMatchObject({ unscopedAccessAllowed: true, selectionStrategy: "DEFAULT" });
	await configure({ enabled: true, unscopedAccessGroups: null, selectionStrategy: "ALWAYS_SHOW" });
	expect(await info()).toMatchObject({ unscopedAccessAllowed: false, selectionStrategy: "ALWAYS_SHOW" });
	expect(await unscope()).toBe(403);
	await configure({ enabled: true, unscopedAccessGroups: { allowGroups: [], denyGroups: [] } });
	expect((await info()).unscopedAccessAllowed).toBe(true);
	expect(await unscope()).toBe(200);
	await configure({ enabled: true, unscopedAccessGroups: { allowGroups: ["another-group"], denyGroups: [] } });
	expect((await info()).unscopedAccessAllowed).toBe(false);
	await configure({ enabled: true, unscopedAccessGroups: { allowGroups: [EVERYONE_ID], denyGroups: [] } });
	expect((await info()).unscopedAccessAllowed).toBe(true);
	await configure({ enabled: true, unscopedAccessGroups: { allowGroups: [], denyGroups: [EVERYONE_ID] } });
	expect((await info()).unscopedAccessAllowed).toBe(false);
	await configure({ enabled: false, unscopedAccessGroups: null });
	expect((await info()).unscopedAccessAllowed).toBe(true);

	expect((await call(service, "PUT", path, { enabled: true, unscopedAccessGroups: { allowGroups: "all" } })).status).toBe(400);
	expect((await call(service, "PUT", path, { enabled: true, selectionStrategy: "NEVER" })).status).toBe(400);
	expect((await asMember(() => call(service, "GET", path))).status).toBe(200);
	const foreign = `/multipass/api/sessions/organization-management/${createOrganization(`foreign-${suffix}`).rid}`;
	expect((await asMember(() => call(service, "GET", foreign))).status).toBe(403);
	setOrganizationMembers(organization, []);
	expect((await asMember(() => call(service, "GET", foreign))).status).toBe(403);
});
