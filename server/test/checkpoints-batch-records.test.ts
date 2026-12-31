import { expect, test } from "bun:test";
import { pg } from "../db";
import checkpoints from "../services/checkpoints";

const call = async (path: string, data: unknown) => {
	const url = new URL(`http://localhost/checkpoints/api${path}`);
	const response = await checkpoints.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => data });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("batch checkpoint creation preserves request groups and persists records", async () => {
	const config = await call("/checkpoints/configuration/createConfigV3", { checkpointType: `batch-${crypto.randomUUID()}` });
	const rid = config.config.configRid as string;
	const request = (item: string) => ({ checkpointConfigRid: rid, checkpointedItemIds: [item], type: "COMPASS_IMPORT" });
	try {
		const result = await call("/checkpoints/batchCreateCheckpoints", { createCheckpointRequests: [[request("a")], [request("b"), request("c")]] });
		expect(result.checkpoints.map((group: { checkpoints: unknown[] }) => group.checkpoints.length)).toEqual([1, 2]);
		expect(result.checkpoints[0].checkpoints[0].interactionRid).toBe(result.checkpoints[1].checkpoints[0].interactionRid);
		const rids = result.checkpoints.flatMap((group: { checkpoints: Array<{ checkpointRid: string }> }) => group.checkpoints.map((record) => record.checkpointRid));
		const rows = await pg`select rid from checkpoint_records where rid = any(${rids}::text[])`;
		expect(rows).toHaveLength(3);
		await pg`delete from checkpoint_records where rid = any(${rids}::text[])`;
	} finally {
		await pg`delete from checkpoint_configs where rid = ${rid}`;
	}
});
