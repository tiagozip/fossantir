import { describe, expect, test } from "bun:test";
import { createMapSaveGate } from "../../web/gotham/gaia-save";

describe("Gaia map save gate", () => {
	test("allows one save at a time and permits retries after completion", () => {
		const gate = createMapSaveGate();
		const token = gate.start();
		if (token === undefined) throw new Error("Save did not start");
		expect(gate.start()).toBeUndefined();
		gate.finish(token);
		const retry = gate.start();
		if (retry === undefined) throw new Error("Retry did not start");
		expect(gate.current(token)).toBe(false);
		expect(gate.current(retry)).toBe(true);
		gate.finish(token);
		expect(gate.start()).toBeUndefined();
	});
	test("ignores an old response after starting a new map", () => {
		const gate = createMapSaveGate();
		const old = gate.start() as number;
		gate.reset();
		const current = gate.start() as number;
		expect(gate.current(old)).toBe(false);
		expect(gate.current(current)).toBe(true);
		gate.finish(old);
		expect(gate.start()).toBeUndefined();
		gate.finish(current);
		expect(gate.start()).toBeGreaterThan(current);
	});
});
