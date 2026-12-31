import { expect, test } from "bun:test";
import { aggregates, chartStatistic } from "../../web/gotham/explorer-statistic";

test("the six single statistics aggregate finite numbers in the current result set", () => {
	const objects = [2, 4, 4, null, Number.NaN, Number.POSITIVE_INFINITY].map((score, i) => ({ __apiName: "record", __primaryKey: String(i), score }));
	expect(aggregates.map((operation) => chartStatistic(objects, "score", operation))).toEqual([10, 10 / 3, 2, 4, 3, 2]);
	expect(aggregates.map((operation) => chartStatistic([], "score", operation))).toEqual([undefined, undefined, undefined, undefined, 0, 0]);
});
