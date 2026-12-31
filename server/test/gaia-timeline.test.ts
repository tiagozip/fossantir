import { describe, expect, test } from "bun:test";
import { extendTimelineRange, timelineBuckets } from "../../web/gotham/gaia-timeline";

describe("Gaia timeline buckets", () => {
	test("uses unique day ranges rather than repeating date keys", () => {
		const { buckets } = timelineBuckets(["2025-01-01", "2025-01-01T20:30:00Z", "2025-01-03"]);
		expect(buckets).toEqual([
			{ start: "2025-01-01", end: "2025-01-01", count: 2 },
			{ start: "2025-01-02", end: "2025-01-02", count: 0 },
			{ start: "2025-01-03", end: "2025-01-03", count: 1 },
		]);
	});
	test("ignores invalid dates and preserves counts across long ranges", () => {
		const { buckets } = timelineBuckets(["2024-01-01", "invalid", "2024-02-30", "2025-01-01"]);
		expect(buckets.length).toBeLessThanOrEqual(96);
		expect(buckets.reduce((total, bucket) => total + bucket.count, 0)).toBe(2);
		expect(new Set(buckets.map((bucket) => bucket.start)).size).toBe(buckets.length);
		expect(buckets.at(-1)?.end).toBe("2025-01-01");
		expect(timelineBuckets(["invalid"]).buckets).toEqual([]);
	});
});

describe("Gaia timeline range extension", () => {
	test("starts a fresh single-bucket range without a shift", () => {
		expect(extendTimelineRange(undefined, ["2025-01-03", "2025-01-03"])).toEqual(["2025-01-03", "2025-01-03"]);
	});
	test("extends the existing range to cover an earlier or later bucket", () => {
		expect(extendTimelineRange(["2025-01-03", "2025-01-03"], ["2025-01-05", "2025-01-05"])).toEqual(["2025-01-03", "2025-01-05"]);
		expect(extendTimelineRange(["2025-01-03", "2025-01-05"], ["2025-01-01", "2025-01-01"])).toEqual(["2025-01-01", "2025-01-05"]);
		expect(extendTimelineRange(["2025-01-03", "2025-01-05"], ["2025-01-04", "2025-01-04"])).toEqual(["2025-01-03", "2025-01-05"]);
	});
});
