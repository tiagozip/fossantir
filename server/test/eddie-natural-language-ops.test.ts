import { expect, test } from "bun:test";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import eddie from "../services/eddie";

const call = async (path: string, payload: unknown, method = "POST") => {
	const url = new URL(`http://localhost/eddie/api/natural-language-converter/${path}`);
	const response = await eddie.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("regex generation translates supported natural-language rules", async () => {
	const prefix = await call("get-regex", { query: "starts with INV-" });
	const digits = await call("get-regex", { query: "digits" });
	expect(prefix.success.regex).toBe("^INV-");
	expect(digits.success.regex).toBe("^\\d+$");
});

test("timestamp format inference validates every sample", async () => {
	const iso = await call("get-timestamp-formats", { timestamps: ["2024-01-02", "2025-12-30"] });
	const slash = await call("get-timestamp-formats", { timestamps: ["2024/01/02"] });
	expect(iso.success.formats).toContain("yyyy-MM-dd");
	expect(slash.success.formats).toContain("yyyy/MM/dd");
});

test("coordinate reference systems are inferred from the query", async () => {
	expect((await call("get-coordinate-reference-system", { query: { query: "WGS84 longitude latitude" } })).success.crs).toBe("EPSG:4326");
	expect((await call("get-coordinate-reference-system", { query: { query: "Web Mercator" } })).success.crs).toBe("EPSG:3857");
});

test("expression and function searches use live catalogs", async () => {
	const upper = await call("search-expressions", { query: "upper" }, "PUT");
	const sum = await call("search-functions", { query: "sum order" }, "PUT");
	expect(upper.results.some((entry: { name: string }) => entry.name === "upper")).toBe(true);
	expect(sum.results.some((entry: { displayName: string }) => entry.displayName.includes("Sum order"))).toBe(true);
	expect((await call("search-expressions", { query: "not-an-expression" }, "PUT")).results).toEqual([]);
	expect((await call("search-functions", { query: "not-a-function" }, "PUT")).results).toEqual([]);
});

test("pipeline search and explanation inspect the supplied graph", async () => {
	const snapshot = { transforms: [{ id: "clean", name: "Clean Orders", transformId: "filter", arguments: { condition: "valid" } }, { id: "join", name: "Join Customers", transformId: "join", arguments: {} }], targets: [{ id: "out", name: "Orders output" }] };
	const search = await call("search-pipeline", { snapshot, query: "customers" }, "PUT");
	const explanation = await call("explain-v2", { pipeline: snapshot, nodeToExplain: { transform: { id: "clean" } } });
	expect(search.matches[0].nodeId.transform.id).toBe("join");
	expect(explanation.explanation).toContain("Clean Orders: apply filter");
	expect((await call("search-pipeline", { query: "unknown", snapshot }, "PUT")).matches).toEqual([]);
	expect((await call("explain-v2", { nodeToExplain: { transform: { id: "join" } }, pipeline: snapshot })).explanation).toContain("Join Customers: apply join");
});

test("proposal description computes a graph diff", async () => {
	const oldSnapshot = { transforms: [{ id: "a", transformId: "select" }, { id: "b", transformId: "filter" }] };
	const newSnapshot = { transforms: [{ id: "a", transformId: "rename" }, { id: "c", transformId: "join" }] };
	const result = await call("proposal-description", { oldSnapshot, newSnapshot, userProposal: "Prepare release" }, "PUT");
	expect(result.proposalDescription).toContain("add 1, remove 1, modify 1");
	expect((await call("proposal-description", { oldSnapshot, newSnapshot: oldSnapshot, userProposal: "Prepare release" }, "PUT")).proposalDescription).toContain("add 0, remove 0, modify 0");
});

test("aip enablement reads the configured model provider store", async () => {
	const timestamp = new Date().toISOString();
	await saveProvider({ id: "ops064-nlc", name: "Local", type: "echo", baseUrl: "echo://local", apiKey: null, keyHint: null, models: ["nlc"], createdAt: timestamp, updatedAt: timestamp });
	const result = await call("aip-enabled", {});
	expect(result.aipEnabled).toBe(true);
	expect(result.enabledFeatures).toContain("proposalDescription");
	await removeProvider("ops064-nlc");
	expect((await call("aip-enabled", {})).aipEnabled).toBe(false);
});
