import { expect, test } from "bun:test";
import { pg } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost/foundry-templates/api${path}`);
	const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("ontology entity migration previews mapped resources and persists migration inputs", async () => {
	await loadServices();
	const root = `ri.compass.main.folder.migration-${crypto.randomUUID()}`;
	const artifact = `ri.foundry.main.dataset.migration-${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push(
		{ rid: root, name: "migration root", type: "compass-folder", parent: "ri.compass.main.folder.proj-demo", createdBy: "test", createdAt: stamp, updatedAt: stamp },
		{ rid: artifact, name: "migration input", type: "dataset", parent: root, createdBy: "test", createdAt: stamp, updatedAt: stamp },
	);
	const template = await (await call("/templates/create-v2", { rootRid: root, parentRid: root, templateName: `migration-${crypto.randomUUID()}`, artifactPreviews: [{ rid: artifact }] })).json();
	const instance = await (await call("/templates/deploy", { parentRid: root, templateManifestRid: template.templateManifestRid })).json();
	const sourceOntologyRid = "ri.ontology.main.ontology.source";
	const targetOntologyRid = "ri.ontology.main.ontology.target";
	const migration = { templateInstanceRid: instance.instanceRid, sourceOntologyRid, targetOntologyRid };
	const preview = await (await call("/templates/migrate-entities/preview", { individualPreviewEntityMigrationRequests: [{ type: "previewOntologyMigrationRequest", previewOntologyMigrationRequest: migration }] })).json();
	const generated = preview.individualPreviewEntityMigrationResponses[0].previewOntologyMigrationResponse.templatesGeneratedOntologyResources;
	const mapped = instance.artifactMappings[artifact];
	expect(generated).toEqual([{ rid: mapped, displayName: "migration input", sourceRid: artifact }]);
	const changed = await (await call("/templates/migrate-entities/change-ontology-input", { individualChangeOntologyInputRequests: [{ changeOntologyInputRequest: migration }] })).json();
	expect(changed.individualChangeOntologyInputResponses[0].changeOntologyInputResponse.resourcePreviews).toEqual(generated);
	const migrated = await (await call("/templates/migrate-entities/migrate", { individualEntityMigrationRequests: [{ type: "migrateOntologyRequest", migrateOntologyRequest: migration }] })).json();
	expect(migrated.individualEntityMigrationResponses[0].migrateOntologyResponse.migratedResourceRids).toEqual([mapped]);
	const [stored] = await pg`select mapped_inputs from templates_instances where instance_rid = ${instance.instanceRid}`;
	expect(stored.mapped_inputs[sourceOntologyRid]).toBe(targetOntologyRid);
	const missing = await call("/templates/migrate-entities/preview", { individualPreviewEntityMigrationRequests: [{ previewOntologyMigrationRequest: { ...migration, templateInstanceRid: "missing" } }] });
	expect(missing.status).toBe(404);
});
