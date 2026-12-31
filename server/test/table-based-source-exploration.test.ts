import { expect, test } from "bun:test";
import service from "../services/magritte-coordinator";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await service.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	return response.json();
};

test("table exploration reads configured tables, rows and metadata", async () => {
	const locator = { catalog: "warehouse", schema: "sales", name: "orders" };
	const config = { type: "inline-rows", tables: [{ locator, rows: [{ id: 1, customer: "Ada" }, { id: 2, customer: "Bob" }] }] };
	const sourceId = await call("/source-store/source/v3", { name: "exploration", source: config }) as string;
	const tables = await call(`/explore/table-based/${sourceId}/get-tables`, { schema: "sales" });
	expect(tables.tables[0].locator).toEqual(locator);
	const v2 = await call(`/explore/table-based/${sourceId}/get-tables/v2`, { limit: 1 });
	expect(v2.ok.tables[0].qualifiedName).toBe("warehouse.sales.orders");
	const preview = await call(`/explore/table-based/${sourceId}/preview-table`, { locator, maxRows: 1 });
	expect(preview.preview.columns.map((column: { name: string }) => column.name)).toEqual(["id", "customer"]);
	expect(preview.preview.rows).toEqual([[1, "Ada"]]);
	const metadata = await call(`/explore/table-based/${sourceId}/bulkMetadata`, { locators: [locator] });
	expect(metadata.metadata[0].columns).toHaveLength(2);
	const metadataV2 = await call(`/explore/table-based/${sourceId}/bulkMetadata/v2`, { locators: [locator] });
	expect(metadataV2.ok.metadata[0].locator.name).toBe("orders");
});
