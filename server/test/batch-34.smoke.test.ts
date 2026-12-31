import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import sparkConfigurationService from "../services/spark-configuration-service";
import sparkModuleManager from "../services/spark-module-manager";
import sparkUi from "../services/spark-ui";
import stargate from "../services/stargate";
import stemma from "../services/stemma";
import stemmaPullRequest from "../services/stemma-pull-request";
import supportManager from "../services/support-manager";
import syncService from "../services/sync-service";
import tables from "../services/tables";

const cases: {
	name: string;
	service: Service;
	path: string;
	method: string;
	expectedFailure?: boolean;
}[] = [
	{
		name: "spark-configuration-service returns 404 until a route is implemented",
		service: sparkConfigurationService,
		path: "/spark-configuration-service/api",
		method: "GET",
		expectedFailure: true,
	},
	{
		name: "spark-module-manager",
		service: sparkModuleManager,
		path: "/spark-module-manager/api/modules",
		method: "GET",
	},
	{
		name: "spark-ui",
		service: sparkUi,
		path: "/spark-ui/api/v1/applications",
		method: "GET",
	},
	{
		name: "stargate",
		service: stargate,
		path: "/stargate/api/user-directories",
		method: "GET",
	},
	{
		name: "stemma-pull-request",
		service: stemmaPullRequest,
		path: "/stemma-pull-request/api/pulls",
		method: "GET",
	},
	{
		name: "stemma",
		service: stemma,
		path: "/stemma/api/repos",
		method: "GET",
	},
	{
		name: "support-manager",
		service: supportManager,
		path: "/support-manager/api/tickets",
		method: "GET",
	},
	{
		name: "sync-service",
		service: syncService,
		path: "/foundry-sync/api/targets/info",
		method: "GET",
	},
	{
		name: "tables",
		service: tables,
		path: "/tables/api/tables",
		method: "GET",
	},
];

for (const { name, service, path, method, expectedFailure } of cases) {
	const smoke = expectedFailure ? test.failing : test;
	smoke(name, async () => {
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
			const body = await res.json();
			expect(body).not.toBeNull();
			expect(typeof body).toBe("object");
		} catch (cause) {
			throw new Error(`${name}: ${method} ${path} smoke test failed`, {
				cause,
			});
		}
	});
}
