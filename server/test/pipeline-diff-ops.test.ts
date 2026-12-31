import { expect, test } from "bun:test";
import { kvGet } from "../db";
import aiFde from "../services/ai-fde";

const call = async (path: string, method: string, payload: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("snapshot diff compares supplied graph transforms", async () => {
	const same = await call("/diff-tests/compute-for-snapshots", "POST", {
		leftSnapshots: { transforms: [{ id: "same" }] },
		rightSnapshots: { transforms: [{ id: "same" }] },
	});
	expect(same.diff.instantiatedTransformChanges).toEqual([]);
	const diff = await call("/diff-tests/compute-for-snapshots", "POST", {
		leftSnapshots: { transforms: [{ id: "removed" }] },
		rightSnapshots: { transforms: [{ id: "added" }] },
	});
	expect(diff.diff.instantiatedTransformChanges.map((change: { type: string }) => change.type)).toEqual([
		"transformAdded", "transformDeleted",
	]);
});

test("version diff compares display inputs", async () => {
	const same = await call("/diff-tests/compute-for-versions", "PUT", {
		left: { display: { datasets: [] } },
		right: { display: { datasets: [] } },
	});
	expect(same.displayDiff.type).toBe("none");
	const diff = await call("/diff-tests/compute-for-versions", "PUT", {
		left: { display: { datasets: [] } },
		right: { display: { datasets: [{ rid: "orders" }] } },
	});
	expect(diff.displayDiff.modified.datasetInputChanges).toEqual(["orders"]);
});

test("reviewed proposal changes persist and are read by proposal diff", async () => {
	const proposalRid = `ri.eddie.main.proposal.${crypto.randomUUID()}`;
	const changes = { transformIds: ["t-1"] };
	const result = await call("/diff-tests/proposal/set-reviewed-changes", "PUT", {
		proposalRid,
		reviewedChanges: changes,
	});
	expect(result.reviewedChanges).toEqual(changes);
	expect((await kvGet<Record<string, unknown>>("eddie", "reviewed-changes"))?.[proposalRid]).toEqual(changes);
	const read = await call("/diff-tests/proposal/compute", "PUT", { proposalRid });
	expect(read.reviewedChanges).toEqual(changes);
});
