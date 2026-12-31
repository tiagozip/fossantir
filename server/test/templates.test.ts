import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AccessDeniedError } from "../lib/access";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { byRid, childrenOf, resources } from "../lib/store";
import templates from "../services/foundry-templates";

const api = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/foundry-templates/api${path}`);
	const response = await templates.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const shell = readFileSync(
	join(import.meta.dir, "..", "shells", "templates.html"),
	"utf8",
);

test("templates shell boots the templates entry manifests", () => {
	expect(shell).toContain(
		'name="x-workspace-current-application-name" content="templates"',
	);
	const match = shell.match(
		/name="x-workspace-entry-manifests" content="([^"]*)"/,
	);
	const manifests = JSON.parse(
		(match?.[1] ?? "[]").replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
	);
	const casUrls: string[] = manifests.flatMap(
		(manifest: { scripts?: { casUrl?: string }[] }) =>
			(manifest.scripts ?? []).map((script) => script.casUrl ?? ""),
	);
	expect(casUrls.length).toBeGreaterThan(5);
	expect(shell).not.toContain("code-templates-app");
	const bundles = join(import.meta.dir, "..", "..", "bundles", "frontend");
	if (!existsSync(bundles)) return;
	for (const casUrl of casUrls.filter((url) => url.endsWith(".js")))
		expect(existsSync(join(bundles, casUrl.split("/").pop() ?? ""))).toBe(true);
});

const seedFolder = () => {
	const stamp = new Date().toISOString();
	const root = `ri.compass.main.folder.tpl-${crypto.randomUUID()}`;
	resources.push(
		{
			rid: root,
			name: `src-${root.slice(-6)}`,
			type: "compass-folder",
			parent: "ri.compass.main.folder.proj-demo",
			createdBy: "test",
			createdAt: stamp,
			updatedAt: stamp,
		},
		{
			rid: `${root}-ds`,
			name: "orders",
			type: "dataset",
			parent: root,
			createdBy: "test",
			createdAt: stamp,
			updatedAt: stamp,
		},
	);
	return root;
};

test("templates preview, create, version, configure and delete", async () => {
	const root = seedFolder();
	const preview = await (
		await api("GET", `/templates/${encodeURIComponent(root)}/preview-create-v2`)
	).json();
	expect(preview.artifactPreviews).toHaveLength(1);
	expect(preview.artifactPreviews[0]).toMatchObject({
		rid: `${root}-ds`,
		status: "NEW",
		deployable: true,
	});

	const missing = await api("GET", "/templates/ri.nope/preview-create-v2");
	expect(missing.status).toBe(404);

	const name = `tpl-${crypto.randomUUID().slice(0, 8)}`;
	const created = await api("POST", "/templates/create-v2", {
		artifactPreviews: preview.artifactPreviews,
		parentRid: "ri.compass.main.folder.proj-demo",
		rootRid: root,
		templateName: name,
		templateDescription: "demo",
		templateRid: "ignored",
	});
	expect(created.status).toBe(200);
	const first = await created.json();
	expect(first.templateVersion).toBe("1.0");
	expect(first.defaultDeployTargetName).toBe(name);
	expect(first.artifactManifestRids).toEqual([`${root}-ds`]);
	expect(byRid(first.templateRid)?.type).toBe("template");
	expect(
		childrenOf("ri.compass.main.folder.proj-demo").some(
			(item) => item.rid === first.templateRid,
		),
	).toBe(true);

	const bundle = await api("POST", "/templates/generate-template-bundle", {
		templateManifestRid: first.templateManifestRid,
		templateRid: first.templateRid,
	});
	expect(bundle.status).toBe(200);
	expect(bundle.headers.get("content-type")).toBe("application/octet-stream");
	const bytes = new Uint8Array(await bundle.arrayBuffer());
	expect([...bytes.slice(0, 2)]).toEqual([0x1f, 0x8b]);
	const files = await new Bun.Archive(bytes).files();
	expect(await files.get("manifest.json")?.json()).toMatchObject({
		templateManifestRid: first.templateManifestRid,
		templateRid: first.templateRid,
		templateVersion: "1.0",
		artifacts: [{ rid: `${root}-ds`, relativePath: "orders" }],
	});
	const mismatch = await api("POST", "/templates/generate-template-bundle", {
		templateManifestRid: first.templateManifestRid,
		templateRid: "ri.foundry-templates.main.template.unknown",
	});
	expect(mismatch.status).toBe(404);
	expect((await mismatch.json()).errorName).toBe("FoundryTemplates:ManifestNotFound");

	const duplicate = await api("POST", "/templates/create-v2", {
		artifactPreviews: [],
		parentRid: "ri.compass.main.folder.proj-demo",
		rootRid: root,
		templateName: name,
	});
	expect(duplicate.status).toBe(409);
	const noName = await api("POST", "/templates/create-v2", {
		artifactPreviews: [],
		parentRid: "ri.compass.main.folder.proj-demo",
		rootRid: root,
		templateName: " ",
	});
	expect(noName.status).toBe(400);
	const foreign = await api("POST", "/templates/create-v2", {
		artifactPreviews: [{ rid: "ri.foundry.main.dataset.other" }],
		parentRid: "ri.compass.main.folder.proj-demo",
		rootRid: root,
		templateName: `${name}-b`,
	});
	expect(foreign.status).toBe(400);

	const deploy = await (
		await api("GET", `/templates/${first.templateManifestRid}/preview-deploy`)
	).json();
	expect(deploy.resourcePreviews[0].artifactManifest.artifactRid).toBe(
		`${root}-ds`,
	);

	const list = await (
		await api("GET", `/templates/${first.templateRid}/manifestsMetadata`)
	).json();
	expect(list).toHaveLength(1);

	const stamp = new Date().toISOString();
	resources.push({
		rid: `${root}-new`,
		name: "customers",
		type: "dataset",
		parent: root,
		createdBy: "test",
		createdAt: stamp,
		updatedAt: stamp,
	});
	const update = await (
		await api("POST", "/templates/preview-update-created", {
			templateManifestRid: first.templateManifestRid,
		})
	).json();
	expect(update.map((item: { status: string }) => item.status).sort()).toEqual([
		"NEW",
		"UNCHANGED",
	]);

	const second = await (
		await api("POST", "/templates/update-created-v2", {
			artifactPreviews: update,
			changelogEntryString: "added customers",
			templateManifestRid: first.templateManifestRid,
			templateVersion: "1.1",
		})
	).json();
	expect(second.artifactManifestRids).toHaveLength(2);
	expect(second.defaultDeployTargetName).toBe(name);
	expect(second.templateRid).toBe(first.templateRid);
	const again = await api("POST", "/templates/update-created-v2", {
		artifactPreviews: update,
		templateManifestRid: first.templateManifestRid,
		templateVersion: "1.1",
	});
	expect(again.status).toBe(409);

	const logs = await (
		await api("GET", `/templates/${second.templateManifestRid}/changelogs`)
	).json();
	expect(logs[0].markdownContent).toBe("added customers");

	await api("POST", `/templates/${second.templateManifestRid}/blacklist/true`);
	const latest = await (
		await api("GET", `/templates/${first.templateRid}/latestManifestMetadata`)
	).json();
	expect(latest.templateVersion).toBe("1.0");
	const withBlacklist = await (
		await api("GET", `/templates/${first.templateRid}/manifestsWithBlacklist`)
	).json();
	expect(
		withBlacklist.find(
			(item: { templateVersion: string }) => item.templateVersion === "1.1",
		).isBlacklisted,
	).toBe(true);

	const config = await (
		await api(
			"GET",
			`/templates/get-template-configuration-for-template/${first.templateRid}`,
		)
	).json();
	expect(config.deploymentConfiguration.automatedUpgradesEnabled).toBe(false);
	await api("POST", "/templates/update-template-configuration-for-template", {
		templateConfiguration: {
			templateRid: first.templateRid,
			deploymentConfiguration: { automatedUpgradesEnabled: true },
		},
	});
	const changed = await (
		await api(
			"GET",
			`/templates/get-template-configuration-for-template/${first.templateRid}`,
		)
	).json();
	expect(changed.deploymentConfiguration).toMatchObject({
		automatedUpgradesEnabled: true,
		allowMajorVersionChanges: false,
	});

	const gone = await api("DELETE", "/templates/delete", {
		templateManifestRid: first.templateManifestRid,
	});
	expect(gone.status).toBe(200);
	expect(byRid(first.templateRid)?.type).toBe("template");
	await api("DELETE", "/templates/delete", {
		templateManifestRid: second.templateManifestRid,
	});
	expect(byRid(first.templateRid)).toBeUndefined();
	const after = await api(
		"GET",
		`/templates/manifests/${first.templateManifestRid}`,
	);
	expect(after.status).toBe(404);
});

test("templates missing template reads 404 instead of crashing the bundle path", async () => {
	const missingMetadata = await api("GET", "/templates/ri.x/manifestsMetadata");
	expect(missingMetadata.status).toBe(404);
	expect((await missingMetadata.json()).errorName).toBe(
		"FoundryTemplates:TemplateNotFound",
	);

	const missingConfig = await api(
		"GET",
		"/templates/get-template-configuration-for-template/ri.x",
	);
	expect(missingConfig.status).toBe(200);
	expect((await missingConfig.json()).deploymentConfiguration).toMatchObject({
		automatedUpgradesEnabled: false,
	});
});

test("templates deploy, read, lock and upgrade an instance", async () => {
	const root = seedFolder();
	const preview = await (
		await api("GET", `/templates/${encodeURIComponent(root)}/preview-create-v2`)
	).json();
	const created = await (
		await api("POST", "/templates/create-v2", {
			artifactPreviews: preview.artifactPreviews,
			parentRid: "ri.compass.main.folder.proj-demo",
			rootRid: root,
			templateName: `deploy-${crypto.randomUUID().slice(0, 8)}`,
		})
	).json();
	const plan = await (
		await api("POST", "/templates/get-deploy-plan", {
			templateManifestRid: created.templateManifestRid,
		})
	).json();
	expect(
		plan.deployPlan.resourceDeployPlans[`${root}-ds`].deployAction,
	).toBe("DEPLOY_NEW");

	const deployed = await (
		await api("POST", "/templates/deploy-async-v2", {
			parentRid: "ri.compass.main.folder.proj-demo",
			rootResourceName: "installed template",
			templateManifestRid: created.templateManifestRid,
		})
	).json();
	expect(deployed.deployState).toBe("SUCCESS");
	expect(deployed.lockState).toBe("UNLOCKED");
	expect(byRid(deployed.rootRid)?.name).toBe("installed template");
	expect(Object.keys(deployed.artifactMappings)).toEqual([`${root}-ds`]);
	expect(byRid(deployed.artifactMappings[`${root}-ds`])?.parent).toBe(
		deployed.rootRid,
	);

	const got = await (
		await api("GET", `/templates/deployed/${deployed.instanceRid}`)
	).json();
	expect(got.instanceRid).toBe(deployed.instanceRid);
	const byTemplate = await (
		await api("GET", `/templates/template/${created.templateRid}/deployed`)
	).json();
	expect(byTemplate.map((item: { instanceRid: string }) => item.instanceRid)).toContain(
		deployed.instanceRid,
	);
	const metadata = await (
		await api("GET", `/templates/template/${created.templateRid}/instances/metadata`)
	).json();
	expect(metadata[0].templateManifestRid).toBe(created.templateManifestRid);
	const statuses = await (await api("GET", "/templates/deployed/status")).json();
	expect(statuses.map((item: { instanceRid: string }) => item.instanceRid)).toContain(
		deployed.instanceRid,
	);

	const locked = await (
		await api("POST", "/templates/set-template-instance-lock-state", {
			lockState: "LOCKED",
			templateInstanceRid: deployed.instanceRid,
		})
	).json();
	expect(locked.lockState).toBe("LOCKED");
	const activities = await (
		await api("GET", `/templates/${deployed.instanceRid}/activitylogs`)
	).json();
	expect(activities[0].templateInstanceRid).toBe(deployed.instanceRid);

	const update = await (
		await api("POST", "/templates/preview-update-created", {
			templateManifestRid: created.templateManifestRid,
		})
	).json();
	const second = await (
		await api("POST", "/templates/update-created-v2", {
			artifactPreviews: update,
			templateManifestRid: created.templateManifestRid,
			templateVersion: "2.0",
		})
	).json();
	await api("POST", "/templates/set-template-instance-lock-state", {
		lockState: "UNLOCKED",
		templateInstanceRid: deployed.instanceRid,
	});
	const upgrade = await (
		await api("POST", "/templates/upgrade-template-instances-to-target", {
			templateRid: created.templateRid,
			templateInstanceRidsToUpgrade: [deployed.instanceRid],
			targetTemplateManifestRid: second.templateManifestRid,
			allowMajorVersionsChange: false,
			allowDowngrades: false,
		})
	).json();
	expect(upgrade.deployedTemplateInstancesToUpgrade).toEqual([]);
	const upgradeRequest = {
		templateRid: created.templateRid,
		templateInstanceRidsToUpgrade: [deployed.instanceRid],
		targetTemplateManifestRid: second.templateManifestRid,
		allowMajorVersionsChange: true,
		allowDowngrades: false,
	};
	const upgraded = await (await api("POST", "/templates/upgrade-template-instances-to-target", upgradeRequest)).json();
	expect(upgraded.deployedTemplateInstancesToUpgrade.map((item: { instanceRid: string }) => item.instanceRid)).toEqual([deployed.instanceRid]);
	expect((await (await api("GET", `/templates/deployed/${deployed.instanceRid}`)).json()).templateVersion).toBe("2.0");
	const downgrade = { ...upgradeRequest, targetTemplateManifestRid: created.templateManifestRid };
	expect((await (await api("POST", "/templates/upgrade-template-instances-to-target", downgrade)).json()).deployedTemplateInstancesToUpgrade).toEqual([]);
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const user = await createUser({ username: `tpl-other-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
		const refused = await userContext.run({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false }, () =>
			api("POST", "/templates/upgrade-template-instances-to-target", { ...downgrade, allowDowngrades: true }).catch((error) => error),
		);
		expect(refused).toBeInstanceOf(AccessDeniedError);
	} finally {
		delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	}
	expect((await (await api("GET", `/templates/deployed/${deployed.instanceRid}`)).json()).templateVersion).toBe("2.0");

	const instance = await api("GET", "/templates/deployed/ri.x");
	expect(instance.status).toBe(404);
	expect((await instance.json()).errorName).toBe(
		"FoundryTemplates:InstanceNotFound",
	);
});

test("templates operations return conjure 404s for missing targets and routes", async () => {
	for (const [method, path, errorName] of [
		["POST", "/templates/generate-template-bundle", "FoundryTemplates:ManifestNotFound"],
		["GET", "/templates/ri.x/export", "FoundryTemplates:ManifestNotFound"],
		["POST", "/templates/import", "Compass:NotFound"],
		["POST", "/templates/restore", "FoundryTemplates:ManifestNotFound"],
		["POST", "/templates/set-template-instance-input-source-folders", "FoundryTemplates:InstanceNotFound"],
		["POST", "/templates/set-template-instance-input-placeholders-folder", "FoundryTemplates:InstanceNotFound"],
		["GET", "/templates/nothing/at/all/here", "Default:NotFound"],
	] as const) {
		const response = await api(method, path, {});
		expect(response.status).toBe(404);
		expect((await response.json()).errorName).toBe(errorName);
	}
});

test("templates deleting instances with an empty request returns no results", async () => {
	const response = await api("DELETE", "/templates/delete-instances", {});
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ results: [] });
});
