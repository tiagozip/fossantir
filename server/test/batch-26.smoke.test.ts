import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import foundryTelemetryService from "../services/foundry-telemetry-service";
import foundryTemplates from "../services/foundry-templates";
import foundryml from "../services/foundryml";
import functionExecutor from "../services/function-executor";
import functionRegistry from "../services/function-registry";
import fusion from "../services/fusion";
import gatekeeper from "../services/gatekeeper";
import graphqlGateway from "../services/graphql-gateway";

const cases: {
	name: string;
	service: Service;
	path: string;
	method: string;
	failure?: string;
}[] = [
	{
		name: "foundry-telemetry-service",
		service: foundryTelemetryService,
		path: "/foundry-telemetry-service/api/containers/ri.compass.main.folder.root/metrics/search",
		method: "POST",
	},
	{
		name: "foundry-templates",
		service: foundryTemplates,
		path: "/foundry-templates/api",
		method: "GET",
		failure: "the catch-all handler returns 404",
	},
	{
		name: "foundryml",
		service: foundryml,
		path: "/foundry-ml/api/import/v1/environments",
		method: "GET",
	},
	{
		name: "function-executor",
		service: functionExecutor,
		path: "/function-executor/api/functions/smoke/versions/1.0.0/execute",
		method: "POST",
	},
	{
		name: "function-registry",
		service: functionRegistry,
		path: "/function-registry/api/functions/listFunctions",
		method: "POST",
	},
	{
		name: "fusion",
		service: fusion,
		path: "/fusion/api/syncs",
		method: "GET",
	},
	{
		name: "gatekeeper",
		service: gatekeeper,
		path: "/multipass/api/authz/batch/operations",
		method: "POST",
	},
	{
		name: "graphql-gateway",
		service: graphqlGateway,
		path: "/graphql-gateway/api/bulk",
		method: "POST",
		failure: "the handler returns an event stream instead of JSON",
	},
];

for (const { name, service, path, method, failure } of cases) {
	const smoke = failure ? test.failing : test;
	smoke(
		`${name} returns a 200 JSON object${failure ? ` (${failure})` : ""}`,
		async () => {
			expect(service).toBeDefined();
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
				expect(res.status).toBe(200);
				const payload = await res.json();
				expect(payload).not.toBeNull();
				expect(typeof payload).toBe("object");
			} catch (error) {
				throw new Error(`${name} smoke failed`, { cause: error });
			}
		},
	);
}
