import { expect, test } from "bun:test";
import { setDependencies } from "../lib/dependency-graph";
import { transactions } from "../lib/store";
import service from "../services/monocle";

const call = async (rids: string[]) => {
	const url = new URL("http://localhost/monocle/api/staleness");
	const method = "POST";
	const response = await service.handle({ req: new Request(url, { method }), method, path: url.pathname, url, body: async () => ({ rids }) });
	if (!response) throw new Error("Unhandled staleness");
	expect(response.status).toBe(200);
	return response.json();
};

test("staleness compares committed lineage inputs against output transactions", async () => {
	const input = "ri.foundry.main.dataset.flights";
	const output = "ri.foundry.main.dataset.airports";
	await setDependencies(output, [{ rid: input }]);
	const now = new Date(Date.now() + 1000).toISOString();
	const first = { rid: crypto.randomUUID(), datasetRid: input, branchId: "master", status: "COMMITTED" as const, type: "SNAPSHOT" as const, startedAt: now, closedAt: now };
	transactions.push(first);
	try {
		const stale = await call([output, "unknown"]);
		expect(stale.staleness[output].parentOutOfDateCause.isDataOutOfDate).toBe(true);
		expect(stale.staleness.unknown).toBeUndefined();
		const later = new Date(Date.now() + 2000).toISOString();
		const rebuilt = { ...first, rid: crypto.randomUUID(), datasetRid: output, startedAt: later, closedAt: later };
		transactions.push(rebuilt);
		try {
			expect((await call([output])).staleness[output]).toEqual({ parentOutOfDateCause: null, ancestorOutOfDateCause: null });
		} finally {
			transactions.splice(transactions.indexOf(rebuilt), 1);
		}
	} finally {
		transactions.splice(transactions.indexOf(first), 1);
		await setDependencies(output, []);
	}
});
