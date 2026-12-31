import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser, insertToken, sha256 } from "../lib/accounts";
import { files, resources, schemas, transactions } from "../lib/store";
import mcpServiceApi from "../services/mcp-service-api";

test("a bearer token cannot read another organization's dataset through MCP", async () => {
	const suffix = randomUUID().slice(0, 8);
	const owner = await createUser({ username: `mcp-owner-${suffix}` });
	const attacker = await createUser({ username: `mcp-attacker-${suffix}` });
	const ownerOrg = createOrganization(`mcp-owner-${suffix}`);
	const attackerOrg = createOrganization(`mcp-attacker-${suffix}`);
	setOrganizationMembers(ownerOrg.rid, [owner.id]);
	setOrganizationMembers(attackerOrg.rid, [attacker.id]);
	const rid = `ri.foundry.main.dataset.mcp-secret-${suffix}`;
	const name = `mcp-secret-${suffix}`;
	const txn = `ri.foundry-catalog.main.transaction.mcp-secret-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid, name, type: "dataset", parent: null, createdBy: owner.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "secret", type: "STRING", nullable: true }] });
	transactions.push({ rid: txn, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	files.push({ path: "part.csv", datasetRid: rid, transactionRid: txn, sizeBytes: 23, content: "id,secret\n1,private-data\n" });
	const token = `mcp.test.${randomUUID()}`;
	await insertToken({ id: randomUUID(), userId: attacker.id, name: "attacker", description: "", hash: sha256(token), clientId: "test", state: "ENABLED", expiresAt: Date.now() + 3600000 });
	const post = async (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
		const url = new URL("http://localhost/mcp/api");
		const body = { jsonrpc: "2.0", id: 1, method, params };
		const response = await mcpServiceApi.handle({ req: new Request(url, { method: "POST", headers: { authorization: `Bearer ${token}`, ...(sessionId ? { "mcp-session-id": sessionId } : {}) }, body: JSON.stringify(body) }), url, path: url.pathname, method: "POST", body: async () => body });
		if (!response) throw new Error("MCP not handled");
		return response;
	};
	const initialized = await post("initialize", { protocolVersion: "2025-11-25" });
	const session = initialized.headers.get("mcp-session-id") ?? "";
	const call = async (method: string, params: Record<string, unknown>) => (await (await post(method, params, session)).json()) as Record<string, any>;
	const listing = await call("resources/list", {});
	expect(JSON.stringify(listing)).not.toContain(name);
	const read = await call("resources/read", { uri: `fossantir://datasets/${name}` });
	expect(JSON.stringify(read)).not.toContain("private-data");
	for (const [tool, args] of [
		[`query_${name}`, {}],
		[`get_${name}`, { primaryKey: "1" }],
		["run_sql", { dataset: rid, query: "SELECT * FROM dataset" }],
	] as const) {
		const result = await call("tools/call", { name: tool, arguments: args });
		expect(JSON.stringify(result)).not.toContain("private-data");
	}
});
