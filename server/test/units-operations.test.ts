import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import type { CodexUnit } from "../lib/codex-units";
import codexHub from "../services/codex-hub";

const call = async (path: string, payload?: unknown) => {
	const method = payload === undefined ? "GET" : "POST";
	const url = new URL(`http://localhost/codex-hub/api${path}`);
	const response = await codexHub.handle({
		req: new Request(url, { method }), url, path: url.pathname, method,
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response!.json();
};

test("unit and quantity lookups, batch and scalar conversions read the persisted registry", async () => {
	const original = await kvGet<CodexUnit[]>("codex-hub", "units");
	try {
		await call("/v1/units/unit");
		const registry = (await kvGet<CodexUnit[]>("codex-hub", "units"))!;
		await kvSet("codex-hub", "units", [...registry, {
			name: "furlong", alternateNames: ["fur"], quantity: "length", factor: 201.168, offset: 0,
		}]);
		expect(await call("/v1/units/unit")).toContain("furlong");
		expect(await call("/v1/units/quantity")).toContain("length");
		expect((await call("/v1/units/quantity/length")).units).toContain("furlong");
		expect((await call("/v1/units/unit/fur")).name).toBe("furlong");
		expect(await call("/v1/units/conversion/furlong")).toContain("meter");
		expect((await call("/v1/units/conversionV2/furlong")).meter.factor).toBe(201.168);
		expect((await call("/v1/units/batch/conversion", ["furlong", "gram"])).furlong).toContain("meter");
		expect((await call("/v1/units/batch/conversionV2", ["furlong"])).furlong.meter.factor).toBe(201.168);
	} finally {
		if (original) await kvSet("codex-hub", "units", original);
	}
});
