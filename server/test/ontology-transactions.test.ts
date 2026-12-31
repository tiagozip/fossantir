import { expect, test } from "bun:test";
import { pg } from "../db";
import service from "../services/ontology-transactions";

const call = async (path: string, input: unknown = {}, headers?: HeadersInit) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ method: "POST", path: url.pathname, url, req: new Request(url, { method: "POST", headers }), body: async () => input });
	expect(response).toBeDefined();
	return response!;
};

test("dry-run transactions accumulate and expose input edits", async () => {
	const started = await call("/transactions/create-dry-run", {});
	const { transactionId } = await started.json();
	expect(transactionId).toStartWith("ri.ontology.main.transaction.");
	expect((await call("/transactions/post-edits", { transactionId, edits: [{ type: "modify", primaryKey: "JFK" }] })).status).toBe(200);
	expect((await call("/transactions/post-edits", { transactionId, edits: [{ type: "delete", primaryKey: "LAX" }] })).status).toBe(200);
	const result = await (await call("/transactions/get-dry-run-edits", { transactionId })).json();
	expect(result.edits).toEqual([{ type: "modify", primaryKey: "JFK" }, { type: "delete", primaryKey: "LAX" }]);
	const [stored] = await pg`select dry_run, status, edits from ontology_transactions where transaction_id = ${transactionId}`;
	expect(stored.dry_run).toBe(true);
	expect(stored.edits).toEqual(result.edits);
});

test("privileged transactions persist attribution and commit state", async () => {
	const started = await call("/transactions/privileged-start-transaction", {}, { "On-Behalf-Of": "service-user" });
	const { transactionId } = await started.json();
	await call("/transactions/post-edits", { transactionId, edits: [{ type: "create", primaryKey: "SFO" }] });
	const committed = await (await call("/transactions/privileged-commit-transaction", { transactionId })).json();
	expect(committed.status).toBe("COMMITTED");
	const [stored] = await pg`select created_by, status, committed_at from ontology_transactions where transaction_id = ${transactionId}`;
	expect(stored.created_by).toBe("service-user");
	expect(stored.status).toBe("COMMITTED");
	expect(stored.committed_at).toBeInstanceOf(Date);
	expect((await call("/transactions/post-edits", { transactionId, edits: [] })).status).toBe(409);
});
