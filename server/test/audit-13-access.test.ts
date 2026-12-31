import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, deleteOrganization } from "../lib/access";
import { createUser } from "../lib/accounts";
import { commitToBranch, dropRepository } from "../lib/code-repo";
import { type CurrentUser, userContext } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { registerExtraSeed } from "../lib/seed-extra";
import { byRid, type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const root = "ri.compass.main.folder.0";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const repositories: string[] = [];

let alice: CurrentUser;
let bob: CurrentUser;
let admin: CurrentUser;
let foreignOrganization = "";

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const add = (rid: string, type: Resource["type"], parent: string, createdBy: string, organization?: string) => {
	const stamp = new Date().toISOString();
	resources.push({ rid, name: rid.split(".").pop() ?? rid, type, parent, createdBy, createdAt: stamp, updatedAt: stamp, ...(organization ? { organization } : {}) });
	return rid;
};
const project = (owner: CurrentUser) => add(`ri.compass.main.folder.${crypto.randomUUID()}`, "compass-project", root, owner.id);

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	registerExtraSeed();
	const user = async (name: string, isAdmin = false): Promise<CurrentUser> => {
		const { id, username } = await createUser({ username: `audit13-${name}-${suffix}`, isAdmin });
		return { id, username, displayName: username, email: "", isAdmin };
	};
	alice = await user("alice");
	bob = await user("bob");
	admin = await user("admin", true);
	foreignOrganization = createOrganization(`audit13 ${suffix}`).rid;
}, 120000);

afterAll(async () => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	for (const rid of repositories) await dropRepository(rid);
	deleteOrganization(foreignOrganization);
});

test("a finished project deletion stays private to its creator and administrators", async () => {
	const target = project(alice);
	const base = "/deletion-coordinator/api/deletion-contexts";
	const created = await call(alice, "POST", base, { name: "alice private deletion", seed: { type: "project", project: target } });
	expect(created.status).toBe(200);
	const path = `${base}/${created.body.rid}`;
	expect((await call(bob, "GET", path)).status).toBe(403);
	expect((await call(alice, "POST", `${path}/start`, {})).status).toBe(200);
	expect(byRid(target)).toBeUndefined();
	const rids = async (user: CurrentUser) => (await call(user, "GET", base)).body.contexts.map((context: { rid: string }) => context.rid);
	expect(await rids(alice)).toContain(created.body.rid);
	expect(await rids(admin)).toContain(created.body.rid);
	expect(await rids(bob)).not.toContain(created.body.rid);
	expect((await call(bob, "GET", path)).status).toBe(403);
	expect((await call(bob, "GET", `${path}/namespaces`)).status).toBe(403);
	expect((await call(alice, "GET", path)).body.status).toBe("COMPLETE");
});

test("a project deletion does not reveal or remove nested resources the caller cannot write", async () => {
	const target = project(bob);
	const mine = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", target, bob.id);
	const foreign = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", target, alice.id, foreignOrganization);
	const base = "/deletion-coordinator/api/deletion-contexts";
	const seed = { type: "project", project: target };
	const preview = await call(bob, "PUT", `${base}/preview`, { seed });
	const shown = preview.body.resources.map((resource: { rid: string }) => resource.rid);
	expect(shown).toContain(mine);
	expect(shown).not.toContain(foreign);
	const created = await call(bob, "POST", base, { name: "nested", seed });
	expect((await call(bob, "POST", `${base}/${created.body.rid}/start`, {})).status).toBe(403);
	expect(byRid(foreign)).toBeDefined();
	expect(byRid(target)).toBeDefined();
	expect((await call(bob, "GET", `${base}/${created.body.rid}`)).body.status).toBe("WAITING_FOR_APPROVAL");
	expect((await call(admin, "POST", `${base}/${created.body.rid}/start`, {})).status).toBe(200);
	expect(byRid(target)).toBeUndefined();
});

test("only the creator or an administrator deletes an object set, and a deleted set is gone", async () => {
	const base = "/object-set-service/api/objectSets";
	const definition = { type: "static", static: { objectRids: [] } };
	for (const [method, path] of [["POST", base], ["PUT", `${base}/materialize`], ["POST", `${base}/temporary`], ["POST", "/object-set-service/api/object-set-service/v1/objectSets"]] as const) {
		const { objectSetRid } = (await call(alice, method, path, { objectSet: definition })).body;
		expect((await call(bob, "DELETE", `${base}/${objectSetRid}`)).status).toBe(403);
		expect((await call(alice, "GET", `${base}/${objectSetRid}`)).body.objectSet.objectSet).toEqual(definition);
		expect((await call(alice, "DELETE", `${base}/${objectSetRid}`)).status).toBe(200);
		expect((await call(alice, "GET", `${base}/${objectSetRid}`)).status).toBe(404);
	}
	const { objectSetRid } = (await call(alice, "POST", base, { objectSet: definition })).body;
	expect((await call(admin, "DELETE", `${base}/${objectSetRid}`)).status).toBe(200);
});

test("contour results and cancellation belong to the user who submitted the job", async () => {
	const base = "/contour/api";
	const initial = { type: "initial", identifier: "ri.foundry.main.dataset.orders:master" };
	const ref = (await call(admin, "POST", `${base}/refs`, { id: "ri.foundry.main.dataset.orders", refName: "audit" })).body;
	const refRid = ref.id.rid;
	const node = `${base}/results/v2/refs/${refRid}/nodes/${ref.head.id}`;
	const jobId = (await call(admin, "POST", `${node}/compute`, {})).body.main.jobSucceeded.jobId;
	const customOwner = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	const customId = (await call(admin, "POST", `${base}/results/owning-rid/${customOwner}/jobs`, { descriptionToCompute: initial, limit: 2 })).body.succeeded.jobId;
	const custom = `${base}/results/v2/owning-rid/${customOwner}/jobs/${customId}`;
	expect((await call(bob, "POST", `${node}/result/main`, {})).status).toBe(404);
	expect((await call(bob, "GET", `${base}/results/v2/refs/${refRid}/jobs/${jobId}`)).status).toBe(404);
	for (const tail of ["", "/status", "/stream"]) expect((await call(bob, "GET", `${custom}${tail}`)).status).toBe(404);
	expect((await call(bob, "GET", `${base}/streaming-results/owning-rid/${customOwner}/jobs/${customId}/stream`)).status).toBe(404);
	expect((await call(bob, "POST", `${base}/results/jobs/status`, { jobIds: [jobId] })).body[jobId]).toBeNull();
	expect((await call(bob, "POST", `${base}/results/v2/jobs/${jobId}/cancel`, {})).status).toBe(404);
	expect((await call(bob, "POST", `${base}/results/v2/batch/cancel-jobs`, { jobIds: [jobId, customId] })).body.cancelledJobIds).toEqual([]);
	await call(bob, "DELETE", `${node}/cancel`);
	expect((await call(admin, "GET", `${custom}/status`)).body.type).toBe("succeeded");
	expect((await call(admin, "POST", `${node}/result/main`, {})).body.results).toEqual([[24]]);
});

test("dataset impact leaves out datasets the caller cannot read", async () => {
	const shared = project(bob);
	const hidden = project(alice);
	const repositoryRid = add(`ri.stemma.main.repository.${crypto.randomUUID()}`, "code-repository", shared, bob.id);
	repositories.push(repositoryRid);
	const output = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", shared, bob.id);
	const visible = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", shared, bob.id);
	const secret = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", hidden, alice.id);
	await commitToBranch(repositoryRid, "master", "outputs", new Map([["transform.py", `from transforms.api import Output\n@transform_df(Output("${output}"), extra=Output("${secret}"))\ndef compute(): pass`]]));
	await setDependencies(visible, [{ rid: output }]);
	const downstream = add(`ri.foundry.main.dataset.${crypto.randomUUID()}`, "dataset", hidden, alice.id);
	await setDependencies(downstream, [{ rid: output }]);
	const impact = async (user: CurrentUser, operation: string) => (await call(user, "POST", `/code/api/datasets-info/${operation}`, { repositoryRid })).body.datasets.sort();
	for (const operation of ["repository-outputs", "directly-affected-datasets"]) {
		expect(await impact(bob, operation)).toEqual([output]);
		expect(await impact(admin, operation)).toEqual([output, secret].sort());
	}
	for (const operation of ["immediate-downstream-datasets", "affected-intermediate-datasets"]) {
		expect(await impact(bob, operation)).toEqual([visible]);
		expect(await impact(admin, operation)).toEqual([downstream, visible].sort());
	}
});

test("a recall lookup without repositories skips the ones the caller cannot read", async () => {
	const hidden = project(alice);
	const created = await call(alice, "PUT", "/artifacts/api/repositories", { name: `audit13-${suffix}`, parentCompassRid: hidden });
	expect(created.status).toBe(200);
	const path = "/artifacts/api/repositories/isArtifactRecalledFromAllRepositories/audit13-package";
	const everywhere = await call(bob, "POST", path, {});
	expect(everywhere.status).toBe(200);
	expect(everywhere.body).toBe(false);
	const rid = created.body.artifactsRepositoryRid;
	expect((await call(bob, "POST", path, { repositoryRids: [rid] })).status).toBe(403);
});

test("the accessible license list leaves out licenses the caller cannot read", async () => {
	const base = "/bellaso/api";
	const shared = project(bob);
	const key = { type: "aesGcmSivKeyV1", aesGcmSivKeyV1: { key: Buffer.alloc(32, 7).toString("base64"), keyRetrievalMethod: "SINGLE_GLOBAL_KEY_ENCRYPTION_TYPE" } };
	const made = await call(bob, "POST", `${base}/cipher-registry/createCipherChannelWithKeys`, { projectRid: shared, cipherChannelName: `audit-${suffix}`, cipherChannelType: "AES_GCM_SIV_V1", encryptionKey: key, decryptionKey: key });
	const channelRid = made.body.cipherChannel.cipherChannelRid;
	const license = async (name: string) => (await call(bob, "POST", `${base}/license-registry/createCipherLicense`, { cipherLicenseName: name, cipherChannelRid: channelRid, permits: [], licenseEditorsCanMoveBtwnProjects: true })).body;
	const kept = await license(`kept-${suffix}`);
	const moved = await license(`moved-${suffix}`);
	const resource = byRid(moved);
	if (!resource) throw new Error("license resource missing");
	resource.parent = project(alice);
	resource.createdBy = alice.id;
	const list = async (operation: string) => (await call(bob, "GET", `${base}/cipher-registry/${operation}?cipherChannelRid=${channelRid}`)).body.map((item: { cipherLicense: { cipherLicenseRid: string } }) => item.cipherLicense.cipherLicenseRid);
	expect(await list("getAccessibleCipherLicensesForChannel")).toEqual([kept]);
	expect((await list("getAllCipherLicensesForChannel")).sort()).toEqual([kept, moved].sort());
	const read = await call(bob, "GET", `${base}/cipher-registry/getCipherChannel?cipherChannelRid=${channelRid}`);
	expect(read.body.cipherChannelRid).toBe(channelRid);
	expect(read.body.cipherChannelName).toBe(`audit-${suffix}`);
	expect((await call(alice, "GET", `${base}/cipher-registry/getCipherChannel?cipherChannelRid=${channelRid}`)).status).toBe(403);
});

test("editing an approved request sends it back to review", async () => {
	const base = "/approvals/api/task-requests";
	const groupId = crypto.randomUUID();
	const created = await call(bob, "POST", `${base}/create`, { taskType: "external:audit", request: { title: "harmless" }, subtasks: [{ id: "one", version: "1" }] });
	const path = `${base}/${created.body.taskRid}`;
	const approve = () => call(admin, "POST", `${path}/review`, { type: "APPROVE", subtasks: [{ id: "one" }] });
	await approve();
	const renamed = await call(bob, "POST", path, { title: "still harmless" });
	expect(renamed.body.status).toBe("APPROVED");
	const swapped = await call(bob, "POST", path, { request: { title: "harmless", groupId, principalId: bob.id } });
	expect(swapped.body.status).toBe("PENDING_APPROVAL");
	expect(swapped.body.subtasks[0].approvalStatus).toBe("PENDING");
	expect(swapped.body.subtasks[0].reviews[0].active).toBe(false);
	expect((await call(bob, "PUT", `${path}/invoke`)).status).toBe(409);
	await approve();
	expect((await call(bob, "GET", path)).body.status).toBe("APPROVED");
	const extended = await call(bob, "POST", path, { subtasks: [{ id: "one", version: "1" }, { id: "two", version: "1", groupId, principalId: bob.id }] });
	expect(extended.body.status).toBe("PENDING_APPROVAL");
	expect((await call(bob, "PUT", `${path}/invoke`)).status).toBe(409);
	expect((await call(admin, "GET", `${path}/can-creator-view`)).body).toBe(true);
	expect((await call(alice, "GET", `${path}/can-creator-view`)).status).toBe(403);
});

test("an enrollment config patch changes one setting and keeps the rest", async () => {
	const path = `/language-model-service/api/model-management/enrollment/ri.audit13..enrollment.${suffix}/config`;
	expect((await call(bob, "GET", path)).body.enrollmentConfig.modelFamilyEnablementStatus).toEqual({});
	await call(admin, "PUT", path, { enrollmentConfig: { tier: "PREMIUM", allowedFeatures: ["TOOLS"] } });
	const patch = { patches: [{ type: "modelFamilyEnablementStatus", modelFamilyEnablementStatus: { AZURE_OPEN_AI: "ENABLED" } }] };
	expect((await call(bob, "PUT", path, patch)).status).toBe(403);
	expect((await call(admin, "PUT", path, patch)).status).toBe(200);
	const { enrollmentConfig } = (await call(admin, "GET", path)).body;
	expect(enrollmentConfig.modelFamilyEnablementStatus).toEqual({ AZURE_OPEN_AI: "ENABLED" });
	expect(enrollmentConfig.tier).toBe("PREMIUM");
	expect(enrollmentConfig.allowedFeatures).toEqual(["TOOLS"]);
	expect(enrollmentConfig.patches).toBeUndefined();
	expect((await call(admin, "PUT", path, { patches: [{ type: "tier" }] })).status).toBe(400);
});
