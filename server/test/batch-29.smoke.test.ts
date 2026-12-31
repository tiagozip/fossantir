import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import magritteCoordinator from "../services/magritte-coordinator";
import mapRenderingApi from "../services/map-rendering-api";
import mapRenderingService from "../services/map-rendering-service";
import mapRenderingServiceWs from "../services/map-rendering-service-ws";
import marketplace from "../services/marketplace";
import markings from "../services/markings";
import mcp from "../services/mcp";
import mcpServiceApi from "../services/mcp-service-api";
import mediaSets from "../services/mio";

const cases: {
	name: string;
	service: Service;
	path: string;
	method: string;
	unsupportedStatus?: number;
}[] = [
	{
		name: "magritte-coordinator",
		service: magritteCoordinator,
		path: "/magritte-coordinator/api/sources",
		method: "GET",
	},
	{
		name: "map-rendering-api",
		service: mapRenderingApi,
		path: "/map-rendering-service/api/styleMetadata",
		method: "PUT",
	},
	{
		name: "map-rendering-service-ws",
		service: mapRenderingServiceWs,
		path: "/map-rendering-service/ws",
		method: "GET",
		unsupportedStatus: 426,
	},
	{
		name: "map-rendering-service",
		service: mapRenderingService,
		path: "/map-rendering-service/api/styleMetadata",
		method: "PUT",
	},
	{
		name: "marketplace",
		service: marketplace,
		path: "/marketplace/api/marketplaces/bulk",
		method: "GET",
	},
	{
		name: "markings",
		service: markings,
		path: "/multipass/api/authz/markings/usable",
		method: "GET",
	},
	{
		name: "mcp-service-api",
		service: mcpServiceApi,
		path: "/mcp/api",
		method: "GET",
		unsupportedStatus: 404,
	},
	{ name: "mcp", service: mcp, path: "/fossantir/mcp", method: "POST" },
	{
		name: "media-sets",
		service: mediaSets,
		path: "/mio/api/media-set/read-tokens",
		method: "POST",
	},
];

for (const { name, service, path, method, unsupportedStatus } of cases) {
	test(`${name} exports a service`, () => {
		expect(service).toBeDefined();
	});

	const smoke = unsupportedStatus ? test.failing : test;
	const suffix = unsupportedStatus
		? `200 contract is unmet because the handler returns ${unsupportedStatus}`
		: "returns 200 and a JSON object";

	smoke(`${name} ${method} ${path} ${suffix}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};

		try {
			const res = await service.handle(ctx);
			expect(res).toBeDefined();
			if (!res) return;
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
			expect(res.status).toBe(200);
		} catch (error) {
			throw new Error(`${name} smoke check failed`, { cause: error });
		}
	});
}
