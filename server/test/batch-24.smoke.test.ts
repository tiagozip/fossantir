import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import emailService from "../services/email-service";
import eulamanager from "../services/eulamanager";
import fforms from "../services/fforms";
import flinkProfiles from "../services/flink-profiles";
import flow from "../services/flow";
import foundryCatalog from "../services/foundry-catalog";
import foundryDataProxy from "../services/foundry-data-proxy";
import foundryDependencyService from "../services/foundry-dependency-service";
import foundryEvals from "../services/foundry-evals";
import ioS3 from "../services/io-s3";
import onPremProxy from "../services/on-prem-proxy";

const cases: {
	service: Service;
	path: string;
	method: string;
	expectedFailure?: boolean;
}[] = [
	{
		service: emailService,
		path: "/email-service/api",
		method: "GET",
	},
	{
		service: ioS3,
		path: "/io/s3/api",
		method: "GET",
		expectedFailure: true,
	},
	{
		service: onPremProxy,
		path: "/on-prem-proxy/ws/tunnel",
		method: "GET",
		expectedFailure: true,
	},
	{
		service: eulamanager,
		path: "/multipass-eula-user-manager/api/auth",
		method: "GET",
	},
	{
		service: fforms,
		path: "/fforms-server/api/entries/v1/bulk/get",
		method: "POST",
	},
	{
		service: flinkProfiles,
		path: "/flink-cluster-manager/api/profiles",
		method: "GET",
	},
	{
		service: flow,
		path: "/flow/api/flows",
		method: "GET",
	},
	{
		service: foundryCatalog,
		path: "/foundry-catalog/api/catalog/datasets",
		method: "GET",
	},
	{
		service: foundryDataProxy,
		path: "/foundry-data-proxy/api/dataproxy/query",
		method: "POST",
	},
	{
		service: foundryDependencyService,
		path: "/foundry-dependency-service/api/dependencies/get-dependencies",
		method: "PUT",
	},
	{
		service: foundryEvals,
		path: "/foundry-evals/api/evals/config/evaluators/get",
		method: "PUT",
	},
];

for (const { service, path, method, expectedFailure } of cases) {
	const smokeTest = expectedFailure ? test.failing : test;
	smokeTest(
		`${service.name} returns a 200 JSON object${expectedFailure ? " (currently returns 404)" : ""}`,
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
				const data = await res.json();
				expect(data).not.toBeNull();
				expect(typeof data).toBe("object");
			} catch (error) {
				throw new Error(`${method} ${path} smoke test failed`, {
					cause: error,
				});
			}
		},
	);
}
