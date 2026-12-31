import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/magritte-coordinator/api";
const source = "ri.magritte.main.source.contract";

beforeAll(async () => {
	await loadServices();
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

test("GET source-store/sources/rids lists source rids as an array", async () => {
	const rids = (await (await call("GET", "/source-store/sources/rids")).json()) as unknown[];
	expect(Array.isArray(rids)).toBe(true);
});

test("GET source-store/sources/descriptions answers a map", async () => {
	const body = await (await call("GET", "/source-store/sources/descriptions")).json();
	expect(typeof body).toBe("object");
});

test("POST source-store bulk endpoints answer a map for requested sources", async () => {
	const paths = [
		"/source-store/sources/metadata",
		"/source-store/sources/config/bulk",
		"/source-store/sources/description/bulk",
		"/source-store/sources/api-names/bulk",
		"/source-store/sources/agents/bulk",
	];
	for (const path of paths) {
		const res = await call("POST", path, { sourceRids: [source] });
		expect(res.status).toBe(200);
		expect(typeof (await res.json())).toBe("object");
	}
});

test("GET source-store/source/checkCanAddSource answers canAddSource", async () => {
	const body = (await (await call("GET", "/source-store/source/checkCanAddSource")).json()) as {
		canAddSource: boolean;
	};
	expect(typeof body.canAddSource).toBe("boolean");
});

test("GET managed-sources/sources maps each source type to its plugin", async () => {
	const body = (await (await call("GET", "/managed-sources/sources")).json()) as Record<
		string,
		{ name: string; capabilities: unknown[] }
	>;
	expect(typeof body).toBe("object");
	for (const plugin of Object.values(body)) {
		expect(typeof plugin.name).toBe("string");
		expect(Array.isArray(plugin.capabilities)).toBe(true);
	}
});

test("GET managed-sources/sources/metadata answers a map of artifacts", async () => {
	const body = await (await call("GET", "/managed-sources/sources/metadata")).json();
	expect(typeof body).toBe("object");
});

test("POST extract-store and streaming bulk endpoints answer maps for unknown sources", async () => {
	const cases: Array<[string, unknown]> = [
		["/extract-store/extracts/count", { sourceRids: [source] }],
		["/extract-store/extracts/metadata", { extractRids: [] }],
		["/streaming/extracts/get-for-sources", { sourceRids: [source] }],
		["/bootvisor/host/bulk", { agentIds: [] }],
	];
	for (const [path, body] of cases) {
		const res = await call("POST", path, body);
		expect(res.status).toBe(200);
		expect(typeof (await res.json())).toBe("object");
	}
});
