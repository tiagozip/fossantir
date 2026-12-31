import { afterAll, beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { gothamApi } from "../lib/gotham-store";
import { setPublicLinksEnabled } from "../lib/public-link-settings";
import { publicLinkRoute, publicLinksApi } from "../lib/public-links";
import { json, loadServices } from "../router";

const prefix = "/api/v2/ontologies/fossantir";
const mapPath = "/gotham/api/v1/maps";
const calls: string[] = [];
const loci = (apiName: string) => ({ apiName, properties: { location: { dataType: { type: "geopoint" } } } });
const row = (type: string, pk: string | number) => ({ __apiName: type, __primaryKey: pk, lat: 20, lon: 30 });
const catalogRows = [row("visibleCatalog", "keep/me"), row("visibleCatalog", 17), row("visibleCatalog", "not-dropped")];
const layers = [{ type: "visibleCatalog", visible: true }, { type: "hiddenCatalog", visible: false }, { type: "$dropped", visible: true, locked: true, description: "private-header-description" }];
const fixture = {
	name: "Field observations", visible: true, privateNote: "private-layer-note",
	members: [
		{ type: "visibleCatalog", pk: "keep/me", properties: { label: "private-member-label" } },
		{ type: "hiddenCatalog", pk: "private-hidden-pk" },
		{ type: "visibleCatalog", pk: "private-unlisted-pk" },
		{ type: "deniedCatalog", pk: "private-denied-pk" },
		{ type: "visibleCatalog", pk: "17" },
		{ type: "visibleCatalog", pk: "keep/me" },
		{ type: "visibleCatalog", pk: 17 },
		{ type: "visibleCatalog", pk: "missing" },
		null,
	],
};
const ontologyFixture = {
	name: "public-map-ontology-fixture",
	prefix,
	handle: ({ path }: { path: string }) => {
		calls.push(path);
		if (path === `${prefix}/objectTypes`) return json({ data: [loci("visibleCatalog"), loci("hiddenCatalog"), loci("deniedCatalog")] });
		if (path === `${prefix}/objects/visibleCatalog`) return json({ data: catalogRows });
		if (path === `${prefix}/objects/hiddenCatalog`) return json({ data: [row("hiddenCatalog", "private-hidden-pk"), row("hiddenCatalog", "private-unrelated-pk")] });
		if (path === `${prefix}/objects/deniedCatalog`) return json({ errorCode: "PERMISSION_DENIED", errorName: "Test:Denied" }, 403);
		throw new Error(`unexpected ontology request: ${path}`);
	},
};
let services: Awaited<ReturnType<typeof loadServices>>;
const shareImages = process.env.FOSSANTIR_SHARE_IMAGES;

beforeAll(async () => {
	process.env.FOSSANTIR_SHARE_IMAGES = "0";
	services = await loadServices();
	services.unshift(ontologyFixture);
	await setPublicLinksEnabled(true);
});

afterAll(async () => {
	const index = services?.indexOf(ontologyFixture) ?? -1;
	if (index >= 0) services.splice(index, 1);
	if (shareImages === undefined) delete process.env.FOSSANTIR_SHARE_IMAGES;
	else process.env.FOSSANTIR_SHARE_IMAGES = shareImages;
	await setPublicLinksEnabled(false);
});

const map = async (path: string, method: string, body?: unknown) => {
	const response = await userContext.run(fallbackUser, () => gothamApi(path, method, new URL(path, "http://test.invalid"), async () => body));
	expect(response?.status).toBe(200);
	if (!response?.ok) throw new Error(`map ${method} failed: ${await response?.text()}`);
	return response.json();
};

const share = async (rid: string) => {
	const response = await publicLinksApi(fallbackUser, `/gotham/api/public-links/${rid}`, "POST", async () => ({}));
	expect(response?.status).toBe(200);
	if (!response?.ok) throw new Error(`publish failed: ${await response?.text()}`);
	return (await response.json()).link.path as string;
};

const anonymous = async (path: string) => {
	const url = new URL(path, "http://test.invalid");
	const response = await publicLinkRoute(new Request(url), url, path, "192.0.2.1");
	expect(response?.status).toBe(200);
	if (!response?.ok) throw new Error(`public read failed: ${await response?.text()}`);
	return response;
};

test("saved maps round-trip dropped membership and explicit clearing", async () => {
	const saved = await map(mapPath, "POST", { title: "Saved", layers, droppedLayer: fixture });
	const path = `${mapPath}/${saved.id}`;
	const opened = await map(path, "GET");
	expect(opened.droppedLayer).toEqual(fixture);
	expect(opened.layers).toEqual(layers);
	const renamed = { ...fixture, name: "Renamed", visible: false };
	await map(path, "PUT", { droppedLayer: renamed });
	expect((await map(path, "GET")).droppedLayer).toEqual(renamed);
	await map(path, "PUT", { droppedLayer: null });
	expect((await map(path, "GET")).droppedLayer).toBeNull();
});

test("public dropped members only reference existing snapshot rows", async () => {
	const saved = await map(mapPath, "POST", { title: "Shared", layers, droppedLayer: fixture });
	calls.length = 0;
	const path = await share(saved.id);
	const snapshot = await (await anonymous(`${path}/data`)).json();
	expect(snapshot.item.droppedLayer).toEqual({ name: fixture.name, visible: true, members: [{ type: "visibleCatalog", pk: "keep/me" }, { type: "visibleCatalog", pk: "17" }] });
	expect(snapshot.item.layers).toEqual(layers.slice(0, 2));
	expect(snapshot.ontology.objects).toEqual(catalogRows);
	expect(snapshot.ontology.types.map((type: { apiName: string }) => type.apiName)).toEqual(["visibleCatalog", "deniedCatalog"]);
	expect(JSON.stringify(snapshot)).not.toContain("private-");
	expect(calls).toEqual([`${prefix}/objectTypes`, `${prefix}/objects/visibleCatalog`, `${prefix}/objects/deniedCatalog`, `${prefix}/objectTypes`]);
});

test("public snapshots omit hidden, unresolved and invalid dropped layers", async () => {
	for (const droppedLayer of [
		{ ...fixture, visible: false },
		{ ...fixture, members: [{ type: "hiddenCatalog", pk: "private-hidden-pk" }] },
		{ ...fixture, name: 123 },
		"private-malformed-layer",
	]) {
		const saved = await map(mapPath, "POST", { title: "Omitted layer", layers, droppedLayer });
		const path = await share(saved.id);
		const snapshot = await (await anonymous(`${path}/data`)).json();
		expect(snapshot.item.droppedLayer).toBeUndefined();
		expect(snapshot.item.layers).toEqual(layers.slice(0, 2));
		expect(snapshot.ontology.objects).toEqual(catalogRows);
		expect(JSON.stringify(snapshot)).not.toContain("private-");
		expect(await (await anonymous(path)).text()).not.toContain("private-");
	}
});
