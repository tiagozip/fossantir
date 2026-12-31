import { expect, test } from "bun:test";
import mcpServiceApi from "./mcp-service-api";

const call = async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await mcpServiceApi.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => input,
	});
	expect(response).toBeInstanceOf(Response);
	if (!response) throw new Error(`mcpServiceApi did not handle ${method} ${path}`);
	return response;
};

test("mcpServiceApi returns NOT_FOUND for subpaths that are not the mcp endpoint", async () => {
	const res = await call("/mcp/api/ri.mcp.main.server.missing", "POST");
	expect(res.status).toBe(404);
	const body = await res.json();
	expect(body.errorCode).toBe("NOT_FOUND");
	expect(body.errorName).toBe("Default:NotFound");
	expect(body.parameters.path).toBe("/mcp/api/ri.mcp.main.server.missing");
});

test("mcpServiceApi requires a bearer token on the mcp endpoint", async () => {
	const res = await call("/mcp/api", "POST");
	expect(res.status).toBe(401);
	expect(res.headers.get("www-authenticate")).toBe("Bearer");
});

test("mcpServiceApi ignores paths outside prefix", async () => {
	const url = new URL(`http://localhost/other`);
	const response = await mcpServiceApi.handle({
		req: new Request(url, { method: "GET" }),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(response).toBeUndefined();
});
