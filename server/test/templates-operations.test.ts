import { expect, test } from "bun:test";
import { pg } from "../db";
import { byRid, resources, schemas } from "../lib/store";
import { buildRuns } from "../lib/build-runs";
import templates from "../services/foundry-templates";

const api = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost/foundry-templates/api${path}`);
	const response = await templates.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	expect(response.status).toBe(200);
	return response.json();
};

test("template operations use manifests, installations and resource state", async () => {
	const root = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const source = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({rid: root, name: "source", type: "compass-folder", parent: "ri.compass.main.folder.proj-demo", createdBy: "test", createdAt: stamp, updatedAt: stamp}, {rid: source, name: "orders", type: "dataset", parent: root, createdBy: "test", createdAt: stamp, updatedAt: stamp});
	const created = await api("POST", "/templates/create-v2", { rootRid: root, parentRid: root, templateName: "pack", artifactPreviews: [{rid: source}] });
	const manifest = created.templateManifestRid;
	expect((await api("GET", `/templates/manifests/${manifest}`)).resourcePreviews[0].artifactManifest.artifactRid).toBe(source);
	expect((await api("GET", `/templates/${created.templateRid}/manifestMetadata?templateVersion=1.0`)).templateManifestRid).toBe(manifest);
	expect((await api("GET", `/templates/${created.templateRid}/manifests`)).map((m: {templateManifestRid: string}) => m.templateManifestRid)).toEqual([manifest]);
	expect((await api("GET", `/templates/${created.templateRid}/manifestsAnyStatus`)).map((m: {templateManifestRid: string}) => m.templateManifestRid)).toEqual([manifest]);
	expect((await api("POST", "/templates/update-changelog-entry", {templateManifestRid: manifest, markdownContent: "new release"})).markdownContent).toBe("new release");
	const request = { parentRid: root, templateManifestRid: manifest };
	const instance = await api("POST", "/templates/deploy", request);
	const asyncInstance = await api("POST", "/templates/deploy-async", request);
	expect(byRid(asyncInstance.rootRid)?.parent).toBe(root);
	const existing = await api("POST", "/templates/create-deployed-instance-from-existing-resources", {...request, artifactMappingOverrides: instance.artifactMappings});
	expect(existing.artifactMappings).toEqual(instance.artifactMappings);
	const rid = instance.instanceRid;
	const mapped = instance.artifactMappings[source];
	expect((await api("GET", `/templates/manifest/${manifest}/deployed`)).map((i: {instanceRid: string}) => i.instanceRid)).toContain(rid);
	expect((await api("GET", `/templates/${rid}/preview-sync-deployed`)).resourcePreviews[0].artifactManifest.artifactRid).toBe(source);
	expect((await api("GET", `/templates/${manifest}/template-instance/${rid}/preview-update-deployed`)).deployedTemplateInstanceRid).toBe(rid);
	for (const path of ["/templates/preview-deploy-v2", "/templates/preview-sync-deployed-v2", "/templates/preview-update-deployed-v2"]) {
		const preview = await api("POST", path, {templateManifestRid: manifest, newTemplateManifestRid: manifest, deployedTemplateInstanceRid: rid});
		expect(preview.resourcePreviews[0].artifactManifest.artifactRid).toBe(source);
	}
	for (const path of ["/templates/get-deployable-artifacts-given-exluded-artifacts", "/templates/get-deployable-artifacts-given-exluded-artifacts-v2"]) {
		expect((await api("POST", path, {templateManifestRid: manifest, excludedArtifacts: [source]})).excludedArtifacts).toEqual([source]);
		expect((await api("POST", path, {templateManifestRid: manifest, excludedArtifacts: []})).deployableArtifacts).toEqual([source]);
	}
	expect((await api("POST", "/templates/detect-existing-resources", {templateManifestRid: manifest, installationRootRid: instance.rootRid, artifactRidsToDetect: [source]})).detectedOverrides[source]).toBe(mapped);
	expect(await api("POST", `/templates/external-resources/${instance.rootRid}`, [source, mapped])).toEqual([source]);
	for (const [target, valid] of [[mapped, true], [root, false]] as const)
		expect((await api("POST", "/templates/validate-input-mapping", {templateManifestRid: manifest, inputArtifactRid: source, mappedRid: target})).mappingIsValid).toBe(valid);
	const placeholders = await api("POST", "/templates/create-unmapped-input-datasets", {rootFolderRid: instance.rootRid, unmappedInputs: {input: {datasetName: "placeholder", schema: {fields: [{name: "id", type: "STRING"}]}}}});
	expect(byRid(placeholders.createdDatasets.input)?.name).toBe("placeholder");
	expect(schemas.find((s) => s.datasetRid === placeholders.createdDatasets.input)?.fields[0].name).toBe("id");
	await api("POST", "/templates/set-template-instance-input-source-folders", {templateInstanceRid: rid, inputSourceFolders: [root]});
	await api("POST", "/templates/set-template-instance-input-placeholders-folder", {templateInstanceRid: rid, inputPlaceholdersFolder: instance.rootRid});
	const saved = await api("GET", `/templates/deployed/${rid}`);
	expect(saved.inputSourceFolders).toEqual([root]);
	expect(saved.inputPlaceholdersFolder).toBe(instance.rootRid);
	await api("POST", "/templates/set-deployed-resources-mutability-state", {templateInstanceRid: rid, resourcesMutabilityStates: {[mapped]: "MUTABLE"}});
	expect((await api("GET", `/templates/deployed/${rid}`)).resourceMutability[mapped]).toBe("MUTABLE");
	const deployedResource = byRid(mapped);
	expect(deployedResource).toBeDefined();
	if (deployedResource) deployedResource.name = "changed";
	expect((await api("POST", "/templates/get-deployed-resources-modifications", {templateInstanceRid: rid})).resourcesModifications[mapped].modifications[0].description).toBe("Resource renamed");
	await api("POST", "/templates/update-template-instance-configuration-for-template-instance", {templateInstanceConfiguration: {templateInstanceRid: rid, templateDeploymentConfiguration: {automatedUpgradesEnabled: true}}});
	expect((await api("GET", `/templates/get-template-instance-configuration-for-template-instance/${rid}`)).templateDeploymentConfiguration.automatedUpgradesEnabled).toBe(true);
	const second = await api("POST", "/templates/update-created-v2", {templateManifestRid: manifest, templateVersion: "2.0", artifactPreviews: [{rid: source}]});
	for (const path of ["/templates/update-deployed", "/templates/update-deployed-async"]) {
		const update = { deployedTemplateInstanceRid: rid, newTemplateManifestRid: second.templateManifestRid };
		expect((await api("POST", path, path.endsWith("async") ? {updateDeployedTemplateRequest: update} : update)).templateVersion).toBe("2.0");
	}
	for (const path of ["/templates/sync-deployed", "/templates/sync-deployed-async"])
		expect((await api("POST", path, {deployedTemplateInstanceRid: rid})).artifactMappings[source]).toBe(mapped);
	await api("POST", "/templates/sync-deployed", {deployedTemplateInstanceRid: rid, postDeployActions: [{type: "buildDatasetsAction", buildDatasetsAction: {datasetRids: [mapped]}}]});
	const results = await api("GET", `/templates/${rid}/post-deploy-action-results`);
	expect(results.results[0].ridPostDeployActionResult.rid).toStartWith("ri.foundry.main.build.");
	expect(buildRuns.find((run) => run.buildRid === results.results[0].ridPostDeployActionResult.rid)?.datasetRid).toBe(mapped);
	expect((await api("POST", "/templates/post-deploy-action-results-for-template-instances", {templateInstanceRids: [rid]})).results[rid]).toEqual(results);
	expect((await api("GET", `/templates/${rid}/get-template-instance-operation-progress`)).overallProgress).toEqual({processedTaskCount: 1, totalTaskCount: 1});
	expect((await api("GET", `/templates/${results.results[0].ridPostDeployActionResult.rid}/get-task-progress`)).status).toBe("SUCCEEDED");
	expect((await api("GET", `/templates/${rid}/buildSchedulesForDeployedTemplateInstance`)).schedules).toEqual([]);
	const persisted = await pg`select * from templates_instances where instance_rid = ${rid}`;
	expect(persisted[0].template_version).toBe("2.0");
	expect(persisted[0].input_source_folders).toEqual([root]);
	const deleted = await api("DELETE", "/templates/delete-instances", {templateInstanceRids: [rid, asyncInstance.instanceRid, existing.instanceRid], deleteResourceAction: "KEEP"});
	expect(deleted.results.map((r: {result: string}) => r.result)).toEqual(["SUCCESS", "SUCCESS", "SUCCESS"]);
	expect((await api("GET", `/templates/manifest/${manifest}/deployed`)).length).toBe(0);
	expect(await pg`select instance_rid from templates_instances where instance_rid = ${rid}`).toHaveLength(0);
	expect(await pg`select instance_rid from templates_instance_configs where instance_rid = ${rid}`).toHaveLength(0);
	expect(byRid(instance.rootRid)).toBeDefined();
	const preview = await api("POST", "/templates/preview-multi-deploy", {deployRequests: [request, {...request, templateManifestRid: second.templateManifestRid}]});
	expect(preview.previews.map((p: {templateManifestRid: string}) => p.templateManifestRid)).toEqual([manifest, second.templateManifestRid]);
	for (const path of ["/templates/multi-deploy", "/templates/multi-deploy-v2"]) {
		const multi = await api("POST", path, {deployRequests: [request, {...request, templateManifestRid: second.templateManifestRid}]});
		expect(multi.instances.map((i: {templateVersion: string}) => i.templateVersion)).toEqual(["1.0", "2.0"]);
	}
	await api("POST", `/templates/${second.templateManifestRid}/blacklist/true`);
	expect((await api("POST", "/templates/restore", {templateManifestRid: second.templateManifestRid})).isBlacklisted).toBe(false);
	const url = new URL(`http://localhost/foundry-templates/api/templates/${manifest}/export`);
	const exported = await templates.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	expect(exported.status).toBe(200);
	const bytes = await exported.arrayBuffer();
	expect(bytes.byteLength).toBeGreaterThan(20);
	const importUrl = new URL(`http://localhost/foundry-templates/api/templates/import?parent=${root}&filename=pack.template.tgz`);
	const imported = await templates.handle({ req: new Request(importUrl, { method: "POST", body: bytes }), url: importUrl, path: importUrl.pathname, method: "POST", body: async () => ({}) });
	expect(imported.status).toBe(200);
	const importedManifest = await imported.json();
	expect(importedManifest.templateRid).not.toBe(created.templateRid);
	expect(importedManifest.artifactManifestRids).toEqual([source]);
	expect(byRid(importedManifest.templateRid)?.parent).toBe(root);
	expect((await api("GET", `/templates/manifests/${importedManifest.templateManifestRid}`)).resourcePreviews[0].artifactManifest.artifactRid).toBe(source);
});
