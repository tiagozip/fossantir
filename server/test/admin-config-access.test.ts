import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state as compassState } from "../lib/compass-state";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();

const stamp = new Date().toISOString();
const suffix = crypto.randomUUID().slice(0, 8);
const orgRid = `ri.multipass..organization.gap09-${suffix}`;
const folderRid = `ri.compass.main.folder.gap09-${suffix}`;
let outsider: CurrentUser;
let owner: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, input?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const request = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
		const response = await dispatch(request, url, url.pathname);
		return { status: response?.status ?? 0, body: (await response?.json()) as any };
	});

beforeAll(async () => {
	await loadServices();
	const [a, b] = await Promise.all([createUser({ username: `gap-out-${suffix}` }), createUser({ username: `gap-own-${suffix}` })]);
	const asCurrent = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	outsider = asCurrent(a);
	owner = asCurrent(b);
	createOrganization(`gap09 ${suffix}`, orgRid);
	setOrganizationMembers(orgRid, [owner.id]);
	resources.push({ rid: folderRid, name: folderRid, type: "compass-folder", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
});

test("only an administrator can change file systems", async () => {
	const base = "/control-panel/api/filesystems";
	const enrollment = `enrollment-${suffix}`;
	const { body: first } = await call(fallbackUser, "POST", base, { name: "First", enrollmentRid: enrollment, owningOrganizations: ["finance"] });
	const { body: second } = await call(fallbackUser, "POST", base, { name: "Second", enrollmentRid: enrollment });
	expect((await call(fallbackUser, "PUT", `${base}/${first.rid}/mark-as-default`)).status).toBe(200);
	const before = await call(fallbackUser, "GET", `${base}/enrollments/${enrollment}`);
	const attempts: [string, string, unknown?][] = [
		["PUT", `${base}/${second.rid}/mark-as-default`],
		["PUT", `${base}/${first.rid}/mark-as-non-default`],
		["PUT", `${base}/${first.rid}/cancel-deletion`],
		["PUT", `${base}/${first.rid}/add-organization/legal`],
		["PUT", `${base}/${first.rid}/reset`, []],
		["PUT", `${base}/enrollments/${enrollment}/default`, second.rid],
		["POST", base, { name: "Third", enrollmentRid: enrollment }],
		["POST", `${base}/migrate`, { sourceFileSystemRid: first.rid, targetFileSystemRid: second.rid }],
		["DELETE", `${base}/${first.rid}`],
		["DELETE", `${base}/organizations/${suffix}/marked-without-filesystem`],
	];
	for (const [method, path, input] of attempts) {
		const refused = await call(outsider, method, path, input);
		expect(refused.status).toBe(403);
		expect(refused.body.errorCode).toBe("PERMISSION_DENIED");
	}
	expect((await call(outsider, "GET", `${base}/enrollments/${enrollment}`)).body).toEqual(before.body);
	expect((await call(fallbackUser, "PUT", `${base}/enrollments/${enrollment}/default`, second.rid)).status).toBe(200);
	expect((await call(outsider, "GET", `${base}/enrollments/${enrollment}/default`)).body.rid).toBe(second.rid);
});

test("an inference config follows the access of the resource it is scoped to", async () => {
	const base = "/foundry-inference/api/inference-event-listener";
	const configScope = { scopingEntityRid: folderRid, configScopeType: "PROJECT_SCOPED" };
	const { status, body: configRid } = await call(owner, "POST", `${base}/autoInferenceConfig`, { configName: "Emails", configScope, isActive: false });
	expect(status).toBe(200);
	const one = `${base}/autoInferenceConfig?configRid=${configRid}`;
	const refused = [
		await call(outsider, "GET", one),
		await call(outsider, "PUT", `${base}/autoInferenceConfig`, { configRid, configName: "Taken", isActive: true }),
		await call(outsider, "POST", `${base}/triggerQuery`, { configRid }),
		await call(outsider, "DELETE", `${base}/autoInferenceConfig?autoInferenceConfigRid=${configRid}`),
	];
	for (const response of refused) {
		expect([403, 404]).toContain(response.status);
		expect(response.body.errorCode).toBeString();
		expect(JSON.stringify(response.body)).not.toContain("Emails");
	}
	expect((await call(owner, "GET", one)).body).toMatchObject({ configRid, isActive: false, metadata: { inferenceResourceName: "Emails" } });
	expect((await call(owner, "PUT", `${base}/autoInferenceConfig`, { configRid, configName: "Phones", isActive: true })).status).toBe(200);
	expect((await call(owner, "GET", one)).body).toMatchObject({ isActive: true, configScope, metadata: { inferenceResourceName: "Phones" } });
	expect((await call(owner, "POST", `${base}/triggerQuery`, { configRid })).status).toBe(200);
	expect((await call(owner, "DELETE", `${base}/autoInferenceConfig?autoInferenceConfigRid=${configRid}`)).status).toBe(200);
	expect((await call(owner, "GET", one)).status).toBe(404);
});

test("a reader of the scope can read its inference configs but not delete them", async () => {
	const base = "/foundry-inference/api/inference-event-listener";
	const project = `ri.compass.main.folder.gap09-project-${suffix}`;
	const user = await createUser({ username: `gap-read-${suffix}` });
	const reader: CurrentUser = { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
	setOrganizationMembers(orgRid, [owner.id, reader.id]);
	resources.push({ rid: project, name: project, type: "compass-project", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
	compassState.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: reader.id } },
	];
	const enforced = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const configScope = { scopingEntityRid: project, configScopeType: "PROJECT_SCOPED" };
		const { status, body: configRid } = await call(owner, "POST", `${base}/autoInferenceConfig`, { configName: "Emails", configScope, isActive: false });
		expect(status).toBe(200);
		const one = `${base}/autoInferenceConfig?configRid=${configRid}`;
		expect((await call(reader, "GET", one)).status).toBe(200);
		expect((await call(reader, "DELETE", `${base}/autoInferenceConfig?autoInferenceConfigRid=${configRid}`)).status).toBe(403);
		expect((await call(reader, "POST", `${base}/deleteAutoInferenceConfigsForScope`, { scope: configScope })).status).toBe(403);
		expect((await call(owner, "GET", one)).status).toBe(200);
		expect((await call(owner, "DELETE", `${base}/deleteAutoInferenceConfigsForScope`, { scope: configScope })).status).toBe(200);
		expect((await call(owner, "GET", one)).status).toBe(404);
	} finally {
		if (enforced === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = enforced;
	}
});
