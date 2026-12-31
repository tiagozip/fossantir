import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.deploy-own-${suffix}`;
const elsewhere = `ri.compass.main.folder.deploy-out-${suffix}`;
const dataset = `ri.foundry.main.dataset.deploy-own-${suffix}`;
let owner: CurrentUser;
let outsider: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return { status: response.status, data: response.status === 204 ? null : await response.json() };
	});

beforeAll(async () => {
	await loadServices();
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(await createUser({ username: `deploy-owner-${suffix}` }));
	outsider = as(await createUser({ username: `deploy-out-${suffix}` }));
	const mine = createOrganization(`deploy-own-${suffix}`);
	const theirs = createOrganization(`deploy-out-${suffix}`);
	setOrganizationMembers(mine.rid, [owner.id]);
	setOrganizationMembers(theirs.rid, [outsider.id]);
	const stamp = new Date().toISOString();
	const add = (rid: string, type: string, parent: string, user: CurrentUser, organization: string) =>
		resources.push({ rid, name: rid, type, parent, createdBy: user.id, createdAt: stamp, updatedAt: stamp, organization } as never);
	add(project, "compass-project", "ri.compass.main.folder.0", owner, mine.rid);
	add(elsewhere, "compass-project", "ri.compass.main.folder.0", outsider, theirs.rid);
	add(dataset, "dataset", project, owner, mine.rid);
});

test("another organization cannot preview or change a template instance's ontology inputs", async () => {
	const api = "/foundry-templates/api/templates";
	const { data: template } = await call(owner, "POST", `${api}/create-v2`, { rootRid: project, parentRid: project, templateName: `own ${suffix}`, artifactPreviews: [{ rid: dataset }] });
	const { data: instance } = await call(owner, "POST", `${api}/deploy`, { parentRid: project, templateManifestRid: template.templateManifestRid });
	const migration = { templateInstanceRid: instance.instanceRid, sourceOntologyRid: "source-ontology", targetOntologyRid: "target-ontology" };
	const mapped = async () => (await pg`select mapped_inputs from templates_instances where instance_rid = ${instance.instanceRid}`)[0].mapped_inputs;
	const padding = Array.from({ length: 501 }, (_, index) => `ri.compass.main.folder.pad-${suffix}-${index}`);
	expect((await call(outsider, "POST", `${api}/migrate-entities/preview`, { padding, individualPreviewEntityMigrationRequests: [{ previewOntologyMigrationRequest: migration }] })).status).toBe(404);
	expect((await call(outsider, "POST", `${api}/migrate-entities/migrate`, { padding, individualEntityMigrationRequests: [{ migrateOntologyRequest: migration }] })).status).toBe(404);
	expect((await call(outsider, "POST", `${api}/migrate-entities/change-ontology-input`, { padding, individualChangeOntologyInputRequests: [{ changeOntologyInputRequest: migration }] })).status).toBe(404);
	expect(await mapped()).not.toHaveProperty("source-ontology");
	const missing = { ...migration, templateInstanceRid: "missing" };
	expect((await call(owner, "POST", `${api}/migrate-entities/migrate`, { individualEntityMigrationRequests: [{ migrateOntologyRequest: migration }, { migrateOntologyRequest: missing }] })).status).toBe(404);
	expect(await mapped()).not.toHaveProperty("source-ontology");
	expect((await call(owner, "POST", `${api}/migrate-entities/migrate`, { individualEntityMigrationRequests: [{ migrateOntologyRequest: migration }] })).status).toBe(200);
	expect((await mapped())["source-ontology"]).toBe("target-ontology");
});

test("updating an installation by name cannot take over the identity of another one", async () => {
	const api = "/marketplace/api/install-manager";
	const { data: mine } = await call(owner, "POST", `${api}/installations/create/block-set`, { namespaceRid: project, installationName: "alpha", blockSetVersionId: "v1" });
	const { data: theirs } = await call(outsider, "PUT", `${api}/namespaces/${elsewhere}/installations/beta/block-set`, { blockSetVersionId: "v2", installationRid: mine.rid });
	expect(theirs.rid).not.toBe(mine.rid);
	const found = (await call(owner, "POST", `${api}/installations/installation-rid/batch-get`, { installationRids: [mine.rid] })).data;
	expect(found.values).toHaveLength(1);
	expect(found.installations[mine.rid]).toMatchObject({ installationName: "alpha", blockSetVersionId: "v1" });
	const { data: again } = await call(owner, "PUT", `${api}/installations/put/block-set`, { namespaceRid: project, installationName: "alpha", rid: `ri.install-manager.main.installation.${crypto.randomUUID()}`, blockSetVersionId: "v3" });
	expect(again.rid).toBe(mine.rid);
	const listed = (await call(owner, "POST", `${api}/installations/list`, { namespaceRid: project })).data.installations;
	expect(listed.filter((item: { installationName: string }) => item.installationName === "alpha")).toHaveLength(1);
});

test("a map template can only be created from a workshop module the caller can edit", async () => {
	const moduleRid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: moduleRid, name: "module", type: "module", parent: project, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: resources.find((item) => item.rid === project)?.organization } as never);
	const padding = Array.from({ length: 501 }, (_, index) => `ri.compass.main.folder.pad-${suffix}-${index}`);
	const request = { name: `map ${suffix}`, parentFolderRid: moduleRid, mapTemplate: { layers: {} } };
	expect((await call(outsider, "POST", "/opus-server/api/map-template-v2", { padding, ...request })).status).toBeGreaterThanOrEqual(403);
	expect(resources.some((item) => item.name === request.name)).toBe(false);
	expect((await call(owner, "POST", "/opus-server/api/map-template-v2", request)).status).toBe(200);
});
