import { expect, test } from "bun:test";
import { resources, schemas, transactions } from "../lib/store";
import eddie from "../services/eddie";

test("POST /eddie/api/input-resolution/resolve-v2 resolves committed transactions using branch fallbacks", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid, type: "dataset", name: "input", parent: "ri.compass.main.folder.proj-demo", createdBy: "user-1", createdAt: now, updatedAt: now });
	schemas.push({ datasetRid: rid, branchId: "fallback", fields: [{ name: "value", type: "STRING", nullable: false }] });
	transactions.push({ rid: "ri.foundry.main.transaction.resolved", datasetRid: rid, branchId: "fallback", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	transactions.push({ rid: "ri.foundry.main.transaction.open", datasetRid: rid, branchId: "master", status: "OPEN", type: "SNAPSHOT", startedAt: now, closedAt: null });
	transactions.push({ rid: "ri.foundry.main.transaction.old", datasetRid: rid, branchId: "fallback", status: "COMMITTED", type: "SNAPSHOT", startedAt: "2024-01-01T00:00:00Z", closedAt: "2024-01-01T00:00:00Z" });
	const url = new URL("http://localhost/eddie/api/input-resolution/resolve-v2");
	const response = await eddie.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ inputs: [{ type: "dataset", dataset: { rid } }, { type: "dataset", dataset: { rid: "missing" } }], branch: "experiment", fallbackBranches: ["fallback"] }) });
	expect(response?.status).toBe(200);
	const data = await response?.json();
	expect(data.resolvedInputs[0].resolvedInput).toEqual({ type: "dataset", dataset: { branch: "fallback", endTransactionRid: "ri.foundry.main.transaction.resolved", schemaId: rid } });
	expect(data.resolvedInputs[1].resolvedInput.error[0].type).toBe("generic");
	const second = await eddie.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ inputs: [{ type: "dataset", dataset: { rid } }], branch: "unavailable", fallbackBranches: [] }) });
	expect((await second?.json()).resolvedInputs[0].resolvedInput.error[0].type).toBe("datasetBranchNotFound");
});
