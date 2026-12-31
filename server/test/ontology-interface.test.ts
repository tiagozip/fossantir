import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { modifyOntology } from "../lib/ontology-changes";
import { dispatch, loadServices } from "../router";

const prefix = "/ai-fde/api/ontology";
const expectedOperations = [
	["GET", "/ai-fde/api/ontology"],
	["GET", "/ontology/asset-install-enabled"],
	["GET", "/ontology/configuration"],
	["GET", "/ontology/custom-code-invalid"],
	["GET", "/ontology/download"],
	["GET", "/ontology/horizon-cache"],
	["GET", "/ontology/jars"],
	["GET", "/ontology/link-type/{id}/usage-status"],
	["GET", "/ontology/link-type/{uri}/uri-usage-status"],
	["GET", "/ontology/modifiable"],
	["GET", "/ontology/object-type/{id}/usage-status"],
	["GET", "/ontology/object-type/{uri}/uri-usage-status"],
	["GET", "/ontology/package-assets-status"],
	["GET", "/ontology/property-approxes"],
	["GET", "/ontology/property-type/{id}/usage-status"],
	["GET", "/ontology/property-type/{uri}/uri-usage-status"],
	["PUT", "/ontology/relevant-link-types"],
	["PUT", "/ontology/relevant-types"],
	["PUT", "/ontology/relevant-types/all"],
	["PUT", "/ontology/resource"],
	["PUT", "/ontology/resource/{id}"],
	["PUT", "/ontology/resource/{id}/deleted-status"],
	["PUT", "/ontology/resource/for-user"],
	["GET", "/ontology/resource/hash-bundle"],
	["GET", "/ontology/resource/type"],
	["PUT", "/ontology/specific-types"],
	["GET", "/ontology/status"],
	["PUT", "/ontology/type-groups"],
	["PUT", "/ontology/types"],
	["GET", "/ontology/version"],
].map(([method, path]) => `${method} ${path}`);
const called = new Set<string>();
afterAll(() => {
	for (const operation of expectedOperations) expect(called.has(operation), operation).toBe(true);
});
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const relative = `${method} ${url.pathname.replace("/ai-fde/api", "")}`;
	for (const operation of expectedOperations) {
		const pattern = operation.replace("/ai-fde/api", "").split(/\{[^}]+\}/).join("[^/]+");
		if (new RegExp(`^${pattern}$`).test(relative)) called.add(operation);
	}
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status, `${method} ${path}: ${await response.clone().text()}`).toBe(200);
	return response;
};
const data = async (method: string, path: string, value?: unknown) => call(method, path, value).then((response) => response.json());

beforeAll(loadServices);

test("ontology description, flags, configuration and computed snapshots reflect the ontology", async () => {
	const description = await data("GET", "");
	expect(description.objectTypeCount).toBeGreaterThan(0);
	expect(description.currentOntologyVersion).toMatch(/^ri\.ontology\./);

	const checks: Array<[string, string, string]> = [
		["/asset-install-enabled", "enabled", "boolean"],
		["/custom-code-invalid", "invalid", "boolean"],
		["/modifiable", "modifiable", "boolean"],
	];
	for (const [path, field, kind] of checks) expect(typeof (await data("GET", path))[field]).toBe(kind);

	const configuration = await data("GET", "/configuration");
	expect(configuration.objectTypeIds).toContain("flights");
	expect(configuration.objectTypeIds).toHaveLength(description.objectTypeCount);
	expect(configuration.linkTypeIds).toHaveLength(description.linkTypeCount);
	const status = await data("GET", "/status");
	expect(status.objectTypeCount).toBe(description.objectTypeCount);
	const version = await data("GET", "/version");
	expect(version.version).toBe(description.currentOntologyVersion);
	const approxes = await data("GET", "/property-approxes");
	expect(Object.keys(approxes.propertyApproxes).length).toBeGreaterThan(0);
	const cache = await data("GET", "/horizon-cache");
	expect(Object.keys(cache.objectTypes).length).toBe(description.objectTypeCount);
	expect((await data("GET", "/custom-code-invalid")).invalid).toBe(
		Object.values(cache.objectTypes as Record<string, { propertyTypes: Record<string, { type?: unknown }> }>).some((object) =>
			Object.values(object.propertyTypes).some((property) => !property.type),
		),
	);
	const packageStatus = await data("GET", "/package-assets-status");
	const storedResources = await kvGet<Record<string, { deleted: boolean }>>("ontology-interface", "resources") ?? {};
	expect(packageStatus.installed).toBe(Object.values(storedResources).filter((item) => !item.deleted).length);
	const jars = await data("GET", "/jars");
	expect(jars.jars.every((item: { type: string; deleted: boolean }) => item.type === "jar" && !item.deleted)).toBe(true);
	const download = await call("GET", "/download");
	const exported = JSON.parse(await download.text());
	expect(exported.objectTypes.length).toBe(description.objectTypeCount);

	const id = `live${crypto.randomUUID().replaceAll("-", "")}`;
	await modifyOntology({ objectTypes: { [id]: { type: "create", create: { objectType: { objectTypeId: id, apiName: id, displayMetadata: { displayName: "Live ontology type" }, primaryKeys: [`ri.ontology.main.property.${id}.key`], propertyTypes: { key: { id: "key", apiName: "key", type: { type: "string", string: {} } } } } } } } });
	expect((await data("GET", "")).objectTypeCount).toBe(description.objectTypeCount + 1);
	expect((await data("GET", "/status")).objectTypeCount).toBe(description.objectTypeCount + 1);
	expect((await data("GET", "/configuration")).objectTypeIds).toContain(id);
	expect((await data("GET", "/horizon-cache")).objectTypes[id].apiName).toBe(id);
	expect((await data("GET", "/property-approxes")).propertyApproxes[`ri.ontology.main.property.${id}.key`].id).toBe("key");
	expect((await data("GET", "/version")).version).not.toBe(version.version);
	const oldSettings = await kvGet("ontology-interface", "settings");
	try {
		await kvSet("ontology-interface", "settings", { modifiable: false, assetInstallEnabled: false });
		expect((await data("GET", "/configuration")).settings).toEqual({ modifiable: false, assetInstallEnabled: false });
		expect((await data("GET", "/modifiable")).modifiable).toBe(false);
		expect((await data("GET", "/asset-install-enabled")).enabled).toBe(false);
		await kvSet("ontology-interface", "settings", { modifiable: true, assetInstallEnabled: true });
		expect((await data("GET", "/modifiable")).modifiable).toBe(true);
		expect((await data("GET", "/asset-install-enabled")).enabled).toBe(true);
	} finally {
		await kvSet("ontology-interface", "settings", oldSettings ?? {});
	}
});

test("ontology type selectors filter real object, property, link and group metadata", async () => {
	const all = await data("PUT", "/types", {});
	expect(all.objectTypes.flights.displayMetadata.displayName).toBeString();
	const property = Object.keys(all.objectTypes.flights.propertyTypes)[0];
	const specific = await data("PUT", "/specific-types", { objectTypes: ["flights"], propertyTypes: [property], linkTypes: [], mediaTypes: [] });
	expect(Object.keys(specific.objectTypes)).toEqual(["flights"]);
	expect(Object.keys(specific.propertyTypes)).toEqual([property]);
	expect(specific.linkTypes).toEqual({});
	expect(specific.objectTypes.flights.typeId).toBe("flights");
	expect(specific.objectTypes.flights.displayName).toBeString();
	const missing = await data("PUT", "/specific-types", { objectTypes: ["unknown"], propertyTypes: [], linkTypes: [] });
	expect(missing.objectTypes).toEqual({});
	const relevant = await data("PUT", "/relevant-types", { propertyTypes: [property] });
	expect(Object.keys(relevant.propertyTypes)).toEqual([property]);
	const relevantAll = await data("PUT", "/relevant-types/all", {});
	expect(relevantAll.propertyTypes).toEqual(all.propertyTypes);
	expect((await data("PUT", "/relevant-types/all", { propertyTypes: [property] })).propertyTypes).toEqual(relevant.propertyTypes);
	const linkId = Object.keys(all.linkTypes)[0];
	const relevantLinks = await data("PUT", "/relevant-link-types", { linkTypes: [linkId] });
	expect(Object.keys(relevantLinks.linkTypes)).toEqual([linkId]);

	const suffix = crypto.randomUUID().replaceAll("-", "");
	await modifyOntology({
		typeGroupsToCreate: { group: { apiName: `group${suffix}`, displayMetadata: { displayName: "Live group" } } },
		objectTypes: {}, objectTypesToDelete: [], actionTypes: {}, actionTypesToDelete: [], sharedPropertyTypesToCreate: {}, sharedPropertyTypesToUpdate: {}, sharedPropertyTypesToDelete: [], interfaceTypesToCreate: {}, interfaceTypesToUpdate: {}, interfaceTypesToDelete: [], typeGroupsToUpdate: {}, typeGroupsToDelete: [],
	});
	const groups = await data("PUT", "/type-groups", { objectTypeGroups: true });
	expect(Object.values(groups.objectTypeGroups.typeGroups)).toContainEqual(expect.objectContaining({ displayMetadata: expect.objectContaining({ displayName: "Live group" }) }));
});

test("usage status resolves ids and uris against current ontology entities", async () => {
	const all = await data("PUT", "/types", {});
	const object = all.objectTypes.flights;
	const property = Object.values(object.propertyTypes)[0] as { id: string; rid: string };
	const link = Object.values(all.linkTypes)[0] as { id: string; rid: string };
	const cases: Array<[string, string, string]> = [
		["link-type", link.id, link.rid], ["object-type", object.id, object.rid], ["property-type", property.id, property.rid],
	];
	for (const [kind, id, rid] of cases) {
		expect((await data("GET", `/${kind}/${encodeURIComponent(id)}/usage-status`)).used).toBe(true);
		expect((await data("GET", `/${kind}/${encodeURIComponent(rid)}/uri-usage-status`)).used).toBe(true);
		expect((await data("GET", `/${kind}/unknown/usage-status`)).used).toBe(false);
		expect((await data("GET", `/${kind}/unknown/uri-usage-status`)).used).toBe(false);
	}
});

test("property usage and snapshots change after ontology creation and deletion", async () => {
	const id = `usage${crypto.randomUUID().replaceAll("-", "")}`;
	const rid = `ri.ontology.main.object-type.${id}`;
	const propertyRid = `ri.ontology.main.property.${id}.key`;
	const usagePath = `/property-type/${encodeURIComponent(propertyRid)}/uri-usage-status`;
	expect((await data("GET", usagePath)).used).toBe(false);
	await modifyOntology({ objectTypes: { [id]: { type: "create", create: { objectType: { objectTypeId: id, apiName: id, displayMetadata: { displayName: "Usage probe" }, primaryKeys: [propertyRid], propertyTypes: { key: { id: "key", apiName: "key", type: { type: "string", string: {} } } } } } } } });
	try {
		expect((await data("GET", usagePath)).used).toBe(true);
		expect((await data("GET", "/horizon-cache")).objectTypes[id].rid).toBe(rid);
		const exported = JSON.parse(await (await call("GET", "/download")).text());
		expect(exported.objectTypes).toContainEqual(expect.objectContaining({ id, rid }));
	} finally {
		await modifyOntology({ objectTypes: { [rid]: { type: "delete", rid } } });
	}
	expect((await data("GET", usagePath)).used).toBe(false);
	expect((await data("GET", "/horizon-cache")).objectTypes[id]).toBeUndefined();
	expect((await data("GET", "/configuration")).objectTypeIds).not.toContain(id);
});

test("ontology resources persist, update, filter, hash, delete and export", async () => {
	const id = `resource-${crypto.randomUUID()}`;
	const created = await data("PUT", "/resource", { id, type: "jar", bytes: "first" });
	expect(created).toMatchObject({ id, type: "jar", deleted: false });
	const beforeHash = (await data("GET", "/resource/hash-bundle"))[id];
	const updated = await data("PUT", `/resource/${id}`, { bytes: "second" });
	expect(updated.bytes).toBe("second");
	const byType = await data("GET", "/resource/type?type=jar&loadBytes=true");
	expect(byType).toContainEqual(expect.objectContaining({ id, bytes: "second" }));
	const bundle = await data("GET", "/resource/hash-bundle");
	expect(bundle[id]).toMatch(/^[a-f0-9]{64}$/);
	expect(bundle[id]).not.toBe(beforeHash);
	expect((await kvGet<Record<string, { bytes: string }>>("ontology-interface", "resources"))?.[id].bytes).toBe("second");
	expect(await data("GET", "/resource/type?type=unknown")).toEqual([]);
	const metadata = await data("GET", "/resource/type?type=jar&loadBytes=false");
	expect(metadata.find((item: { id: string }) => item.id === id).bytes).toBeUndefined();
	const forUser = await data("PUT", "/resource/for-user", { resourceIds: [id] });
	expect(forUser.resources.map((item: { id: string }) => item.id)).toEqual([id]);
	const jars = await data("GET", "/jars");
	expect(jars.jars).toContainEqual(expect.objectContaining({ id }));
	const packageCount = (await data("GET", "/package-assets-status")).installed;
	const exportWithResource = JSON.parse(await (await call("GET", "/download")).text());
	expect(exportWithResource.resources[id].bytes).toBe("second");
	const deleted = await data("PUT", `/resource/${id}/deleted-status?deleted=true`);
	expect(deleted.deleted).toBe(true);
	const after = await data("GET", "/resource/type?type=jar");
	expect(after.some((item: { id: string }) => item.id === id)).toBe(false);
	expect((await data("GET", "/resource/hash-bundle"))[id]).toBeUndefined();
	expect((await data("GET", "/package-assets-status")).installed).toBe(packageCount - 1);
	expect((await data("PUT", "/resource/for-user", { resourceIds: [id] })).resources).toEqual([]);
});
