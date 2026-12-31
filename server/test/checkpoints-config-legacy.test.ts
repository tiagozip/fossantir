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

test("legacy configuration queries read and filter created configs", async () => {
	const type = `type-${crypto.randomUUID()}`;
	const otherType = `other-${crypto.randomUUID()}`;
	const created: string[] = [];
	try {
		const first = await call("/checkpoints/configuration/createConfigV2", { config: { checkpointType: type, promptLanguage: { checkpointTitle: "Review" } } });
		created.push(first.configRid);
		const other = await call("/checkpoints/configuration/createConfigV2", { config: { checkpointType: otherType, promptLanguage: { checkpointTitle: "Other" } } });
		created.push(other.configRid);
		const paths = [
			"/checkpoints/configuration/getAllConfigsV3",
			"/checkpoints/configuration/getConfigsV3",
			"/checkpoints/configuration/getConfigsV4",
			"/checkpoints/configuration/getConfigsWithBranches",
			"/checkpoints/configuration/getConfigsForChallengeV3",
			"/checkpoints/configuration/getConfigsForChallengeV4",
		];
		for (const path of paths) {
			const found = await call(path, { checkpointType: type });
			expect(found.checkpointConfigs.map((config: {configRid: string}) => config.configRid)).toEqual([first.configRid]);
			const empty = await call(path, { checkpointType: `absent-${type}` });
			expect(empty.checkpointConfigs).toEqual([]);
		}
		const batch = await call("/checkpoints/configuration/batchGetConfigsV4", {configRids: [other.configRid, "missing"]});
		expect(batch.checkpointConfigs.map((config: {configRid: string}) => config.configRid)).toEqual([other.configRid]);
	} finally {
		await pg`delete from checkpoint_configs where rid = any(${created}::text[])`;
	}
});
