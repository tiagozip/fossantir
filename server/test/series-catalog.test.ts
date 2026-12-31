import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { dispatch, loadServices } from "../router";
import seriesCatalog from "../services/series-catalog";

await migrate();
await loadServices();

const base = "/time-series-catalog/api";
const tag = crypto.randomUUID();
const id = `pump-${tag}`;

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("unknown series returns a conjure 404 and unknown routes fall through", async () => {
	const missing = await call(`/catalog/series/missing-${tag}`);
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("Default:NotFound");
	const url = new URL(`http://localhost${base}/catalog/series/a/b/c`);
	expect(await seriesCatalog.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => undefined })).toBeUndefined();
});

test("series upsert, batch create, batch get, permissions and delete", async () => {
	const put = await (await call(`/catalog/series/${encodeURIComponent(id)}`, "PUT", { units: "bar", name: "pressure" })).json();
	expect(put.seriesIdentifier).toBe(id);
	const updated = await (await call(`/catalog/series/${id}`, "PUT", { units: "psi", name: "pressure" })).json();
	expect(updated.createdAt).toBe(put.createdAt);
	expect(updated.createdBy).toBe(put.createdBy);
	expect(updated.units).toBe("psi");
	expect((await (await call(`/catalog/series/${id}`)).json()).name).toBe("pressure");
	const persisted = await kvGet<{ series: Record<string, { name: string }> }>("time-series-catalog", "catalog");
	expect(persisted?.series[id].name).toBe("pressure");

	const other = `flow-${tag}`;
	const created = await (await call("/catalog/series/batch-create-if-not-exists", "POST", { [id]: { name: "ignored" }, [other]: { name: "flow" } })).json();
	expect(created[id].name).toBe("pressure");
	expect(created[other].name).toBe("flow");

	const upserted = await (await call("/catalog/series/batch-upsert", "POST", { [id]: { name: "pressure2" } })).json();
	expect(upserted[id].name).toBe("pressure2");

	const got = await (await call("/catalog/series/batch-get", "POST", [id, other, `nope-${tag}`])).json();
	expect(Object.keys(got).sort()).toEqual([other, id].sort());

	const perms = await (await call("/catalog/series/read-series-permission", "POST", [id, `nope-${tag}`])).json();
	expect(perms).toEqual({ [id]: true, [`nope-${tag}`]: false });

	expect((await call("/catalog/series/batch-delete", "POST", [other])).status).toBe(204);
	expect((await call(`/catalog/series/${other}`)).status).toBe(404);
});

test("data locators are stored, filtered and deleted", async () => {
	await call(`/catalog/series/${id}`, "PUT", { name: "pressure" });
	const put = await (await call(`/catalog/series/${id}/data-locators`, "PUT", { type: "dataset", datasetRid: "ri.foundry.main.dataset.a" })).json();
	expect(put).toHaveLength(1);
	expect(typeof put[0].locatorId).toBe("string");
	expect((await call("/catalog/series/data-locators/batch-put", "POST", { [id]: [{ type: "stream", streamRid: "ri.s", source: { partition: 2 } }] })).status).toBe(204);

	const filtered = await (await call(`/catalog/series/${id}/data-locators-filtered`, "POST", { filter: { type: "stream" } })).json();
	expect(filtered.map((l: { streamRid: string }) => l.streamRid)).toEqual(["ri.s"]);
	const all = await (await call("/catalog/series/data-locators-filtered", "POST", [id])).json();
	expect(all[id]).toHaveLength(2);

	expect((await call("/catalog/series/data-locators/batch-delete-filtered", "POST", { seriesIdentifiers: [id], filter: { source: { partition: 2 } } })).status).toBe(204);
	const remaining = await (await call(`/catalog/series/${id}/data-locators-filtered`, "POST", {})).json();
	expect(remaining.map((locator: { datasetRid: string }) => locator.datasetRid)).toEqual(["ri.foundry.main.dataset.a"]);
	expect((await call("/catalog/series/data-locators/batch-delete", "POST", [id])).status).toBe(204);
	expect(await (await call(`/catalog/series/${id}/data-locators-filtered`, "POST", {})).json()).toHaveLength(0);
	expect((await call(`/catalog/series/missing-${tag}/data-locators`, "PUT", {})).status).toBe(404);
});

test("batch locator writes reject missing series without partial persistence", async () => {
	const first = `atomic-${crypto.randomUUID()}`;
	const missing = `missing-${crypto.randomUUID()}`;
	await call(`/catalog/series/${first}`, "PUT", { name: "atomic" });
	await call(`/catalog/series/${first}/data-locators`, "PUT", { locatorId: "original", type: "dataset" });
	const rejected = await call("/catalog/series/data-locators/batch-put", "POST", {
		[first]: [{ locatorId: "uncommitted", type: "stream" }],
		[missing]: [{ locatorId: "missing", type: "stream" }],
	});
	expect(rejected.status).toBe(404);
	const stored = await kvGet<{ locators: Record<string, { locatorId: string }[]> }>("time-series-catalog", "catalog");
	expect(stored?.locators[first].map((locator) => locator.locatorId)).toEqual(["original"]);
	expect(stored?.locators[missing]).toBeUndefined();
	expect((await call("/catalog/series/batch-delete", "POST", [first])).status).toBe(204);
	const deleted = await kvGet<{ series: Record<string, unknown>; locators: Record<string, unknown> }>("time-series-catalog", "catalog");
	expect(deleted?.series[first]).toBeUndefined();
	expect(deleted?.locators[first]).toBeUndefined();
});

test("derived series lifecycle", async () => {
	const derived = await (await call("/catalog/series/derived", "POST", { node: { type: "constant", value: 1 } })).json();
	expect(derived.qualified).toBe(false);
	expect((await (await call(`/catalog/series/derived/${derived.derivedSeriesId}`)).json()).node.value).toBe(1);
	expect(await (await call(`/catalog/series/derived-series-id-from-uuid/${derived.derivedSeriesUuid}`)).json()).toBe(derived.derivedSeriesId);

	const batch = await (await call("/catalog/series/derived/batch", "POST", [{ node: 1 }, { node: 2 }])).json();
	expect(batch).toHaveLength(2);
	const got = await (await call("/catalog/series/derived/batch-get", "POST", batch.map((d: { derivedSeriesId: string }) => d.derivedSeriesId))).json();
	expect(Object.keys(got)).toHaveLength(2);
	expect(await (await call("/catalog/series/derived/batch-get", "POST", [`missing-${tag}`])).json()).toEqual({});
	expect(batch.map((item: { derivedSeriesId: string }) => got[item.derivedSeriesId].node)).toEqual([1, 2]);
	const persisted = await kvGet<{ derived: Record<string, { node: number }> }>("time-series-catalog", "catalog");
	expect(persisted?.derived[batch[0].derivedSeriesId].node).toBe(1);
	expect((await call("/catalog/series/derived/batch-delete", "POST", [derived.derivedSeriesId])).status).toBe(204);
	expect((await call(`/catalog/series/derived/${derived.derivedSeriesId}`)).status).toBe(404);

	const qualified = await (await call("/catalog/series/qualified-derived", "POST", { node: 3 })).json();
	expect(qualified.qualified).toBe(true);
	expect((await call("/catalog/series/derived/batch-delete", "POST", [qualified.derivedSeriesId])).status).toBe(204);
	expect((await call(`/catalog/series/derived/${qualified.derivedSeriesId}`)).status).toBe(200);
	expect((await call("/catalog/series/qualified-derived/batch-delete", "POST", [qualified.derivedSeriesId])).status).toBe(204);
	expect((await call(`/catalog/series/derived/${qualified.derivedSeriesId}`)).status).toBe(404);
});
