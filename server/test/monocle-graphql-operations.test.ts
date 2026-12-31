import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/monocle";

registerExtraSeed();

test("monocle graphql resolves dataset schemas and transactions by branch", async () => {
	const url = new URL("http://localhost/monocle/api/graphql");
	const query = async (field: string, datasets: { rid: string; branch: string }[]) => {
		const response = await service.handle({
			path: url.pathname,
			url,
			method: "POST",
			req: new Request(url, { method: "POST" }),
			body: async () => ({ query: `query q { ret: ${field}(ridAndBranches: $datasets) { rid branch } }`, variables: { datasets } }),
		});
		if (!response) throw new Error("unhandled graphql query");
		expect(response.status).toBe(200);
		return (await response.json()).data.ret;
	};
	const known = { rid: "ri.foundry.main.dataset.orders", branch: "master" };
	const unknown = { rid: "ri.foundry.main.dataset.orders", branch: "missing" };
	const schemas = await query("schemas", [known, unknown]);
	expect(schemas[0].schema.fieldSchemaList.map((field: { name: string }) => field.name)).toContain("order_id");
	expect(schemas[1].schema).toBeNull();
	const transactions = await query("transactions", [unknown, known]);
	expect(transactions[0].transaction).toBeNull();
	expect(transactions[1].transaction).toMatchObject({ datasetRid: known.rid, branchId: "master", status: "COMMITTED" });
});
