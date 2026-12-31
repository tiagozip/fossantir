import { expect, test } from "bun:test";
import { calendarYearStep, countAxis, timelineTick } from "../../web/gotham/graph-axis";

test("aligns long Timeline year ticks to calendar intervals rather than the first event", () => {
	const labels = Array.from({ length: 71 }, (_, index) => String(1953 + index));
	expect(labels.map((label, index) => timelineTick(label, index, labels.length, "years")).filter(Boolean)).toEqual([
		"1955", "1960", "1965", "1970", "1975", "1980", "1985", "1990", "1995", "2000", "2005", "2010", "2015", "2020",
	]);
	expect(calendarYearStep(70)).toBe(5);
	expect(calendarYearStep(0)).toBe(1);
	expect(calendarYearStep(350)).toBe(50);
	expect(timelineTick("invalid", 0, 10, "years")).toBe("");
});

test("reduces tick density for narrow charts without changing calendar alignment", () => {
	const labels = Array.from({ length: 71 }, (_, index) => String(1953 + index));
	const narrow = labels.map((label, index) => timelineTick(label, index, labels.length, "years", 160)).filter(Boolean);
	expect(narrow).toEqual(["2000"]);
	expect(labels.map((label, index) => timelineTick(label, index, labels.length, "years", 800)).filter(Boolean)).toHaveLength(14);
	expect(timelineTick("Jan 24", 0, 24, "months", 100)).toBe("Jan 24");
	expect(timelineTick("Mar 24", 2, 24, "months", 100)).toBe("");
	const short = Array.from({ length: 7 }, (_, index) => String(2023 + index));
	expect(short.map((label, index) => timelineTick(label, index, short.length, "years", 40)).filter(Boolean)).toEqual(["2023"]);
});

test("uses a count scale that contains all stacked values", () => {
	expect(countAxis(14)).toEqual({ ceiling: 15, ticks: [0, 5, 10, 15] });
	expect(countAxis(3)).toEqual({ ceiling: 3, ticks: [0, 1, 2, 3] });
	expect(countAxis(0)).toEqual({ ceiling: 1, ticks: [0, 1] });
	expect(countAxis(Number.NaN)).toEqual({ ceiling: 1, ticks: [0, 1] });
	expect(countAxis(120)).toEqual({ ceiling: 150, ticks: [0, 50, 100, 150] });
});

test("retains readable monthly tick sampling and short year spans", () => {
	expect(timelineTick("2021", 1, 4, "years")).toBe("2021");
	expect(timelineTick("Jan 24", 0, 24, "months")).toBe("Jan 24");
	expect(timelineTick("Feb 24", 1, 24, "months")).toBe("");
	expect(timelineTick("Mar 24", 2, 24, "months")).toBe("Mar 24");
});
