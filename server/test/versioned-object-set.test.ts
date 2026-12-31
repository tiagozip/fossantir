import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { pathOf } from "../services/compass";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("versioned object sets retain old definitions and advance a persisted latest pointer", async () => {
	const definition = { type: "static", static: { objectRids: ["ri.object.main.example.first"] } };
	const parent = resources.find((resource) => resource.type === "compass-project");
	if (!parent) throw new Error("Missing seeded project");
	const first = await call("/object-set-service/api/versionedObjectSets", "POST", { objectSet: definition, path: `${pathOf(parent)}/list` });
	const child = await call("/object-set-service/api/versionedObjectSetsWithParent", "POST", { objectSet: definition, parentRid: parent.rid, name: "other list" });
	expect(await kvGet("object-set-service:versioned", child.rid)).toMatchObject({ parentRid: parent.rid, latestObjectSetRid: child.objectSetRid, version: 1 });
	expect(resources.find((resource) => resource.rid === child.rid)).toMatchObject({ parent: parent.rid, name: "other list", type: "versioned-object-set" });
	expect(child.objectSetRid).not.toBe(first.objectSetRid);
	const path = `/object-set-service/api/versionedObjectSets/${first.rid}/latestVersion`;
	expect((await call(path, "GET")).latestObjectSetRid).toBe(first.objectSetRid);
	const second = await call(path, "PUT", { objectSet: { type: "static", static: { objectRids: [] } } });
	expect(second.version).toBe(2);
	expect(second.latestObjectSetRid).not.toBe(first.objectSetRid);
	expect((await call(`/object-set-service/api/objectSets/${first.objectSetRid}`, "GET")).objectSet.objectSet).toEqual(definition);
	expect((await call(`/object-set-service/api/objectSets/${second.latestObjectSetRid}`, "GET")).objectSet.objectSet.static.objectRids).toEqual([]);
	const bulk = await call("/object-set-service/api/bulk/versionedObjectSets/latestVersion", "PUT", { versionedObjectSetRids: [first.rid, child.rid, "missing"] });
	expect(bulk.latestVersionResponses[first.rid].latestVersion.latestObjectSetRid).toBe(second.latestObjectSetRid);
	expect(bulk.latestVersionResponses.missing.error.errorName).toContain("NotFound");
	const permissions = await call("/object-set-service/api/bulk/versionedObjectSets/permissionCheck", "PUT", { versionedObjectSetRids: [first.rid, "missing"] });
	expect(permissions.permissionCheckResponses[first.rid].canRead).toBe(true);
	expect(permissions.permissionCheckResponses.missing).toEqual({ canRead: false, canWrite: false });
	const concurrent = await Promise.all([3, 4].map((value) => call(path, "PUT", {
		objectSet: { type: "static", static: { objectRids: [`ri.object.main.example.${value}`] } },
	})));
	expect(concurrent.map((version) => version.version).sort()).toEqual([3, 4]);
	const latest = await call(path, "GET");
	expect(latest.version).toBe(4);
	expect(latest.latestObjectSetRid).toBe(concurrent.find((version) => version.version === 4).latestObjectSetRid);
	expect(await kvGet("object-set-service:versioned", first.rid)).toEqual(latest);
	expect((await call(`/object-set-service/api/versionedObjectSets/${child.rid}/latestVersion`, "GET")).latestObjectSetRid).toBe(child.objectSetRid);
	for (const version of concurrent) {
		expect(await kvGet("object-set-service:version-definitions", version.latestObjectSetRid)).toMatchObject({ type: "static" });
	}
});

test("versioned object set routes reject malformed writes without advancing versions", async () => {
	const raw = async (path: string, method: string, payload?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
		if (!response) throw new Error(`Unhandled ${path}`);
		return response;
	};
	const parent = resources.find((resource) => resource.type === "compass-project");
	if (!parent) throw new Error("Missing seeded project");
	const definition = { type: "static", static: { objectRids: ["ri.object.main.example.kept"] } };
	expect((await raw("/object-set-service/api/versionedObjectSets", "POST", { path: `${pathOf(parent)}/nothing` })).status).toBe(400);
	const orphan = await raw("/object-set-service/api/versionedObjectSetsWithParent", "POST", { objectSet: definition, parentRid: "ri.compass.main.folder.absent", name: "orphan" });
	expect(orphan.status).toBe(404);
	expect((await orphan.json()).errorName).toBe("VersionedObjectSetService:ParentNotFound");
	expect((await raw("/object-set-service/api/versionedObjectSetsWithParent", "POST", { objectSet: definition, parentRid: parent.rid, name: "a/b" })).status).toBe(400);
	expect(resources.some((resource) => resource.name === "orphan" || resource.name === "a/b")).toBe(false);
	expect((await raw("/object-set-service/api/bulk/versionedObjectSets/latestVersion", "PUT", {})).status).toBe(400);
	const created = await call("/object-set-service/api/versionedObjectSetsWithParent", "POST", { objectSet: definition, parentRid: parent.rid, name: "guarded list" });
	const path = `/object-set-service/api/versionedObjectSets/${created.rid}/latestVersion`;
	expect((await raw(path, "PUT", { objectSet: "nope" })).status).toBe(400);
	expect(await call(path, "GET")).toMatchObject({ version: 1, latestObjectSetRid: created.objectSetRid });
	const updated = await call(path, "PUT", { objectSet: { type: "static", static: { objectRids: ["ri.object.main.example.next"] } } });
	expect(updated.version).toBe(2);
	expect((await call("/object-set-service/api/bulk/versionedObjectSets/latestVersion", "PUT", { versionedObjectSetRids: [created.rid] })).latestVersionResponses[created.rid].latestVersion).toEqual(updated);
	expect((await call(`/object-set-service/api/objectSets/${created.objectSetRid}`, "GET")).objectSet.objectSet).toEqual(definition);
});

test("versioned object sets report the version number explorations are saved against", async () => {
	const parent = resources.find((resource) => resource.type === "compass-project");
	if (!parent) throw new Error("Missing seeded project");
	const objectSet = { type: "static", static: { objectRids: [] } };
	const created = await call("/object-set-service/api/versionedObjectSetsWithParent", "POST", { objectSet, parentRid: parent.rid, name: `numbered ${crypto.randomUUID()}` });
	expect(created.version).toBe(1);
	const path = `/object-set-service/api/versionedObjectSets/${created.rid}/latestVersion`;
	expect((await call(path, "GET")).latestVersion).toBe(1);
	expect((await call(path, "PUT", { objectSet })).latestVersion).toBe(2);
	expect((await call(path, "GET")).latestVersion).toBe(2);
	const bulk = await call("/object-set-service/api/bulk/versionedObjectSets/latestVersion", "PUT", { versionedObjectSetRids: [created.rid] });
	expect(bulk.latestVersionResponses[created.rid].latestVersion.latestVersion).toBe(2);
});
