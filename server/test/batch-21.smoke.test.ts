import { test, expect } from "bun:test";
import type { Ctx } from "../router";
import aipAssist from "../services/aip-assist";
import approvals from "../services/approvals";
import appsPromotion from "../services/apps-promotion";
import artifacts from "../services/artifacts";
import auditExport from "../services/audit-export";
import authoring from "../services/authoring";
import blobster from "../services/blobster";
import branch from "../services/branch";
import build2 from "../services/build2";

const cases = [
	{
		name: "aip-assist",
		service: aipAssist,
		path: "/aip-assist/api/chat/checkAvailability",
		method: "GET",
	},
	{
		name: "approvals",
		service: approvals,
		path: "/approvals/api/task-requests/batch/task-requests",
		method: "PUT",
	},
	{
		name: "apps-promotion",
		service: appsPromotion,
		path: "/apps-promotion-server/api",
		method: "GET",
	},
	{
		name: "artifacts",
		service: artifacts,
		path: "/artifacts/api/experimental-namespace-config",
		method: "GET",
	},
	{
		name: "audit-export",
		service: auditExport,
		path: "/audit-export/api",
		method: "GET",
	},
	{
		name: "authoring",
		service: authoring,
		path: "/code/api/workspace/metadata",
		method: "GET",
	},
	{
		name: "blobster",
		service: blobster,
		path: "/blobster/api/foundry",
		method: "POST",
	},
	{
		name: "branch",
		service: branch,
		path: "/branch-service/api/resources/ri.compass.main.folder.root/branches-by-name",
		method: "POST",
	},
	{
		name: "build2",
		service: build2,
		path: "/build2/api/builds/graph",
		method: "GET",
	},
];

for (const { name, service, path, method } of cases) {
	test(`${name} handles ${method} ${path}`, async () => {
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
			throw new Error(`${name} smoke test failed`, { cause: error });
		}
	});
}
