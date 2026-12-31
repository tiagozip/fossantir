import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("source adapter previews table selection with inferred schemas and null cells", async () => {
	const sourceRid = await call("/source-store/source/v3", { source: { type: "inline-rows", tables: {
		orders: [{ id: 7, total: 1.5 }, { id: 8, total: null }],
		customers: [{ name: "Ada", active: true }],
	} } });
	const preview = (table: string) => call("/preview/source-adapter", { sourceRid, sourceAdapter: { type: "inline-rows", config: { table } } });
	const orders = await preview("orders");
	expect(orders.type).toBe("tableResponseV2");
	expect(orders.tableResponseV2.columnSchema).toEqual([
		{ columnIdentifier: "id", foundryFieldSchema: { name: "id", type: "INTEGER", nullable: false } },
		{ columnIdentifier: "total", foundryFieldSchema: { name: "total", type: "DOUBLE", nullable: true } },
	]);
	expect(orders.tableResponseV2.rows[1].cells).toEqual([{ value: "8" }, { value: null }]);
	const customers = await preview("customers");
	expect(customers.tableResponseV2.rows).toEqual([{ cells: [{ value: "Ada" }, { value: "true" }] }]);
	expect((await preview("missing")).type).toBe("failure");
});
