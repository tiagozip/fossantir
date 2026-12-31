import { beforeAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { byRid, flush, me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(() => loadServices());

const call = async (path: string, method = "POST", data: unknown = {}) => {
	const full = path.startsWith("/carbon-server/api") ? path : `/carbon-server/api${path}`;
	const url = new URL(`http://localhost${full}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const ok = async (path: string, method = "POST", data: unknown = {}) => {
	const response = await call(path, method, data);
	expect(response.status).toBe(200);
	return response.json();
};
const definition = (name: string) => ({ widgets: { text: { widgetType: "text", config: { text: name } } }, routeDefinition: { routeParams: [{ id: name, type: { type: "string", string: {} } }] } });
const create = async (path = "/modules") => (await ok(path, "POST", { defaultName: "Configuration test", initialization: { fromDefinition: { definition: definition("initial"), metadata: {} } } })).module;

test("legacy and template creation, updates and version reads share durable module history", async () => {
	for (const createPath of ["/carbon-server/api/modules", "/modules/templates", "/modules/v2/templates"]) {
		const module = await create(createPath);
		const rid = module.rid;
		expect(module.definition.widgets.text.config.noChange.config.text).toBe("initial");
		const [createdRow] = await pg`select data from workshop_modules where rid = ${rid}`;
		expect(createdRow.data.title).toBe("Configuration test");
		const [resource] = await pg`select name from resources where rid = ${rid}`;
		expect(resource.name).toBe("Configuration test");
		for (const path of [`/modules/${rid}`, `/modules/v2/${rid}`, `/modules/templates/v3/${rid}`, `/modules/templates/v4/${rid}`]) {
			const result = await ok(path, "PUT", { moduleDefinition: definition(path), moduleMetadata: { title: { type: "static", static: path } } });
			expect(result.success.moduleVersion).toMatch(/^0\.0\.[2-5]$/);
		}
		expect((await call(`/modules/v2/${rid}`, "PUT", { definition: definition("stale"), metadata: {}, expectedVersion: "0.0.1" })).status).toBe(409);
		await ok(`/modules/${rid}/versions/0.0.2/publish`);
		for (const path of [`/modules/${rid}/versions-latest`, `/modules/templates/${rid}/versions-latest`, `/modules/v2/templates/${rid}/versions-latest`]) {
			const latest = await ok(path);
			expect(latest.module.metadata.version).toBe("0.0.5");
			expect(latest.module.definition.widgets.text.config.noChange.config.text).toBe(`/modules/templates/v4/${rid}`);
		}
		for (const path of [`/modules/${rid}/versions-published`, `/modules/templates/${rid}/versions-published`, `/modules/v2/templates/${rid}/versions-published`, `/modules/v2/${rid}/versions-published`, `/modules/${rid}/versions/0.0.2`, `/modules/v2/${rid}/versions/0.0.2`]) {
			const published = await ok(path);
			expect(published.module.metadata.version).toBe("0.0.2");
			expect(published.module.definition.widgets.text.config.noChange.config.text).toBe(`/modules/${rid}`);
		}
		await ok(`/modules/${rid}/version-description/0.0.2`, "PUT", { description: { body: "Reviewed release" } });
		const history = await ok(`/modules/${rid}/metadata`);
		expect(history.results).toHaveLength(5);
		expect(history.results.find((item: { version: string }) => item.version === "0.0.2").versionDescription.body).toBe("Reviewed release");
		const firstPage = await ok(`/modules/${rid}/metadata`, "POST", { pageSize: 2 });
		expect(firstPage.results.map((item: { version: string }) => item.version)).toEqual(["0.0.5", "0.0.4"]);
		const secondPage = await ok(`/modules/${rid}/metadata`, "POST", { pageSize: 2, pageToken: firstPage.pageToken });
		expect(secondPage.results.map((item: { version: string }) => item.version)).toEqual(["0.0.3", "0.0.2"]);
		const [row] = await pg`select snapshot from workshop_module_versions where rid = ${rid} and version = '0.0.2'`;
		expect(row.snapshot.metadata.versionDescription.body).toBe("Reviewed release");
	}
});

test("routes, duplication, reversion, packaging and installation validation use module data", async () => {
	const module = await create();
	const rid = module.rid;
	const route = await ok(`/modules/${rid}/routes/0.0.1`, "GET");
	expect(route.routeDefinition.routeParams[0].id).toBe("initial");
	const copy = (await ok(`/modules/duplicate/${rid}`, "POST", { version: "0.0.1" })).module;
	expect(copy.rid).not.toBe(rid);
	expect(copy.definition.widgets.text.config.noChange.config.text).toBe("initial");
	await ok(`/modules/${rid}`, "PUT", { definition: definition("changed"), metadata: {} });
	await ok(`/modules/revert/${rid}`, "POST", { version: "0.0.1" });
	const reverted = (await ok(`/modules/${rid}/versions-latest`)).module;
	expect(reverted.metadata.version).toBe("0.0.3");
	expect(reverted.definition.widgets.text.config.noChange.config.text).toBe("initial");
	const packaged = await ok(`/modules/marketplace/create/${rid}`, "POST", { version: "0.0.1" });
	expect(packaged.block.content.definition.widgets.text.config.text).toBe("initial");
	expect((await kvGet<{ version: string }>("workshop-marketplace-blocks", packaged.blockRid))?.version).toBe("0.0.1");
	const configured = await ok("/modules/installation-configuration", "POST", { moduleRid: rid, definition: definition("installation"), metadata: { versionRequirements: { widgetVersions: {} } } });
	expect(configured.resolvedInstallationConfiguration.warnings).toEqual([{ widgetType: "text", reason: "VERSION_REQUIREMENT_MISSING" }]);
	expect((await ok("/modules/installation-configuration", "POST", { moduleRid: "missing" })).resolvedInstallationConfiguration.errors).toHaveLength(1);
	const folderRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: folderRid, name: "Target folder", type: "compass-folder", parent: null, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	await ok(`/modules/move/${rid}`, "POST", { destinationFolderRid: folderRid });
	expect(byRid(rid)?.parent).toBe(folderRid);
	const [moved] = await pg`select parent from resources where rid = ${rid}`;
	expect(moved.parent).toBe(folderRid);
	await flush();
	await ok(`/modules/delete-object-view-managed-module/${copy.rid}`);
	expect((await call(`/modules/${copy.rid}/versions-latest`)).status).toBe(404);
	expect(await pg`select rid from workshop_modules where rid = ${copy.rid}`).toHaveLength(0);
	expect(await pg`select rid from resources where rid = ${copy.rid}`).toHaveLength(0);
});

test("saved module states persist edits and are indexed by module", async () => {
	const module = await create();
	const other = await create();
	const moduleState = { moduleRid: module.rid, moduleVersion: "0.0.1", variableValues: { query: "alpha" }, page: "home" };
	const created = await ok("/modules/state", "PUT", { defaultName: "Saved view", moduleState });
	expect(
		await kvGet("workshop-module-state", created.moduleStateRid),
	).toMatchObject({ moduleState, moduleStateRid: created.moduleStateRid });
	const [resource] = await pg`select name from resources where rid = ${created.moduleStateRid}`;
	expect(resource.name).toBe("Saved view");
	const path = `/modules/state/${created.moduleStateRid}`;
	expect((await ok(path, "GET")).workshopModuleState).toEqual(moduleState);
	const changed = { ...moduleState, variableValues: { query: "beta" } };
	await ok(path, "PUT", { moduleState: changed });
	expect((await ok(path, "GET")).workshopModuleState.variableValues.query).toBe("beta");
	const metadata = await ok(`/modules/state/metadata/${module.rid}`, "GET");
	expect(metadata.states.map((state: { moduleStateRid: string }) => state.moduleStateRid)).toContain(created.moduleStateRid);
	expect((await ok(`/modules/state/metadata/${other.rid}`, "GET")).states).toEqual([]);
	expect((await call(path, "PUT", { moduleState: { ...changed, moduleRid: other.rid } })).status).toBe(400);
	expect((await ok(path, "GET")).workshopModuleState).toEqual(changed);
});

test("batch metadata selects actual module versions and excludes unknown resources", async () => {
	const module = await create();
	await ok(`/modules/v2/${module.rid}`, "PUT", { definition: definition("batch"), metadata: { title: { type: "static", static: "Batch title" } } });
	const requests = [
		{ moduleRid: module.rid, moduleVersion: { type: "specificVersion", specificVersion: "0.0.1" } },
		{ moduleRid: module.rid, moduleVersion: { type: "latestVersion", latestVersion: {} } },
		{ moduleRid: "missing", moduleVersion: { type: "latestVersion", latestVersion: {} } },
	];
	const result = await ok("/carbon-server/api/modules/metadata", "POST", { requests });
	expect(result.responses).toHaveLength(2);
	expect(result.responses[0].metadata.version).toBe("0.0.1");
	expect(result.responses[1].metadata.version).toBe("0.0.2");
	expect(result.responses[1].metadata.title.static).toBe("Batch title");
	expect((await ok("/carbon-server/api/modules/metadata", "POST", { requests: [requests[2]] })).responses).toEqual([]);
});
