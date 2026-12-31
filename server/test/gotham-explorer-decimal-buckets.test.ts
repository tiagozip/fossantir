import { expect, test } from "bun:test";
import { filterStep, numericBuckets } from "../../web/gotham/explorer-path";

test("clicking decimal histogram ranges keeps exactly the number of objects shown", () => {
	for (const values of [[-5, -4.9], [0.1, 0.2, 0.3], [-0.7, -0.6, -0.5, 0.1, 0.2], [0.03, 0.04, 0.04, 0.08]]) {
		const objects = values.map((v, i) => ({ __apiName: "record", __primaryKey: String(i), v }));
		const buckets = numericBuckets(objects, "v");
		expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(values.length);
		for (const { from, to, count } of buckets) {
			const matching = filterStep(objects, { kind: "range", key: "v", min: from, max: to, maxExclusive: true });
			expect(matching.length).toBe(count);
		}
	}
});
