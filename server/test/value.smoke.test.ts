import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import admin from "../services/admin";
import connectors from "../services/connectors";
import fossantirAi from "../services/fossantir-ai";
import fossantirData from "../services/fossantir-data";
import ingest from "../services/ingest";
import mcp from "../services/mcp";

const cases: {
	service: Service;
	path: string;
	method: string;
	status: number;
	shape: Record<string, unknown>;
}[] = [
	{
		service: fossantirData,
		path: "/fossantir/api/data/datasets",
		method: "GET",
		status: 200,
		shape: { datasets: expect.any(Array) },
	},
	{
		service: fossantirData,
		path: "/fossantir/api/data/datasets",
		method: "POST",
		status: 400,
		shape: { error: "name is required" },
	},
	{
		service: fossantirAi,
		path: "/fossantir/api/ai/catalog",
		method: "GET",
		status: 200,
		shape: { datasets: expect.any(Array) },
	},
	{
		service: fossantirAi,
		path: "/fossantir/api/ai/tools",
		method: "GET",
		status: 200,
		shape: { tools: expect.any(Array) },
	},
	{
		service: fossantirAi,
		path: "/fossantir/api/ai/sql",
		method: "POST",
		status: 400,
		shape: { error: "query is required" },
	},
	{
		service: connectors,
		path: "/fossantir/api/connectors",
		method: "POST",
		status: 400,
		shape: { error: "name and kind are required" },
	},
	{
		service: ingest,
		path: "/fossantir/api/ingest/datasets",
		method: "GET",
		status: 200,
		shape: { datasets: expect.any(Array) },
	},
	{
		service: ingest,
		path: "/fossantir/api/ingest/datasets",
		method: "POST",
		status: 400,
		shape: { error: "name is required" },
	},
	{
		service: admin,
		path: "/fossantir/admin/api/overview",
		method: "GET",
		status: 200,
		shape: {
			datasets: expect.any(Number),
			resources: expect.any(Number),
			users: expect.any(Number),
			principals: expect.any(Number),
			files: expect.any(Number),
			servicesLoaded: expect.any(Number),
			bundles: expect.any(Number),
			uptimeSeconds: expect.any(Number),
		},
	},
	{
		service: mcp,
		path: "/fossantir/mcp",
		method: "POST",
		status: 200,
		shape: {
			jsonrpc: "2.0",
			id: null,
			error: { code: -32700, message: "parse error" },
		},
	},
];

for (const { service, path, method, status, shape } of cases) {
	test(`${service.name}: ${method} ${path}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const response = await service.handle(ctx);
		expect(response).toBeInstanceOf(Response);
		if (!response) throw new Error(`${method} ${path} returned no response`);
		expect(response.status).toBe(status);
		expect(await response.json()).toMatchObject(shape);
	});
}

test("connectors: GET /fossantir/api/connectors/kinds", async () => {
	const path = "/fossantir/api/connectors/kinds";
	const url = new URL(`http://localhost${path}`);
	const method = "GET";
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	const response = await connectors.handle(ctx);
	expect(response).toBeInstanceOf(Response);
	if (!response) throw new Error(`${method} ${path} returned no response`);
	expect(response.status).toBe(200);
	const kinds = await response.json();
	expect(kinds).toBeArray();
	expect(kinds.length).toBeGreaterThan(0);
	for (const kind of kinds) {
		expect(kind).toMatchObject({
			id: expect.any(String),
			name: expect.any(String),
			description: expect.any(String),
			configFields: expect.any(Array),
		});
	}
});
