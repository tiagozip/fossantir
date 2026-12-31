import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, childrenOf, type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let bob: CurrentUser;

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/foundry-templates/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json().catch(() => undefined) };
};

const add = (kind: string, type: Resource["type"], parent: string, owner = alice) => {
	const stamp = new Date().toISOString();
	const rid = `ri.${kind}.${crypto.randomUUID()}`;
	resources.push({ rid, name: `${type}-${rid.slice(-6)}`, type, parent, createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	return rid;
};

const install = async (request: Record<string, unknown> = {}, owner = alice) => {
	const root = add("compass.main.folder", "compass-folder", "ri.compass.main.folder.0", owner);
	const target = add("compass.main.folder", "compass-folder", "ri.compass.main.folder.0", owner);
	const source = add("foundry.main.dataset", "dataset", root, owner);
	const second = add("foundry.main.dataset", "dataset", root, owner);
	const template = await call(owner, "POST", "/templates/create-v2", {
		rootRid: root,
		parentRid: root,
		templateName: `tpl-${crypto.randomUUID()}`,
		artifactPreviews: [{ rid: source }, { rid: second }],
	});
	expect(template.status).toBe(200);
	const instance = await call(owner, "POST", "/templates/deploy-async-v2", {
		parentRid: target,
		type: "FOLDER",
		rootResourceName: "installed",
		templateManifestRid: template.data.templateManifestRid,
		...request,
	});
	expect(instance.status).toBe(200);
	return { root, target, source, second, manifest: template.data.templateManifestRid as string, template: template.data.templateRid as string, instance: instance.data };
};

beforeAll(async () => {
	const users = await Promise.all(["alice", "bob"].map((name) => createUser({ username: `tpl-${name}-${suffix}`, isAdmin: false })));
	for (const user of users) setOrganizationMembers(createOrganization(`tpl-${user.username}`).rid, [user.id]);
	[alice, bob] = users.map((user) => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }));
	await loadServices();
});

test("a user outside the organization cannot read or change templates and installations by manifest or instance rid", async () => {
	const { manifest, instance } = await install();
	const rid = instance.instanceRid;
	const refused: [string, string, unknown?][] = [
		["GET", `/templates/manifests/${manifest}`],
		["GET", `/templates/${manifest}/export`],
		["GET", `/templates/${manifest}/changelogs`],
		["GET", `/templates/${manifest}/preview-deploy`],
		["GET", `/templates/deployed/${rid}`],
		["GET", `/templates/${rid}/activitylogs`],
		["GET", `/templates/get-template-instance-configuration-for-template-instance/${rid}`],
		["POST", "/templates/preview-update-created", { templateManifestRid: manifest }],
		["POST", "/templates/update-changelog-entry", { templateManifestRid: manifest, markdownContent: "stolen" }],
		["POST", "/templates/update-created-v2", { templateManifestRid: manifest, templateVersion: "9.0", artifactPreviews: [] }],
		["POST", `/templates/${manifest}/blacklist/true`],
		["POST", "/templates/restore", { templateManifestRid: manifest }],
		["DELETE", "/templates/delete", { templateManifestRid: manifest }],
		["POST", "/templates/set-template-instance-lock-state", { templateInstanceRid: rid, lockState: "LOCKED" }],
		["POST", "/templates/set-deployed-resources-mutability-state", { templateInstanceRid: rid, resourcesMutabilityStates: {} }],
		["POST", "/templates/sync-deployed-async", { deployedTemplateInstanceRid: rid }],
		["POST", "/templates/update-template-instance-configuration-for-template-instance", { templateInstanceConfiguration: { templateInstanceRid: rid } }],
		["POST", "/templates/post-deploy-action-results-for-template-instances", { templateInstanceRids: [rid] }],
		["DELETE", "/templates/delete-instances", { templateInstanceRids: [rid], deleteResourceAction: "DELETE" }],
	];
	for (const [method, path, data] of refused) expect([path, (await call(bob, method, path, data)).status]).toEqual([path, 404]);
	expect((await call(bob, "GET", "/templates/deployed/status")).data.some((item: { instanceRid: string }) => item.instanceRid === rid)).toBe(false);
	const kept = await call(alice, "GET", `/templates/deployed/${rid}`);
	expect(kept.data.lockState).toBe("UNLOCKED");
	expect(byRid(instance.rootRid)).toBeDefined();
	const metadata = await call(alice, "GET", `/templates/manifests/${manifest}`);
	expect(metadata.data.isBlacklisted).toBe(false);
	expect((await call(alice, "GET", `/templates/${manifest}/changelogs`)).data[0].markdownContent).toBe("");
});

test("installation reads carry the fields the templates app iterates over", async () => {
	const { instance, source, second } = await install({ mappedInputs: { "ri.in.main.x.1": "ri.in.main.x.2" }, postDeployActions: [{ type: "runBuildSchedulesAction", runBuildSchedulesAction: { scheduleRids: {} } }] });
	const rid = instance.instanceRid;
	await call(alice, "POST", "/templates/set-deployed-resources-mutability-state", { templateInstanceRid: rid, resourcesMutabilityStates: { [source]: "MUTABLE" } });
	const { data } = await call(alice, "GET", `/templates/deployed/${rid}`);
	expect(data.resourcesMutabilityStates).toEqual({ [source]: "MUTABLE" });
	expect(data.inputs).toEqual(["ri.in.main.x.2"]);
	expect(data.postDeployActions).toEqual([{ type: "runBuildSchedulesAction", runBuildSchedulesAction: { scheduleRids: {} } }]);
	expect(data.lastUpdatedTimestamp).toBe(data.updatedTimestamp);
	const status = await call(alice, "GET", `/templates/deployed/status?templateInstanceRids=${rid}`);
	expect(status.data).toHaveLength(1);
	expect(status.data[0].deployResponses.map((item: { artifactRid: string; resourceRid: string; status: string }) => [item.artifactRid, item.resourceRid, item.status])).toEqual(
		[source, second].map((artifact) => [artifact, instance.artifactMappings[artifact], "SUCCESS"]),
	);
});

test("the activity log records each change with its versions", async () => {
	const { instance, manifest, source } = await install();
	const rid = instance.instanceRid;
	const next = await call(alice, "POST", "/templates/update-created-v2", { templateManifestRid: manifest, templateVersion: "2.0", artifactPreviews: [{ rid: source }] });
	const accepted = await call(alice, "POST", "/templates/update-deployed-async", { deployedTemplateInstanceRid: rid, newTemplateManifestRid: next.data.templateManifestRid });
	expect(accepted.data.deployState).toBe("IN_PROGRESS");
	expect((await call(alice, "GET", `/templates/deployed/${rid}`)).data.deployState).toBe("SUCCESS");
	await call(alice, "POST", "/templates/set-template-instance-lock-state", { templateInstanceRid: rid, lockState: "LOCKED", lockStateChangeComment: "freeze" });
	const locked = await call(alice, "POST", "/templates/sync-deployed-async", { deployedTemplateInstanceRid: rid });
	expect(locked.status).toBe(409);
	expect(locked.data.errorName).toBe("FoundryTemplates:TemplateInstanceLocked");
	const { data } = await call(alice, "GET", `/templates/${rid}/activitylogs`);
	expect(data.map((item: { activity: string; previousVersion: string | null; resultingVersion: string }) => [item.activity, item.previousVersion, item.resultingVersion])).toEqual([
		["LOCK", null, "2.0"],
		["UPDATE_DEPLOYED", "1.0", "2.0"],
		["DEPLOY", null, "1.0"],
	]);
	expect(data[0].comment).toBe("freeze");
	expect(data[0].userId).toBe(alice.id);
});

test("sync previews resolve the installed manifest and keep excluded artifacts", async () => {
	const { instance, source, second } = await install();
	const excluded = await call(alice, "POST", "/templates/sync-deployed", { deployedTemplateInstanceRid: instance.instanceRid, excludedArtifacts: [second], excludedInputs: [], mappedInputs: {} });
	expect(excluded.status).toBe(200);
	const preview = await call(alice, "POST", "/templates/preview-sync-deployed-v2", { deployedTemplateInstanceRid: instance.instanceRid, mappedInputs: {}, excludedInputs: [] });
	expect(preview.status).toBe(200);
	expect(preview.data.resourcePreviews[0].artifactManifest.artifactRid).toBe(source);
	expect(preview.data.excludedArtifacts).toEqual([second]);
});

test("mapping overrides sent by the deploy wizard are applied and planned", async () => {
	const { instance, manifest, source, second, target } = await install();
	const existing = add("foundry.main.dataset", "dataset", target);
	const artifactMappingOverrides = {
		[source]: { overriddenRid: existing, ignoreExistingResource: false },
		[second]: { overriddenRid: null, ignoreExistingResource: true },
	};
	const request = { deployedTemplateInstanceRid: instance.instanceRid, templateManifestRid: manifest, artifactMappingOverrides };
	const { resourceDeployPlans } = (await call(alice, "POST", "/templates/get-deploy-plan", request)).data.deployPlan;
	expect(resourceDeployPlans[source].deployAction).toBe("UPDATE_OVERRIDDEN");
	expect(resourceDeployPlans[second].deployAction).toBe("DEPLOY_NEW");
	const updated = await call(alice, "POST", "/templates/sync-deployed", request);
	expect(updated.data.artifactMappings[source]).toBe(existing);
	expect(updated.data.artifactMappings[second]).not.toBe(instance.artifactMappings[second]);
	expect(byRid(updated.data.artifactMappings[second])?.parent).toBe(instance.rootRid);
});

test("deploying into an existing folder reuses it and deleting the installation keeps it", async () => {
	const { manifest, source } = await install();
	const folder = add("compass.main.folder", "compass-folder", "ri.compass.main.folder.0");
	const mine = add("foundry.main.dataset", "dataset", folder);
	const { data } = await call(alice, "POST", "/templates/deploy-async-v2", { type: "EXISTING", parentRid: folder, rootResourceName: null, templateManifestRid: manifest });
	expect(data.rootRid).toBe(folder);
	expect(byRid(data.artifactMappings[source])?.parent).toBe(folder);
	const removed = await call(alice, "DELETE", "/templates/delete-instances", { templateInstanceRids: [data.instanceRid], deleteResourceAction: "DELETE" });
	expect(removed.data.results[0].result).toBe("SUCCESS");
	expect(childrenOf(folder).map((item) => item.rid)).toEqual([mine]);
});

test("post deploy actions build the datasets selected by artifact rid", async () => {
	const { instance, source, second } = await install({ postDeployActions: [] });
	const selected = { type: "buildDatasetsAction", buildDatasetsAction: { datasetRids: { [source]: true, [second]: false }, fullBuild: false, force: false } };
	await call(alice, "POST", "/templates/sync-deployed", { deployedTemplateInstanceRid: instance.instanceRid, postDeployActions: [selected] });
	const { data } = await call(alice, "GET", `/templates/${instance.instanceRid}/post-deploy-action-results`);
	expect(data.results.map((item: { type: string }) => item.type)).toEqual(["ridPostDeployActionResult"]);
});

test("role enforcement keeps users without a grant or an organization away from templates and installations", async () => {
	const account = await createUser({ username: `tpl-carol-${suffix}`, isAdmin: false });
	const author = await createUser({ username: `tpl-dora-${suffix}`, isAdmin: false });
	const dora: CurrentUser = { id: author.id, username: author.username, displayName: "dora", email: "", isAdmin: false };
	const { manifest, instance } = await install({}, dora);
	const carol: CurrentUser = { id: account.id, username: account.username, displayName: "carol", email: "", isAdmin: false };
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const attempts: [string, string, unknown?][] = [
			["GET", `/templates/manifests/${manifest}`],
			["GET", `/templates/deployed/${instance.instanceRid}`],
			["POST", "/templates/set-template-instance-lock-state", { templateInstanceRid: instance.instanceRid, lockState: "LOCKED" }],
			["DELETE", "/templates/delete-instances", { templateInstanceRids: [instance.instanceRid], deleteResourceAction: "DELETE" }],
		];
		for (const [method, path, data] of attempts) {
			const { status } = await call(carol, method, path, data);
			expect([path, status === 403 || status === 404]).toEqual([path, true]);
		}
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
	expect(byRid(instance.rootRid)).toBeDefined();
	expect((await call(dora, "GET", `/templates/deployed/${instance.instanceRid}`)).data.lockState).toBe("UNLOCKED");
});
