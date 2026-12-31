import { beforeAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { changeMembers, createUser, getUser, listGroups } from "../lib/accounts";
import { createOrganization, listOrganizations, setOrganizationMembers } from "../lib/access";
import { readApollo } from "../lib/apollo-store";
import { fallbackUser, userContext } from "../lib/current-user";
import type { EnrollmentState } from "../lib/enrollment-store";
import { byRid } from "../lib/store";
import { dispatch, loadServices } from "../router";
import permissions from "../services/enrollment-permissions";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, value?: unknown, headers: Record<string, string> = {}) => {
	const url = new URL(`/control-panel/api${path}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json", ...headers }, body: value === undefined ? undefined : JSON.stringify(value) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};
const data = async (method: string, path: string, value?: unknown) => {
	const res = await call(method, path, value);
	expect(res.status).toBe(200);
	return res.json();
};
const ok = async (method: string, path: string, value?: unknown) => expect((await call(method, path, value)).status).toBe(204);
const unique = crypto.randomUUID().slice(0, 8);

test("enrollment creation, lookup, host changes and deletion registration persist", async () => {
	const first = await data("POST", "/admin/enrollment/v2/create", { name: `Enrollment ${unique}`, host: `${unique}.test`, platformBootstrap: { foundry: {} } });
	const second = await data("POST", "/admin/enrollment/create", { name: `Other ${unique}`, host: `other-${unique}.test` });
	expect(first.rid).not.toBe(second.rid);
	expect((await data("PUT", `/admin/enrollment/${first.rid}`, { customerName: "Renamed customer" })).name).toBe("Renamed customer");
	expect((await data("GET", `/admin/customers/${first.rid}`)).name).toBe("Renamed customer");
	expect((await data("GET", "/admin/customers")).some((e: { rid: string }) => e.rid === first.rid)).toBe(true);
	expect(await data("GET", "/admin/enrollment-rids")).toContain(first.rid);
	expect((await data("GET", "/admin/enrollment/infos")).enrollments.some((e: { rid: string }) => e.rid === first.rid)).toBe(true);
	const infos = await data("PUT", "/admin/enrollment/infos", [first.rid, "absent"]);
	expect(Object.keys(infos)).toEqual([first.rid]);
	expect(infos[first.rid].name).toBe("Renamed customer");
	const byHeader = await call("GET", "/admin/enrollment-by-auth-header", undefined, { "x-forwarded-host": `${unique}.test` });
	expect((await byHeader.json()).rid).toBe(first.rid);
	const creation = await data("GET", "/admin/enrollment-creation-info");
	expect(creation.enableCreation).toBe(true);
	expect(creation.availableHosts).toContain(`${unique}.test`);
	await ok("PUT", `/admin/enrollment/${first.rid}/hosts`, { enrollmentHostsToAdd: [`extra-${unique}.test`], enrollmentHostsToRemove: [], newEnrollmentDefaultHost: `extra-${unique}.test` });
	const hosts = await data("GET", `/admin/enrollment/${first.rid}/hosts/v2`);
	expect(hosts.enrollmentHosts).toEqual([`${unique}.test`, `extra-${unique}.test`]);
	expect(hosts.enrollmentDefaultHost).toBe(`extra-${unique}.test`);
	expect(await data("PUT", "/admin/enrollment/hosts", [first.rid, "absent"])).toEqual({ [first.rid]: hosts.enrollmentHosts });
	expect(await data("GET", `/admin/hosts/extra-${unique}.test/enrollment-rid`)).toBe(first.rid);
	expect((await data("GET", `/admin/enrollment/${first.rid}/creation-settings`)).name).toBe("Renamed customer");
	expect((await data("GET", `/admin/enrollment/${first.rid}/creation-settings`)).hosts).toEqual(hosts.enrollmentHosts);
	expect((await data("GET", `/admin/enrollment/${first.rid}/creation-status`)).creationStatus).toBe(first.creationStatus);
	expect(await data("GET", `/admin/enrollment/${first.rid}/customer-data-allowed`)).toBe(true);
	expect((await data("GET", `/admin/enrollment/${first.rid}/application-and-extension-restrictions`)).extensionRestrictions.type).toBe("noRestrictions");
	await ok("PUT", `/admin/enrollment/${first.rid}/register-for-deletion?deletionContextRid=local-deletion`);
	expect((await data("GET", `/admin/customers/${first.rid}`)).markedForDeletion).toBe(true);
	expect((await data("GET", `/admin/enrollment/${first.rid}/organization-creation-info`)).organizationCreationAllowed).toBe(false);
	await ok("PUT", `/admin/enrollment/${first.rid}/unregister-for-deletion`);
	expect((await data("GET", `/admin/enrollment/${first.rid}/organization-creation-info`)).organizationCreationAllowed).toBe(true);
	const stored = await kvGet<EnrollmentState>("control-panel", "enrollment-management");
	expect(stored?.enrollments[first.rid].name).toBe("Renamed customer");
	expect(stored?.enrollments[first.rid].markedForDeletion).toBe(false);
	expect((await call("GET", "/admin/customers/not-an-enrollment")).status).toBe(404);
	expect((await call("PUT", `/admin/enrollment/${first.rid}/hosts`, { enrollmentHostsToAdd: [second.hosts[0]] })).status).toBe(400);
});

test("organization creation, assignment and batch movement use shared organization state", async () => {
	const first = await data("POST", "/admin/enrollment/v2/create", { name: `Org customer ${unique}`, host: `org-${unique}.test` });
	const second = await data("POST", "/admin/enrollment/create", { name: `Destination ${unique}`, host: `dest-${unique}.test` });
	const created = await data("POST", `/admin/enrollment/${first.rid}/create-organization`, { name: `Customer org ${unique}`, host: first.hosts[0], administrators: [] });
	expect(listOrganizations().find((o) => o.rid === created.organizationRid)?.name).toBe(`Customer org ${unique}`);
	expect(await data("GET", `/admin/enrollment/org/${created.organizationRid}`)).toBe(first.rid);
	expect(await data("PUT", "/admin/enrollment/organizations", [created.organizationRid, "missing"])).toEqual({ [created.organizationRid]: first.rid });
	const support = await data("POST", `/admin/enrollment/${first.rid}/create-palantir-support-organization`, { name: `Support ${unique}`, host: first.hosts[0] });
	expect((await data("GET", `/admin/customers/${first.rid}`)).palantirSupportOrganizationRid).toBe(support.organizationRid);
	await ok("PUT", `/admin/enrollment/${first.rid}/set-palantir-support-organization`, { organizationRid: created.organizationRid });
	expect((await data("GET", `/admin/customers/${first.rid}`)).palantirSupportOrganizationRid).toBe(created.organizationRid);
	const unattached = createOrganization(`Unattached ${unique}`);
	await ok("PUT", `/admin/enrollment/${first.rid}/organization/${unattached.rid}/assign`, {});
	expect(await data("GET", `/admin/enrollment/org/${unattached.rid}`)).toBe(first.rid);
	await ok("PUT", `/admin/enrollment/${first.rid}/organization/${unattached.rid}/remove`);
	expect((await call("GET", `/admin/enrollment/org/${unattached.rid}`)).status).toBe(404);
	await ok("PUT", `/admin/enrollment/${second.rid}/organization/${unattached.rid}/assign`, {});
	await ok("PUT", "/admin/move-organizations-and-hosts", { targetEnrollmentRid: second.rid, organizationRids: [created.organizationRid, support.organizationRid], hosts: first.hosts });
	expect(await data("GET", `/admin/enrollment/org/${created.organizationRid}`)).toBe(second.rid);
	expect(await data("GET", `/admin/hosts/${first.hosts[0]}/enrollment-rid`)).toBe(second.rid);
	const stored = await kvGet<EnrollmentState>("control-panel", "enrollment-management");
	expect(stored?.enrollments[first.rid].organizations).toEqual([]);
	expect(stored?.enrollments[second.rid].organizations).toContain(created.organizationRid);
});

test("private namespaces and permission restoration affect existing stores", async () => {
	const enrollment = await data("POST", "/admin/enrollment/create", { name: `Permissions ${unique}`, host: `perms-${unique}.test` });
	const org = await data("POST", `/admin/enrollment/${enrollment.rid}/create-organization`, { name: `Permissions org ${unique}` });
	const group = await data("POST", `/admin/organization/${org.organizationRid}/create-internal-group-with-administrative-permissions?groupName=admins-${unique}`);
	const administrators = async () => (await kvGet<{ administrators?: Record<string, string[]> }>("multipass-organization-management", org.organizationRid))?.administrators ?? {};
	expect(await administrators()).toEqual({ [group.principalId]: ["ADMIN"] });
	expect((await listGroups()).find((g) => g.id === group.principalId)).toMatchObject({ orgAdmin: false, roles: [] });
	const space = await data("POST", `/admin/enrollment/${enrollment.rid}/organization/${org.organizationRid}/create-apollo-space`, { templateId: "development", admins: [] });
	const apollo = await readApollo();
	expect(apollo.entities.find((entity) => entity.apolloEntityId === space.apolloEntityId)?.config.templateId).toBe("development");
	expect(apollo.plans.find((plan) => plan.planRid === space.planRid)?.action).toBe("CREATE_SPACE");
	await ok("PUT", `/admin/enrollment/${enrollment.rid}/restore-apollo-permissions`, { principal: group });
	expect((await readApollo()).entities.find((entity) => entity.apolloEntityId === space.apolloEntityId)?.config.admins).toContainEqual(group);
	const cleared = new URL(`http://localhost/multipass/api/organizations/${org.organizationRid}/administrators`);
	await dispatch(new Request(cleared, { method: "POST", body: JSON.stringify({ principalIdMap: { [group.principalId]: [] } }) }), cleared, cleared.pathname);
	expect((await administrators())[group.principalId]).toEqual([]);
	await ok("PUT", `/admin/enrollment/${enrollment.rid}/restore-organization-permissions`, { organizationRid: org.organizationRid, principal: group });
	expect((await administrators())[group.principalId]).toEqual(["ADMIN"]);
	expect((await listGroups()).find((g) => g.id === group.principalId)?.orgAdmin).toBe(false);
	expect((await call("PUT", `/admin/enrollment/${enrollment.rid}/restore-organization-permissions`, { organizationRid: org.organizationRid, principal: { principalId: crypto.randomUUID(), principalType: "GROUP" } })).status).toBe(404);
	await ok("PUT", `/admin/enrollment/${enrollment.rid}/restore-enrollment-permissions`, { principal: group });
	const permissionPath = `/control-panel/api/enrollment-permission/${enrollment.rid}/role-grants-v2`;
	const url = new URL(permissionPath, "http://localhost");
	const grants = await permissions.handle({ path: permissionPath, method: "GET", url, req: new Request(url), body: async () => ({}) });
	if (!grants) throw new Error("unhandled enrollment grants");
	expect(grants.status).toBe(200);
	expect((await grants.json()).roleGrants["enrollment:administrator"]).toContainEqual({ type: "group", group: { groupId: group.principalId } });
	const ns = await data("POST", `/admin/enrollment/${enrollment.rid}/organization/${org.organizationRid}/create-private-namespace`, { namespaceOwners: [{ principalId: fallbackUser.id, principalType: "USER" }] });
	expect(byRid(ns.namespaceRid)?.organization).toBe(org.organizationRid);
	const rows = await pg`select rid, metadata from resources where rid = ${ns.namespaceRid}`;
	expect(rows[0]?.metadata.organization).toBe(org.organizationRid);
});

test("restored organization administrators administer only that organization", async () => {
	const enrollment = await data("POST", "/admin/enrollment/create", { name: `Scoped ${unique}`, host: `scoped-${unique}.test` });
	const [own, other] = await Promise.all(["own", "other"].map(async (name) => (await data("POST", `/admin/enrollment/${enrollment.rid}/create-organization`, { name: `Scoped ${name} ${unique}` })).organizationRid as string));
	const accounts = await Promise.all(["direct", "member", "confined"].map((name) => createUser({ username: `scoped-${name}-${unique}` })));
	const [direct, member, confined] = accounts.map(({ id, username }) => ({ ...fallbackUser, id, username, isAdmin: false, roles: [], directRoles: [] }));
	const restore = `/admin/enrollment/${enrollment.rid}/restore-organization-permissions`;
	const createGroup = (name: string) => `/admin/organization/${own}/create-internal-group-with-administrative-permissions?groupName=${name}-${unique}`;
	const grant = { organizationRid: own, principal: { principalId: direct.id, principalType: "USER" } };
	setOrganizationMembers(other, [confined.id]);
	for (const caller of [direct, { ...confined, isAdmin: true }]) {
		await userContext.run(caller, async () => {
			expect((await call("PUT", restore, grant)).status).toBe(403);
			expect((await call("POST", createGroup("refused"))).status).toBe(403);
		});
	}
	expect((await listGroups()).some((group) => group.name === `refused-${unique}`)).toBe(false);

	await ok("PUT", restore, grant);
	const group = await data("POST", createGroup("scoped"));
	await changeMembers(group.principalId, [member.id], []);
	for (const user of [direct, member]) {
		expect(await getUser(user.id)).toMatchObject({ isAdmin: false, roles: [] });
		await userContext.run(user, async () => {
			const ask = async (method: string, path: string, value: unknown) => {
				const url = new URL(`http://localhost/multipass/api/organizations${path}`);
				const response = await dispatch(new Request(url, { method, body: JSON.stringify(value) }), url, url.pathname);
				return response?.json();
			};
			expect((await ask("POST", "/administer/users", { organizationRids: [own, other] })).organizationRids).toEqual([own]);
			const permissions = await ask("PUT", "/v2/permissions", [own, other]);
			expect([permissions[own]?.canAdminister, permissions[other]?.canAdminister ?? false]).toEqual([true, false]);
			expect((await call("PUT", restore, { ...grant, organizationRid: other })).status).toBe(403);
		});
	}
});

test("rejected organization moves leave both enrollments unchanged", async () => {
	const source = await data("POST", "/admin/enrollment/v2/create", { name: `Rollback source ${unique}`, host: `rollback-source-${unique}.test` });
	const target = await data("POST", "/admin/enrollment/v2/create", { name: `Rollback target ${unique}`, host: `rollback-target-${unique}.test` });
	const organization = await data("POST", `/admin/enrollment/${source.rid}/create-organization`, { name: `Rollback org ${unique}`, host: source.hosts[0] });
	const before = await kvGet<EnrollmentState>("control-panel", "enrollment-management");
	expect((await call("PUT", "/admin/move-organizations-and-hosts", { targetEnrollmentRid: target.rid, organizationRids: [organization.organizationRid], hosts: [] })).status).toBe(400);
	expect(await kvGet("control-panel", "enrollment-management")).toEqual(before);
	expect(await data("GET", `/admin/enrollment/org/${organization.organizationRid}`)).toBe(source.rid);
	await ok("PUT", "/admin/move-organizations-and-hosts", { targetEnrollmentRid: target.rid, organizationRids: [organization.organizationRid], hosts: source.hosts });
	const moved = await kvGet<EnrollmentState>("control-panel", "enrollment-management");
	expect(moved?.enrollments[source.rid].organizationHosts).toEqual({});
	expect(moved?.enrollments[source.rid].defaultOrganization).toBeNull();
	expect(moved?.enrollments[target.rid].organizationHosts[organization.organizationRid].primaryHost).toBe(source.hosts[0]);
});

test("enrollment moves reject hosts still assigned to organizations without partial writes", async () => {
	const source = await data("POST", "/admin/enrollment/v2/create", { name: `Host source ${unique}`, host: `host-source-${unique}.test` });
	const target = await data("POST", "/admin/enrollment/v2/create", { name: `Host target ${unique}`, host: `host-target-${unique}.test` });
	const organization = await data("POST", `/admin/enrollment/${source.rid}/create-organization`, { name: `Host owner ${unique}`, host: source.hosts[0] });
	const before = await kvGet<EnrollmentState>("control-panel", "enrollment-management");
	expect((await call("PUT", "/admin/move-organizations-and-hosts", { targetEnrollmentRid: target.rid, organizationRids: [], hosts: source.hosts })).status).toBe(400);
	expect(await kvGet("control-panel", "enrollment-management")).toEqual(before);
	expect((await call("PUT", `/admin/enrollment/${target.rid}/organization/${organization.organizationRid}/assign`, {})).status).toBe(400);
	expect(await data("GET", `/admin/enrollment/org/${organization.organizationRid}`)).toBe(source.rid);
	expect(await data("GET", `/admin/hosts/${source.hosts[0]}/enrollment-rid`)).toBe(source.rid);
});

test("enrollment administration rejects non administrators", async () => {
	const response = await userContext.run({ ...fallbackUser, isAdmin: false }, () => call("POST", "/admin/enrollment/create", { name: "Denied", host: "denied.test" }));
	expect(response.status).toBe(403);
});

test("enrollment reads leave out enrollments the caller does not belong to", async () => {
	const tag = crypto.randomUUID().slice(0, 8);
	const enrollment = await data("POST", "/admin/enrollment/v2/create", { name: `Private ${tag}`, host: `${tag}.test`, platformBootstrap: { foundry: {} } });
	const { organizationRid } = await data("POST", `/admin/enrollment/${enrollment.rid}/create-organization`, { name: `Private org ${tag}`, host: `${tag}.test` });
	const as = (id: string) => ({ ...fallbackUser, id, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] });
	const member = as(`member-${tag}`);
	const stranger = as(`stranger-${tag}`);
	await setOrganizationMembers(organizationRid, [member.id]);
	const paths = ["/admin/customers", "/admin/enrollment-rids", "/admin/enrollment/infos", "/admin/enrollment-creation-info"];
	const lookups = [`/admin/customers/${enrollment.rid}`, `/admin/enrollment/${enrollment.rid}/hosts/v2`, `/admin/enrollment/${enrollment.rid}/creation-settings`, `/admin/hosts/${tag}.test/enrollment-rid`, `/admin/enrollment/org/${organizationRid}`];
	await userContext.run(stranger, async () => {
		for (const path of paths) expect(await (await call("GET", path)).text()).not.toContain(tag);
		for (const path of paths) expect(await (await call("GET", path)).text()).not.toContain(enrollment.rid);
		for (const path of lookups) expect((await call("GET", path)).status).toBe(404);
		expect(await data("PUT", "/admin/enrollment/infos", [enrollment.rid])).toEqual({});
		expect(await data("PUT", "/admin/enrollment/hosts", [enrollment.rid])).toEqual({});
		expect(await (await call("PUT", "/admin/enrollment/organizations", [organizationRid])).text()).not.toContain(enrollment.rid);
	});
	await userContext.run(member, async () => {
		const own = await data("GET", `/admin/customers/${enrollment.rid}`);
		expect(own.name).toBe(`Private ${tag}`);
		expect(own.creationSettings).toEqual({});
		expect((await data("GET", `/admin/enrollment/${enrollment.rid}/hosts/v2`)).enrollmentHosts).toEqual([`${tag}.test`]);
		expect((await call("GET", `/admin/enrollment/${enrollment.rid}/creation-settings`)).status).toBe(403);
		expect((await call("PUT", `/admin/enrollment/${enrollment.rid}`, { customerName: "mine" })).status).toBe(403);
	});
});

test("host conflicts use the error names the hosts dialog reads", async () => {
	const tag = crypto.randomUUID().slice(0, 8);
	const [host, spare] = [`${tag}.test`, `spare-${tag}.test`];
	const enrollment = await data("POST", "/admin/enrollment/v2/create", { name: `Hosts ${tag}`, host, platformBootstrap: { foundry: {} } });
	const other = await data("POST", "/admin/enrollment/v2/create", { name: `Other hosts ${tag}`, host: `other-${tag}.test`, platformBootstrap: { foundry: {} } });
	const refused = async (method: string, path: string, value: unknown) => {
		const res = await call(method, path, value);
		expect(res.status).toBe(400);
		return res.json();
	};
	expect((await refused("POST", "/admin/enrollment/v2/create", { name: `Again ${tag}`, host })).errorName).toBe("ControlPanel:FoundryHostAlreadyUsed");
	expect((await refused("PUT", `/admin/enrollment/${other.rid}/hosts`, { enrollmentHostsToAdd: [host], enrollmentHostsToRemove: [] })).errorName).toBe("ControlPanel:FoundryHostAlreadyUsed");
	await data("POST", `/admin/enrollment/${enrollment.rid}/create-organization`, { name: `Hosts org ${tag}`, host });
	const change = { enrollmentHostsToAdd: [spare], enrollmentHostsToRemove: [host], newEnrollmentDefaultHost: spare };
	expect(await refused("PUT", `/admin/enrollment/${enrollment.rid}/hosts`, change)).toMatchObject({ errorName: "ControlPanel:RemovedHostsInUse", parameters: { conflictingHosts: [host] } });
	expect((await data("GET", `/admin/enrollment/${enrollment.rid}/hosts/v2`)).enrollmentHosts).toEqual([host]);
});

test("organization creation info counts the customer organizations the home card compares", async () => {
	const tag = crypto.randomUUID().slice(0, 8);
	const { rid } = await data("POST", "/admin/enrollment/v2/create", { name: `Count ${tag}`, host: `count-${tag}.test`, platformBootstrap: { foundry: {} } });
	const count = async () => (await data("GET", `/admin/enrollment/${rid}/organization-creation-info`)).customerOrganizationCount;
	expect(await count()).toBe(0);
	await data("POST", `/admin/enrollment/${rid}/create-organization`, { name: `Counted ${tag}`, host: `count-${tag}.test` });
	expect(await count()).toBe(1);
});
