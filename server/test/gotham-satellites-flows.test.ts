import { expect, test } from "bun:test";
import { editableTarget, nextSpeed, passBars, plannerIds, timeCommand } from "../../web/gotham/sat-planner";

const hour = 3_600_000;

test("planner ids keep visible imaging satellites with a required sensor type", () => {
	const sats = [
		{ id: 1, sensor: "MSI" },
		{ id: 2, sensor: "SAR" },
		{ id: 3 },
		{ id: 4, sensor: "SAR" },
	];
	expect(plannerIds(sats, [true, true, true, true], [])).toEqual([1, 2, 4]);
	expect(plannerIds(sats, [true, true, true, false], ["SAR"])).toEqual([2]);
	expect(plannerIds(sats, [true, true, true, true], ["MSI", "SAR"])).toEqual([1, 2, 4]);
});

test("pass bars are placed inside the timeline window and clipped at its edges", () => {
	const start = Date.UTC(2026, 0, 1);
	const bars = passBars(
		[
			{ id: 1, start: start + hour, end: start + 2 * hour, peak: start + 1.5 * hour, elevation: 40 },
			{ id: 2, start: start - hour, end: start + hour / 2, peak: start, elevation: 20 },
			{ id: 3, start: start + 7 * hour, end: start + 8 * hour, peak: start + 7.5 * hour, elevation: 30 },
			{ id: 4, start: start + 3 * hour, end: start + 3 * hour, peak: start + 3 * hour, elevation: 12 },
		],
		start,
		6 * hour,
	);
	expect(bars.map((b) => b.id)).toEqual([1, 2, 4]);
	expect(bars[0].left).toBeCloseTo(100 / 6);
	expect(bars[0].width).toBeCloseTo(100 / 6);
	expect(bars[1].left).toBe(0);
	expect(bars[1].width).toBeCloseTo(100 / 12);
	expect(bars[2].width).toBeGreaterThan(0);
});

test("keyboard commands drive the simulation clock", () => {
	expect(timeCommand(" ", false)).toEqual({ kind: "play" });
	expect(timeCommand("l", false)).toEqual({ kind: "live" });
	expect(timeCommand("ArrowRight", false)).toEqual({ kind: "step", ms: 60_000 });
	expect(timeCommand("ArrowLeft", true)).toEqual({ kind: "step", ms: -hour });
	expect(timeCommand("ArrowUp", false)).toEqual({ kind: "speed", step: 1 });
	expect(timeCommand("Home", false)).toEqual({ kind: "edge", edge: "start" });
	expect(timeCommand("x", false)).toBeUndefined();
	expect(nextSpeed([1, 10, 60], 10, 1)).toBe(60);
	expect(nextSpeed([1, 10, 60], 60, 1)).toBe(60);
	expect(nextSpeed([1, 10, 60], 1, -1)).toBe(1);
	expect(editableTarget(null)).toBe(false);
});
