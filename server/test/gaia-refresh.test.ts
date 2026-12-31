import { describe, expect, test } from "bun:test";
import { startMapQueryRefresh } from "../../web/gotham/gaia-refresh";

describe("Gaia live Search for refresh", () => {
	test("uses the documented 30 second cadence and does not overlap slow refreshes", async () => {
		let tick = () => {};
		let delay = 0;
		let stopped = false;
		let calls = 0;
		let release = () => {};
		const stop = startMapQueryRefresh(() => {
			calls += 1;
			return new Promise<void>((resolve) => { release = resolve; });
		}, (callback, milliseconds) => {
			tick = callback;
			delay = milliseconds;
			return () => { stopped = true; };
		});
		expect(delay).toBe(30_000);
		tick();
		tick();
		await Promise.resolve();
		expect(calls).toBe(1);
		release();
		await new Promise((resolve) => setTimeout(resolve, 0));
		tick();
		await Promise.resolve();
		expect(calls).toBe(2);
		stop();
		tick();
		expect(stopped).toBe(true);
		expect(calls).toBe(2);
	});
	test("continues after a failed refresh", async () => {
		let tick = () => {};
		let calls = 0;
		startMapQueryRefresh(async () => {
			calls += 1;
			if (calls === 1) throw new Error("offline");
		}, (callback) => {
			tick = callback;
			return () => {};
		});
		tick();
		await new Promise((resolve) => setTimeout(resolve, 0));
		tick();
		await Promise.resolve();
		expect(calls).toBe(2);
	});
});
