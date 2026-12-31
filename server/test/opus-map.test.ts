import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { me, org, resources } from "../lib/store";
import opus from "../services/opus-server";

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api${path}`);
	const response = await opus.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return {
		status: response.status,
		data: response.status === 204 ? undefined : await response.json(),
	};
};

const folder = resources.find(
	(item) => item.type === "compass-folder" || item.type === "compass-project",
);

const definition = {
	layers: [{ id: "airports", type: "object" }],
	viewport: { zoom: 2 },
};

test("saved maps round trip through the opus map routes and the kv store", async () => {
	const created = await call("/map-v2", "POST", {
		name: "agent saved map",
		parentFolderRid: folder?.rid,
		map: definition,
	});
	expect(created.status).toBe(200);
	const mapRid = created.data.mapRid as string;
	const resource = resources.find((item) => item.rid === mapRid);
	expect(resource?.type).toBe("opus-map");
	expect(resource?.parent).toBe(folder?.rid);

	const opened = await call(`/map-v2/${encodeURIComponent(mapRid)}`, "GET");
	expect(opened.status).toBe(200);
	expect(opened.data.map.name).toBe("agent saved map");
	expect(opened.data.map.definition).toEqual(definition);

	const updated = { ...definition, viewport: { zoom: 5 } };
	const saved = await call(`/map-v2/${encodeURIComponent(mapRid)}`, "PUT", {
		map: updated,
	});
	expect(saved.status).toBe(204);
	const reopened = await call(`/map-v2/${encodeURIComponent(mapRid)}`, "GET");
	expect(reopened.data.map.definition).toEqual(updated);
	expect(await kvGet("opus-map", mapRid)).toEqual(updated);

	const copied = await call(
		`/map-v2/${encodeURIComponent(mapRid)}/duplicate`,
		"POST",
		{},
	);
	expect(copied.status).toBe(200);
	const duplicate = await call(
		`/map-v2/${encodeURIComponent(copied.data.mapRid)}`,
		"GET",
	);
	expect(duplicate.data.map.definition).toEqual(updated);
});

test("unknown maps return MapNotFound", async () => {
	const missing = await call("/map-v2/ri.opus.main.map.does-not-exist", "GET");
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("MapServiceV2:MapNotFound");
});

const templateDefinition = {
	parameters: [{ id: "airports" }],
	layers: [{ id: "airports", type: "object" }],
};

test("map templates are compass resources persisted in the kv store", async () => {
	const created = await call("/map-template-v2", "POST", {
		name: "agent map template",
		parentFolderRid: folder?.rid,
		mapTemplate: templateDefinition,
	});
	expect(created.status).toBe(200);
	const rid = created.data.mapTemplateRid as string;
	const resource = resources.find((item) => item.rid === rid);
	expect(resource?.type).toBe("opus-map-template");
	expect(resource?.parent).toBe(folder?.rid);
	expect(resource?.name).toBe("agent map template");

	const opened = await call(
		`/map-template-v2/${encodeURIComponent(rid)}`,
		"GET",
	);
	expect(opened.status).toBe(200);
	expect(opened.data.metadata.rid).toBe(rid);
	expect(opened.data.definition.layers).toEqual(templateDefinition.layers);
	expect(opened.data.definition.flyTo).toEqual({ type: "auto" });

	const updated = { ...templateDefinition, layers: [] };
	const saved = await call(
		`/map-template-v2/${encodeURIComponent(rid)}`,
		"PUT",
		{
			mapTemplate: updated,
		},
	);
	expect(saved.status).toBe(204);
	const stored = (await kvGet("opus-map-template", rid)) as {
		layers: unknown[];
	};
	expect(stored.layers).toEqual([]);

	const copied = await call(
		`/map-template-v2/${encodeURIComponent(rid)}/duplicate`,
		"POST",
		{},
	);
	expect(copied.status).toBe(200);
	expect(
		resources.some(
			(item) =>
				item.rid === copied.data.mapTemplateRid &&
				item.type === "opus-map-template",
		),
	).toBe(true);
	const moduleCopy = await call(
		`/map-template-v2/${encodeURIComponent(rid)}/duplicate-for-module`,
		"POST",
		{},
	);
	expect(moduleCopy.status).toBe(200);
	const unlinked = await call(
		`/map-template-v2/${encodeURIComponent(moduleCopy.data.mapTemplateRid)}`,
		"GET",
	);
	expect(unlinked.data.metadata.moduleRid).toBeUndefined();
});

test("duplicate-for-module links the copy to a workshop module", async () => {
	const moduleRid = "ri.workshop.main.module.opus-link-test";
	resources.push({
		rid: moduleRid,
		name: "link module",
		type: "module" as never,
		parent: folder?.rid ?? null,
		createdBy: me.id,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	const source = await call("/map-template-v2", "POST", {
		name: "module source",
		parentFolderRid: folder?.rid,
		mapTemplate: templateDefinition,
	});
	const sourceRid = encodeURIComponent(source.data.mapTemplateRid);
	const copied = await call(
		`/map-template-v2/${sourceRid}/duplicate-for-module`,
		"POST",
		{ moduleRid },
	);
	expect(copied.status).toBe(200);
	const copyRid = copied.data.mapTemplateRid as string;
	expect(copyRid).not.toBe(source.data.mapTemplateRid);
	const opened = await call(`/map-template-v2/${encodeURIComponent(copyRid)}`, "GET");
	expect(opened.data.metadata.moduleRid).toBe(moduleRid);
	expect(opened.data.metadata.parentFolderRid).toBe(folder?.rid);
	expect(opened.data.definition.layers).toEqual(templateDefinition.layers);
	const original = await call(`/map-template-v2/${sourceRid}`, "GET");
	expect(original.data.metadata.moduleRid).toBeUndefined();

	const missing = await call(
		`/map-template-v2/${sourceRid}/duplicate-for-module`,
		"POST",
		{ moduleRid: "ri.workshop.main.module.nope" },
	);
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("MapTemplateServiceV2:ModuleNotFound");
});

test("unknown map templates return 404", async () => {
	const missing = await call(
		"/map-template-v2/ri.opus.main.map-template.does-not-exist",
		"GET",
	);
	expect(missing.status).toBe(404);
});

test("user basemap preference persists in the kv store", async () => {
	const config = await call("/config/map", "GET");
	const entry = config.data.customBaseMaps?.[1];
	const choice = (entry?.[entry.type]?.id ?? undefined) as string | undefined;
	expect(choice).toBeDefined();
	const put = await call("/config/user/basemap", "PUT", { basemapId: choice });
	expect(put.status).toBe(204);
	const settings = (await kvGet("opus-user-settings", me.id)) as {
		basemapId?: string;
	};
	expect(settings.basemapId).toBe(choice);
});

test("map config and boundaries expose the map app bootstrap fields", async () => {
	const config = await call("/config/map", "GET");
	expect(config.status).toBe(200);
	expect(config.data.disableDefaultMapboxBaseMaps).toBe(true);
	expect(config.data.apiKeys).toEqual({});
	expect(config.data.customBaseMaps.length).toBeGreaterThan(0);

	const boundaries = await call("/tiles/v2/boundaries", "GET");
	expect(boundaries.status).toBe(200);
	expect(boundaries.data).toEqual({ tilesets: [] });
});

test("publish configuration lists object types and their publish projects", async () => {
	const rids = (await call("/config/object-type-rid", "GET")).data as string[];
	expect(rids).toContain("ri.ontology.main.object-type.flights");
	const locations = (
		await call("/config/object-type/ri.ontology.main.object-type.flights", "GET")
	).data;
	expect(Object.keys(locations)).toHaveLength(1);
	const projectRid = Object.keys(locations)[0];
	expect(resources.find((item) => item.rid === projectRid)?.type).toBe(
		"compass-project",
	);
	expect(
		(await call("/config/object-type/ri.ontology.main.object-type.nope", "GET"))
			.data,
	).toEqual({});

	expect((await call("/config/publish-config/ri.x", "GET")).status).toBe(404);
	const base = `/config/publish-config/${encodeURIComponent(org.rid)}`;
	const all = (await call(base, "GET")).data;
	expect(Object.keys(all[`ri.ontology.main.object-type.flights`])).toEqual([
		projectRid,
	]);

	const type = "ri.ontology.main.object-type.flights";
	expect((await call(`${base}/${type}`, "DELETE")).status).toBe(204);
	expect((await call("/config/object-type-rid", "GET")).data).not.toContain(type);
	expect((await call(`/config/object-type/${type}`, "GET")).data).toEqual({});

	const bad = await call(`${base}/${type}`, "PUT", ["ri.compass.main.folder.nope"]);
	expect(bad.status).toBe(400);
	const saved = await call(`${base}/${type}`, "PUT", [projectRid]);
	expect(saved.status).toBe(204);
	expect(Object.keys((await call(`/config/object-type/${type}`, "GET")).data)).toEqual([
		projectRid,
	]);
	expect((await call("/config/object-type-rid", "GET")).data).toContain(type);
	expect(
		(await call(`${base}/ri.ontology.main.object-type.nope`, "PUT", [projectRid])).status,
	).toBe(400);
});

test("a map template created from a workshop module is filed next to the module and linked to it", async () => {
	const moduleRid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	resources.push({ rid: moduleRid, name: "create module", type: "module" as never, parent: folder?.rid ?? null, createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const created = await call("/map-template-v2", "POST", { name: "from module", parentFolderRid: moduleRid, mapTemplate: templateDefinition });
	expect(created.status).toBe(200);
	const opened = await call(`/map-template-v2/${encodeURIComponent(created.data.mapTemplateRid)}`, "GET");
	expect(opened.data.metadata).toMatchObject({ moduleRid, parentFolderRid: folder?.rid });
});
