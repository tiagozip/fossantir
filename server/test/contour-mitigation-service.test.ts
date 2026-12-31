import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import contour from "../services/contour";

registerExtraSeed();
const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, { method });
	const response = await contour.handle({ req, url, path: url.pathname, method, body: async () => value });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("mitigation warnings reflect source dataset access policies", async () => {
	const dataset = "ri.foundry.main.dataset.orders";
	const analysis = await call("/analyses/create-analysis/v3", "POST");
	const ref = await call("/refs", "POST", { id: dataset, refName: "Orders" });
	await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", { refId: ref.id.rid });
	clearPolicies(dataset);
	expect(await call(`/mitigation/${analysis.rid}/warning?refRid=${ref.id.rid}`)).toBeNull();
	try {
		attachPolicy(dataset, "gps:view", { type: "deny" });
		expect(await call(`/mitigation/${analysis.rid}/warning?refRid=${ref.id.rid}`)).toContain("Orders");
		expect(await call(`/mitigation/${analysis.rid}/warning`)).toContain("Row-level access policies");
	} finally {
		clearPolicies(dataset);
	}
});
