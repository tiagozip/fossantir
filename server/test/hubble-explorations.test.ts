import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("legacy and v2 explorations save, update and load independent state", async () => {
	for (const routes of [
		{
			save: (rid: string) => `/explorations/${rid}`,
			get: (rid: string) => `/explorations/getExploration/${rid}`,
		},
		{
			save: (rid: string) => `/explorations/v2/${rid}`,
			get: (rid: string) => `/explorations/v2/getExploration/${rid}`,
		},
	]) {
		const rid = `ri.object-set.main.versioned-object-set.${crypto.randomUUID()}`;
		const first = await call("POST", routes.save(rid), { explorationLayoutLocator: { type: "layout", layout: { perspective: "first" } }, objectSetVersion: 2 });
		expect(first.exploration.layoutLocator.layout.perspective).toBe("first");
		const saved = await call("POST", routes.get(rid), { versionAvailability: {} });
		expect(saved.exploration.objectSetVersion).toBe(2);
		const updated = await call("PUT", routes.save(rid), { explorationLayoutLocator: { type: "layout", layout: { perspective: "second" } }, objectSetVersion: 3 });
		expect(updated.exploration.layoutLocator.layout.perspective).toBe("second");
		const loaded = await call("POST", routes.get(rid), {});
		expect(loaded.exploration.objectSetVersion).toBe(3);
		expect(loaded.exploration.versionedObjectSetRid).toBe(rid);
		const stored = await kvGet<Record<string, { layoutLocator: { layout: { perspective: string } } }>>("hubble", "explorations");
		expect(stored?.[rid]?.layoutLocator.layout.perspective).toBe("second");
	}
});

test("comparison views persist updates and return a comparisonView envelope", async () => {
	const created = await call("POST", "/explorations/comparisons", { name: "Original", comparisonView: { type: "v0", v0: { comparisonObjectSets: ["one"] } } });
	const rid = created.comparisonView.rid;
	const updated = await call("PUT", `/explorations/comparisons/${rid}`, { name: "Revised", comparisonView: { type: "v0", v0: { comparisonObjectSets: ["two"] } } });
	const found = await call("POST", `/explorations/comparisons/get/${rid}`, { versionAvailability: {} });
		expect(updated.comparisonView.name).toBe("Revised");
		expect(found.comparisonView.comparisonView.v0.comparisonObjectSets).toEqual(["two"]);
		expect((await kvGet<Record<string, { name: string }>>("hubble", "comparisons"))?.[rid].name).toBe("Revised");
});

test("layouts persist, update, become defaults and configure object type selectors", async () => {
	const type = `ri.ontology.main.object-type.${crypto.randomUUID()}`;
	for (const routes of [
		{
			create: "/explorations/layouts",
			update: (rid: string) => `/explorations/layouts/${rid}`,
			get: (rid: string) => `/explorations/layouts/get/${type}/${rid}`,
			setDefault: (rid: string) => `/explorations/layouts/setDefault/${type}/${rid}`,
			getDefault: `/explorations/layouts/getDefault/${type}`,
			v2: false,
		},
		{
			create: "/explorations/v2/layouts",
			update: (rid: string) => `/explorations/v2/layouts/${rid}`,
			get: (rid: string) => `/explorations/v2/layouts/get/${type}/${rid}`,
			setDefault: (rid: string) => `/explorations/v2/layouts/setDefault/${type}/${rid}`,
			getDefault: `/explorations/v2/layouts/getDefault/${type}`,
			v2: true,
		},
	]) {
		const created = await call("POST", routes.create, { name: "Initial", layout: { chart: "bar", objectTypeRid: type } });
		const rid = created.layout.rid;
		expect(created.layout.explorationLayout.chart).toBe("bar");
		const changed = await call("PUT", routes.update(rid), { explorationLayout: { chart: "line" }, name: "Changed" });
		expect(changed.layout.explorationLayout.chart).toBe("line");
		const loaded = await call("POST", routes.get(rid), { versionAvailability: {} });
		expect(loaded.layout.name).toBe("Changed");
		await call("POST", routes.setDefault(rid));
		const defaultLayout = await call("POST", routes.getDefault, {});
		expect((routes.v2 ? defaultLayout.layout : defaultLayout).rid).toBe(rid);
		expect((await kvGet<Record<string, string>>("hubble", "defaultLayouts"))?.[type]).toBe(rid);
		if (!routes.v2) {
			const config = await call("POST", `/explorations/configurations/get/${type}`, {});
			expect(config.explorationConfig.globalLayout.rid).toBe(rid);
		}
		const modified = await call("POST", `/explorations/modify/${type}`, { updateType: { type: "set", set: { explorationLayoutRid: rid } }, configSelector: { type: "user" } });
		expect(modified.explorationConfig.userLayout.rid).toBe(rid);
		const config = await call("POST", `/explorations/configurations/get/${type}`, {});
		expect(config.explorationConfig.layoutToUse.explorationLayout.chart).toBe("line");
		const stored = await kvGet<Record<string, { explorationLayout: { chart: string } }>>("hubble", "layouts");
		expect(stored?.[rid].explorationLayout.chart).toBe("line");
	}
});
