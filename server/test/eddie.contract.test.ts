import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/eddie/api";
let pipeline = "";

beforeAll(async () => {
	await loadServices();
	pipeline = (await (await call("POST", "/pipelines-v2/create", { name: "contract" })).json()).pipeline.rid;
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("POST natural-language-converter/get-timestamp-formats answers a formats array", async () => {
	const res = await call("POST", "/natural-language-converter/get-timestamp-formats", {
		timestamps: ["2026-11-26T10:00:00Z"],
	});
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		type: "success",
		success: { formats: ["yyyy-MM-dd'T'HH:mm:ssX"] },
	});
});

test("PUT natural-language-converter search endpoints answer results or node matches", async () => {
	const cases: Array<[string, unknown]> = [
		["/natural-language-converter/search-functions", { query: "concat", limit: 5 }],
		["/natural-language-converter/search-expressions", { query: "sum", limit: 5 }],
	];
	for (const [path, body] of cases) {
		const res = await call("PUT", path, body);
		const data = (await res.json()) as { results: unknown[] };
		expect(res.status).toBe(200);
		expect(Array.isArray(data.results)).toBe(true);
	}
	const res = await call("PUT", "/natural-language-converter/search-pipeline", {
		query: "join",
		snapshot: { transforms: [{ id: "a", transformId: "join" }, { id: "b", transformId: "filter" }] },
	});
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		matches: [{ nodeId: { type: "transform", transform: { id: "a" } } }],
	});
});

test("POST natural-language-converter/get-regex answers a regex with an explanation", async () => {
	const res = await call("POST", "/natural-language-converter/get-regex", { query: "digits" });
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		type: "success",
		success: { regex: "^\\d+$", explanation: "Matches one or more digits and nothing else." },
	});
});

test("POST natural-language-converter/get-coordinate-reference-system answers a crs or a tagged error", async () => {
	const path = "/natural-language-converter/get-coordinate-reference-system";
	const res = await call("POST", path, { type: "query", query: { query: "wgs84" } });
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ type: "success", success: { crs: "EPSG:4326" } });

	const unknown = await call("POST", path, { type: "query", query: { query: "unknown" } });
	expect(unknown.status).toBe(200);
	expect(await unknown.json()).toEqual({
		type: "error",
		error: { type: "generic", generic: { message: expect.any(String) } },
	});
});

test("POST pipelines-v2/get/by-rids maps each requested rid to its pipeline", async () => {
	const body = (await (
		await call("POST", "/pipelines-v2/get/by-rids", { pipelineRids: [pipeline] })
	).json()) as {
		pipelines: Record<string, { rid: string; backend: string; publishedSandboxes: string[] }>;
	};
	expect(body.pipelines[pipeline].rid).toBe(pipeline);
	expect(typeof body.pipelines[pipeline].backend).toBe("string");
	expect(Array.isArray(body.pipelines[pipeline].publishedSandboxes)).toBe(true);
});

test("POST pipelines-v2/get/by-created-at lists pipelines as an array of rids", async () => {
	const body = (await (
		await call("POST", "/pipelines-v2/get/by-created-at", {
			startTime: "2020-01-01T00:00:00Z",
		})
	).json()) as { pipelines: Array<{ rid: string }> };
	expect(Array.isArray(body.pipelines)).toBe(true);
	for (const item of body.pipelines) expect(item.rid).toMatch(/\.pipeline\./);
});

test("POST pipelines-v2/versions/bulk answers a versions map", async () => {
	const body = (await (
		await call("POST", "/pipelines-v2/versions/bulk", { versionRequests: [] })
	).json()) as { versions: Record<string, unknown> };
	expect(body.versions).toEqual({});
});

test("GET pipelines-v2 sandboxes/get/user and sandboxes/get/all list sandboxes with ids and flags", async () => {
	for (const path of [
		`/pipelines-v2/${pipeline}/sandboxes/get/user`,
		`/pipelines-v2/${pipeline}/sandboxes/get/all`,
	]) {
		const body = (await (await call("GET", path)).json()) as {
			sandboxes: Array<{ id: string; name: string; archived: boolean }>;
		};
		expect(Array.isArray(body.sandboxes)).toBe(true);
		for (const sandbox of body.sandboxes) {
			expect(typeof sandbox.id).toBe("string");
			expect(typeof sandbox.name).toBe("string");
			expect(typeof sandbox.archived).toBe("boolean");
		}
	}
});

test("POST pipelines-v2/resolve-job-groupings answers a groupings map", async () => {
	const body = (await (
		await call("POST", "/pipelines-v2/resolve-job-groupings", { jobRids: [] })
	).json()) as { groupings: Record<string, unknown> };
	expect(typeof body.groupings).toBe("object");
});

test("POST transformations logical type endpoints answer arrays", async () => {
	const available = (await (
		await call("POST", "/transformations/available-logical-types", {})
	).json()) as { logicalTypes: unknown[] };
	expect(Array.isArray(available.logicalTypes)).toBe(true);
	const response = await call("POST", "/transformations/logical-types", { logicalTypes: [] });
	expect(response.status).toBe(200);
	const definitions = (await response.json()) as { definitions: unknown[] };
	expect(definitions.definitions).toEqual([]);
});

test("POST logic/transformations/all/v2 answers every definition family as an array", async () => {
	const body = (await (await call("POST", "/logic/transformations/all/v2", {})).json()) as Record<
		string,
		unknown
	>;
	for (const key of [
		"allExpressionDefinitions",
		"allLlmToolSpecDefinitions",
		"allLogicalTypeDefinitions",
		"allModelDefinitions",
		"allTransformDefinitions",
	])
		expect(Array.isArray(body[key])).toBe(true);
});
