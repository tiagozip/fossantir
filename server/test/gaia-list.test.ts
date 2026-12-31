import { describe, expect, test } from "bun:test";
import { createMapListLoader } from "../../web/gotham/gaia-list";

describe("Gaia saved map listing", () => {
	test("retains loaded items when a refresh fails and permits retry", async () => {
		let fail = false;
		let items = ["old"];
		let error = false;
		let loading = false;
		const loader = createMapListLoader(async () => { if (fail) throw new Error("503"); return ["new"]; }, {
			loaded: (value) => { items = value; error = false; }, failed: () => { error = true; }, pending: (value) => { loading = value; },
		});
		fail = true;
		await loader.load();
		expect(items).toEqual(["old"]);
		expect(error).toBe(true);
		expect(loading).toBe(false);
		fail = false;
		await loader.load();
		expect(items).toEqual(["new"]);
		expect(error).toBe(false);
	});
	test("ignores a stale initial response after a newer retry", async () => {
		let resolve: (items: string[]) => void = () => {};
		let count = 0;
		let items: string[] = [];
		const loader = createMapListLoader(() => ++count === 1 ? new Promise((r) => { resolve = r; }) : Promise.resolve(["new"]), {
			loaded: (value) => { items = value; }, failed: () => {}, pending: () => {},
		});
		const first = loader.load();
		await loader.load();
		resolve(["stale"]);
		await first;
		expect(items).toEqual(["new"]);
	});
});
