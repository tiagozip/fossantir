import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerExtraSeed } from "../lib/seed-extra";
import hubble from "../services/hubble";

registerExtraSeed();

const directory = mkdtempSync(join(tmpdir(), "hubble-server-test-"));
const stashFile = "server/data/insight-workbook-stashes.json";

process.env.FOSSANTIR_OBJECT_SET_STATE = join(directory, "object-sets.json");

afterAll(() => {
	delete process.env.FOSSANTIR_OBJECT_SET_STATE;
	rmSync(directory, { recursive: true, force: true });
	if (existsSync(stashFile)) unlinkSync(stashFile);
});

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost${hubble.prefix}${path}`);
	const response = await hubble.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => value,
	});
	if (!response) throw new Error(`Unhandled route ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const customers = {
	type: "base",
	base: { objectTypeRid: "ri.ontology.main.object-type.customers" },
};

test("hubble object set routes return seeded rows and types", async () => {
	const objects = await call("PUT", "/objectSets/objects", {
		objectSet: customers,
		pageSize: 2,
	});
	expect(objects.objectRids.length).toBe(2);
	expect(objects.totalObjects).toBeGreaterThan(2);
	expect(objects.data[0].objectTypeId).toBe("customers");
	const objectTypes = await call("PUT", "/objectSets/objectTypes", {
		objectSet: customers,
	});
	expect(objectTypes.objectTypeIds).toContain("customers");
	const resultTypes = await call("PUT", "/objectSets/resultTypes", {
		objectSet: customers,
	});
	expect(resultTypes.resultObjectTypes.objectTypeIds).toContain("customers");
	const entities = await call("PUT", "/objectSets/entities", {
		objectSet: customers,
	});
	expect(entities.objectTypeRids).toContain(
		"ri.ontology.main.object-type.customers",
	);
});

test("hubble scroll, aggregate and suggest use object rows", async () => {
	const scrolled = await call("POST", "/scroll/initial", {
		objectSet: customers,
		pageSize: 2,
	});
	expect(scrolled.objects.length).toBe(2);
	expect(scrolled.totalCount).toBeGreaterThan(2);
	const locators = await call("POST", "/scroll/locators/initial", {
		objectSet: customers,
		pageSize: 1,
	});
	expect(locators.locators[0].objectRid).toStartWith(
		"ri.phonograph2-objects.main.object.customers.",
	);
	const aggregate = await call("PUT", "/aggregate-v2", {
		objectSet: customers,
		aggregation: { metrics: { count: { type: "count", count: {} } } },
	});
	expect(aggregate.result.metrics.count.double).toBeGreaterThan(2);
	const suggest = await call("PUT", "/suggest", {
		objectSet: customers,
		query: "maya",
		pageSize: 5,
	});
	expect(suggest.suggestions.map((item: any) => item.text)).toContain(
		"Maya Okafor",
	);
});

test("hubble lineage graph exposes seeded relationships", async () => {
	const graph = await call("GET", "/lineage/graph");
	expect(graph.edges.map((edge: any) => edge.label)).toEqual(
		expect.arrayContaining([
			"orders.customer_id = customers.customer_id",
			"orders.product_id = products.product_id",
			"events.customer_id = customers.customer_id",
		]),
	);
	expect(graph.edges.length).toBeGreaterThan(1);
});

test("workbook stash routes save, update, list and drop stashes", async () => {
	const context = { branch: { type: "main", main: {} } };
	const saved = await call("POST", "/insight/workbook-stash/save", {
		tabs: [{ workbookTabId: "tab-1", name: "Customers" }],
		metadata: { name: "Draft" },
		context,
	});
	expect(saved.locator).toBeTruthy();
	await call("POST", "/insight/workbook-stash/update", {
		locator: saved.locator,
		tabs: [{ workbookTabId: "tab-1", name: "Customers updated" }],
		metadata: { name: "Draft updated" },
		context,
	});
	const loaded = await call("POST", "/insight/workbook-stash/load", {
		locator: saved.locator,
		callerBranch: context.branch,
	});
	expect(loaded.metadata.name).toBe("Draft updated");
	const draft = await call("POST", "/insight/workbook-stash/recents/draft", {});
	expect(draft.locator).toBe(saved.locator);
	await call("POST", "/insight/workbook-stash/update-visibility", {
		locator: saved.locator,
		visibility: "hidden",
	});
	const recents = await call("POST", "/insight/workbook-stash/recents", {});
	expect(recents.stashes).toEqual([]);
	await call("POST", "/insight/workbook-stash/recents/draft/drop", {
		locator: saved.locator,
	});
});
