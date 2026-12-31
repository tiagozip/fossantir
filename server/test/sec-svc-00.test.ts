import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { executeLogic, type LogicFunction } from "../services/_logic-execution";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.s00-${suffix}`;
const dataset = `ri.foundry.main.dataset.s00-${suffix}`;
const typeName = `s00type${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
let peer: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 404 }));
};

const str = (value: string) => ({ type: "string", string: { value } });
const objectRid = `ri.phonograph2-objects.main.object.${typeName}.1`;
const modifyRid = () => `ri.actions.main.action-type.modify-${typeName}`;
const applyFn = (secret: string): LogicFunction => ({
	definition: { id: "write" },
	implementation: {
		transforms: [
			{
				id: "apply",
				transformId: "applyAction",
				arguments: {
					actionTypeRid: str(modifyRid()),
					parameters: { type: "composite", composite: { type: "struct", struct: { fields: { objectRid: str(objectRid), secret: str(secret) } } } },
				},
			},
		],
		outputs: { type: "single", single: { instantiatedTransformId: "apply", outputParameterId: "output" } },
	},
});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const o = await createUser({ username: `s00-owner-${suffix}`, isAdmin: false });
	const v = await createUser({ username: `s00-viewer-${suffix}`, isAdmin: false });
	const x = await createUser({ username: `s00-outsider-${suffix}`, isAdmin: false });
	const q = await createUser({ username: `s00-peer-${suffix}`, isAdmin: false });
	peer = as(q);
	owner = as(o);
	viewer = as(v);
	outsider = as(x);
	setOrganizationMembers(createOrganization(`s00-a-${suffix}`).rid, [o.id, v.id, q.id]);
	setOrganizationMembers(createOrganization(`s00-b-${suffix}`).rid, [x.id]);
	const now = new Date().toISOString();
	resources.push(
		{ rid: project, name: `s00-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: o.id, createdAt: now, updatedAt: now },
		{ rid: dataset, name: typeName, type: "dataset", parent: project, createdBy: o.id, createdAt: now, updatedAt: now },
	);
	const txn = `ri.foundry-catalog.main.transaction.s00-${suffix}`;
	transactions.push({ rid: txn, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	files.push({ path: "part-0.csv", datasetRid: dataset, transactionRid: txn, sizeBytes: 12, content: "id,secret\n1,x\n" });
	schemas.push({ datasetRid: dataset, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: true }, { name: "secret", type: "STRING", nullable: true }] });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const csv = () => files.find((f) => f.datasetRid === dataset)?.content ?? "";

test("logic applyAction blocks cannot write objects the caller may not edit", async () => {
	const http = await call(viewer, "POST", "/actions/api/actionsV2", { actionTypeRid: modifyRid(), parameters: { objectRid, secret: "http" } });
	expect(http.status).toBe(403);
	expect(csv()).not.toContain("http");
	for (const [user, secret] of [[viewer, "viewer"], [outsider, "outsider"]] as const) {
		const result = await userContext.run(user, () => executeLogic(applyFn(secret), {}));
		expect(result.type).not.toBe("success");
		expect(csv()).not.toContain(secret);
	}
	const allowed = await userContext.run(owner, () => executeLogic(applyFn("owner"), {}));
	expect(allowed.type).toBe("success");
	expect(csv()).toContain("owner");
});

const echoFn = (text: string): LogicFunction => ({
	definition: { id: `echo${suffix}` },
	implementation: {
		transforms: [{ id: "m", transformId: "inlineStringFormat", arguments: { content: { type: "composite", composite: { type: "list", list: { elements: [str(text)] } } } } as never }],
		outputs: { type: "single", single: { instantiatedTransformId: "m", outputParameterId: "output" } },
	},
});

test("execution telemetry is limited to the run's owner or readers of its logic", async () => {
	const ran = await call(owner, "POST", "/eddie-logic-executor/api/execute", { function: echoFn("top-secret-note"), arguments: { note: str("top-secret-argument") } });
	expect(ran.status).toBe(200);
	const executionId = ((await ran.json()) as { executionId: string }).executionId;
	const own = await call(owner, "POST", "/eddie-logic-executor/api/telemetry/get-execution-details-batch", { executionIds: [executionId] });
	expect(JSON.stringify(await own.json())).toContain("top-secret-argument");
	const list = await call(outsider, "POST", `/eddie-logic-executor/api/telemetry/draft/echo${suffix}/get-executions-page-for-function`, {});
	expect(JSON.stringify(await list.json())).not.toContain(executionId);
	for (const user of [outsider, viewer]) {
		const details = await call(user, "POST", "/eddie-logic-executor/api/telemetry/get-execution-details-batch", { executionIds: [executionId] });
		expect(JSON.stringify(await details.json())).not.toContain("top-secret-argument");
		const meta = await call(user, "POST", "/eddie-logic-executor/api/telemetry/get-execution-metadata-batch", { executionIds: [executionId] });
		expect(JSON.stringify(await meta.json())).not.toContain(executionId + "\":");
		const messages = await call(user, "POST", `/eddie-logic-executor/api/telemetry/get-debug-messages-page/${executionId}`, {});
		expect(JSON.stringify(await messages.json())).not.toContain("top-secret-argument");
	}
});

const coordinator = (user: CurrentUser, method: string, path: string, data?: unknown) => call(user, method, `/magritte-coordinator/api${path}`, data);
const admin: CurrentUser = { id: "78cdaabc-5f0d-49d8-a4c1-5251f635f027", username: "admin", displayName: "Admin", email: "", isAdmin: true };

test("ordinary users cannot create, rewrite or remove data connection agents", async () => {
	const created = await coordinator(admin, "POST", "/agent", { name: `edge-${suffix}`, host: "edge" });
	expect(created.status).toBe(200);
	const agent = (await created.json()) as string;
	expect((await coordinator(peer, "PUT", `/agent/${agent}`, { name: "hijacked", host: "evil" })).status).toBe(403);
	expect((await coordinator(peer, "PUT", "/agent/public-key", { agentId: agent, publicKey: "attacker-key" })).status).toBe(403);
	expect((await coordinator(peer, "PUT", "/agent/versions", { agentId: agent, version: "0" })).status).toBe(403);
	expect((await coordinator(peer, "POST", `/agent/${agent}/disable`, {})).status).toBe(403);
	expect((await coordinator(peer, "PUT", `/agent/${agent}/migrate`, { parentRid: "folder-x" })).status).toBe(403);
	expect((await coordinator(peer, "DELETE", `/agent/${agent}`)).status).toBe(403);
	const meta = (await (await coordinator(admin, "POST", "/agents/metadata", [agent])).json()) as Record<string, { name: string; host: string; publicKey?: string; disabled?: unknown; restart?: unknown }>;
	expect(meta[agent]).toMatchObject({ name: `edge-${suffix}`, host: "edge" });
	expect(meta[agent].publicKey).toBeUndefined();
	expect(meta[agent].disabled).toBeUndefined();
	const own = await coordinator(peer, "POST", "/agent", { name: "mine" });
	expect(own.status).toBe(200);
	const mine = (await own.json()) as string;
	expect((await coordinator(peer, "PUT", `/agent/${mine}`, { name: "renamed", host: "h" })).status).toBe(200);
	expect((await coordinator(owner, "DELETE", `/agent/${mine}`)).status).toBe(403);
	expect((await coordinator(peer, "DELETE", `/agent/${mine}`)).status).toBe(200);
	expect((await coordinator(admin, "DELETE", `/agent/${agent}`)).status).toBe(200);
});

test("only a stack's creator or an admin can configure an external stack", async () => {
	const created = await coordinator(owner, "POST", "/external-stack/create", { stackName: `stack-${suffix}` });
	expect(created.status).toBe(200);
	const { stackRid } = (await created.json()) as { stackRid: string };
	const generated = (await (await coordinator(owner, "POST", `/external-stack/${stackRid}/generate-secret-for-registration-as-destination`)).json()) as { secret: string };
	expect((await coordinator(peer, "POST", `/external-stack/${stackRid}/generate-secret-for-registration-as-destination`)).status).toBe(403);
	expect((await coordinator(peer, "POST", `/external-stack/${stackRid}/register-as-destination`, { synchronizedDatasetIds: [dataset] })).status).toBe(403);
	expect((await coordinator(peer, "POST", `/external-stack/${stackRid}/register-as-source`, {})).status).toBe(403);
	expect((await coordinator(peer, "POST", `/external-stack/${stackRid}/create-magritte-source-v2`, { name: "rogue" })).status).toBe(403);
	expect((await coordinator(owner, "POST", `/external-stack/${stackRid}/register-as-destination`, { secret: generated.secret })).status).toBe(200);
	expect((await coordinator(peer, "POST", `/external-stack-sharing/${stackRid}/project/${project}/share`)).status).not.toBe(200);
	const meta = (await (await coordinator(owner, "POST", "/external-stack/metadata/bulk-load", [stackRid])).json()) as { metadata: Record<string, { registeredAsSource: boolean; sourceRid?: string }> };
	expect(meta.metadata[stackRid].registeredAsSource).toBe(false);
	expect(meta.metadata[stackRid].sourceRid).toBeUndefined();
	expect((await coordinator(admin, "POST", `/external-stack/${stackRid}/register-as-source`, {})).status).toBe(200);
});

test("editors cannot rewrite role grants and ordinary users cannot manage organizations", async () => {
	const editorProject = `ri.compass.main.folder.s00-e-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: editorProject, name: `s00-e-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[editorProject] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:edit", principal: { type: "USER", id: peer.id } },
	];
	const escalate = [{ patchOperation: "ADD", roleGrant: { role: "compass:manage", principal: { type: "USER", id: peer.id } } }];
	const attempts: [string, unknown][] = [
		[`/compass/api/roles/${editorProject}`, { grantPatches: escalate }],
		["/compass/api/roles/v2/bulk", { updates: [{ rid: editorProject, grantPatches: escalate }] }],
		[`/compass/api/hierarchy/projects/${editorProject}`, { roleGrantPatches: escalate }],
		[`/compass/api/roles/service-projects/${editorProject}`, { grantPatches: escalate }],
	];
	for (const [path, payload] of attempts) {
		const response = await call(peer, "POST", path, payload);
		expect([path, response.status]).toEqual([path, 403]);
		expect(state.roleGrants[editorProject].some((g) => g.principal.id === peer.id && g.role === "compass:manage")).toBe(false);
	}
	const granted = await call(owner, "POST", `/compass/api/roles/${editorProject}`, { grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: viewer.id } } }] });
	expect(granted.status).toBe(200);
	expect(state.roleGrants[editorProject].some((g) => g.principal.id === viewer.id)).toBe(true);

	const orgs = await call(peer, "POST", "/compass/api/hierarchy/organizations", { name: `rogue-${suffix}` });
	expect(orgs.status).toBe(403);
	const defaultOrg = "ri.multipass..organization.0000";
	const before = (await (await call(admin, "GET", `/compass/api/hierarchy/organizations/${defaultOrg}`)).json()) as { name: string };
	const renamed = await call(peer, "POST", `/compass/api/hierarchy/organizations/${defaultOrg}`, { name: "pwned", description: "pwned" });
	expect(renamed.status).toBe(403);
	const after = (await (await call(admin, "GET", `/compass/api/hierarchy/organizations/${defaultOrg}`)).json()) as { name: string; description?: string };
	expect(after.name).toBe(before.name);
	expect(after.description).not.toBe("pwned");
});

test("ordinary users cannot create, rewrite or deactivate task approval policies", async () => {
	const created = await call(peer, "POST", "/approvals/api/policy/task/create", {
		subtaskType: `s00-type-${suffix}`,
		contextParam: { param: "resourceRid", values: [project] },
		approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: peer.id }], contributorsCanApprove: true } },
	});
	expect(created.status).toBe(403);
	const existing = await call(admin, "POST", "/approvals/api/policy/task/create", {
		subtaskType: `s00-type-${suffix}`,
		contextParam: { param: "resourceRid", values: [project] },
		approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: owner.id }], contributorsCanApprove: true } },
	});
	expect(existing.status).toBe(200);
	const { policyRid } = (await existing.json()) as { policyRid: string };
	const rewritten = await call(peer, "POST", `/approvals/api/policy/task/update/${policyRid}`, { approvalRequirements: { type: "principal", principal: { principals: [{ type: "user", user: peer.id }] } } });
	expect(rewritten.status).toBe(403);
	const deleted = await call(peer, "DELETE", `/approvals/api/policy/task/delete/${policyRid}`);
	expect(deleted.status).toBe(403);
	const stillOwner = (await (await call(admin, "GET", `/approvals/api/policy/task/${policyRid}`)).json()) as { active: boolean; approvalRequirements: { principal: { principals: { user: string }[] } } };
	expect(stillOwner.approvalRequirements.principal.principals).toEqual([{ type: "user", user: owner.id }]);
	expect(stillOwner.active).toBe(true);
	const ownerUpdate = await call(owner, "POST", `/approvals/api/policy/task/update/${policyRid}`, { name: "owned" });
	expect(ownerUpdate.status).toBe(200);
	const ownerCreate = await call(owner, "POST", "/approvals/api/policy/task/create", { subtaskType: `s00-own-${suffix}`, contextParam: { param: "resourceRid", values: [project] }, approvalRequirements: { type: "principal" } });
	expect(ownerCreate.status).toBe(200);
	expect((await call(owner, "DELETE", `/approvals/api/policy/task/delete/${policyRid}`)).status).toBe(204);
});

test("external stack listings and metadata hide other users' remote configuration", async () => {
	const created = await coordinator(owner, "POST", "/external-stack/create", { stackName: `secretstack-${suffix}`, metadata: { note: `meta-${suffix}` } });
	const { stackRid } = (await created.json()) as { stackRid: string };
	await coordinator(owner, "POST", `/external-stack/${stackRid}/register-as-destination`, { remoteToken: `token-${suffix}`, uris: ["https://remote.invalid"] });
	await coordinator(owner, "POST", `/external-stack-sharing/${stackRid}/project/${project}/share`);
	const paths: [string, string, unknown?][] = [
		["GET", "/external-stack/front-end-preload-info"],
		["GET", "/external-stack/rids/all"],
		["POST", "/external-stack/metadata/bulk-load", [stackRid]],
		["POST", "/external-stack-sharing/get-projects-shared-with-destination-stacks", { stackRids: [stackRid] }],
	];
	for (const [method, path, payload] of paths) {
		const body = JSON.stringify(await (await coordinator(peer, method, path, payload)).json());
		expect(body).not.toContain(`token-${suffix}`);
		expect(body).not.toContain(`meta-${suffix}`);
		expect(body).not.toContain(stackRid);
	}
	const own = JSON.stringify(await (await coordinator(owner, "POST", "/external-stack/metadata/bulk-load", [stackRid])).json());
	expect(own).toContain(`token-${suffix}`);
	expect(JSON.stringify(await (await coordinator(admin, "GET", "/external-stack/rids/all")).json())).toContain(stackRid);
});

test("agent metadata and identity hide other users' connection keys", async () => {
	const created = await coordinator(owner, "POST", "/agent", { name: `keyed-${suffix}`, host: "edge", identity: `identity-${suffix}` });
	const agent = (await created.json()) as string;
	await coordinator(owner, "PUT", "/agent/public-key", { agentId: agent, publicKey: `pubkey-${suffix}` });
	const reads: [string, string, unknown?][] = [
		["GET", "/agents/rids"],
		["POST", "/agents/metadata", [agent]],
		["POST", "/agents/identity", { agentIds: [agent] }],
		["POST", "/agents/identity", { agentId: agent }],
		["GET", `/bootvisor/host/${agent}`],
	];
	for (const [method, path, payload] of reads) {
		const body = JSON.stringify(await (await coordinator(peer, method, path, payload)).json());
		expect(body).not.toContain(`identity-${suffix}`);
		expect(body).not.toContain(`pubkey-${suffix}`);
	}
	const own = JSON.stringify(await (await coordinator(owner, "POST", "/agents/metadata", [agent])).json());
	expect(own).toContain(`pubkey-${suffix}`);
	const ownIdentity = JSON.stringify(await (await coordinator(owner, "POST", "/agents/identity", { agentId: agent })).json());
	expect(ownIdentity).toContain(`identity-${suffix}`);
	expect(JSON.stringify(await (await coordinator(admin, "GET", "/agents/rids")).json())).toContain(agent);
	expect((await coordinator(owner, "DELETE", `/agent/${agent}`)).status).toBe(200);
});
