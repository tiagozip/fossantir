import { describe, expect, test } from "bun:test";
import { computedStats, statsV1Result } from "../services/foundry-stats";

const datasetRid = "ri.foundry.main.dataset.airports";
const branch = "master";

describe("foundry-stats", () => {
	test("statsV1Result includes column stats and exact values", async () => {
		const stats = await computedStats(datasetRid, branch);
		expect(typeof stats.rowCount).toBe("number");
		expect(stats.rowCount).toBeGreaterThan(0);

		const v1 = statsV1Result(stats);
		expect(v1.type).toBe("succeededDatasetResult");
		const columns = v1.succeededDatasetResult.stats.columns;
		expect(Object.keys(columns).length).toBeGreaterThan(0);

		const rowCount = v1.succeededDatasetResult.stats.rowCount;
		expect(rowCount.type).toBe("exactValue");
		expect(rowCount.exactValue.value).toBe(stats.rowCount);
	});
});
