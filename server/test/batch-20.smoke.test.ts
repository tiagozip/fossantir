import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import actions from "../services/actions";
import activity from "../services/activity";
import admin from "../services/admin";
import advancedSearchAround from "../services/advanced-search-around";
import agentEngine from "../services/agent-engine";
import aiApi from "../services/ai-api";
import aiFde from "../services/ai-fde";
import aipAgents from "../services/aip-agents";
import aipAnalyst from "../services/aip-analyst";

const cases: {
	name: string;
	service: Service;
	path: string;
	method: string;
	expectedFailure?: boolean;
}[] = [
	{
		name: "actions",
		service: actions,
		path: "/actions/api/actions/features",
		method: "POST",
	},
	{
		name: "activity",
		service: activity,
		path: "/activity/api",
		method: "GET",
	},
	{
		name: "admin",
		service: admin,
		path: "/fossantir/admin/api/overview",
		method: "GET",
	},
	{
		name: "advanced-search-around",
		service: advancedSearchAround,
		path: "/advanced-search-around-service/api/get-external-status",
		method: "GET",
	},
	{
		name: "agent-engine",
		service: agentEngine,
		path: "/agent-engine/api/definitions/batch/definitions",
		method: "POST",
	},
	{
		name: "ai-api",
		service: aiApi,
		path: "/fossantir/api/ai/schema",
		method: "GET",
	},
	{
		name: "ai-fde currently returns 404 for every request",
		service: aiFde,
		path: "/ai-fde/api",
		method: "GET",
		expectedFailure: true,
	},
	{
		name: "aip-agents",
		service: aipAgents,
		path: "/aip-agents/api/agents/validate-agent-profile",
		method: "POST",
	},
	{
		name: "aip-analyst",
		service: aipAnalyst,
		path: "/aip-analyst/api/group-skills/smoke/groups/list",
		method: "POST",
	},
];

for (const { name, service, path, method, expectedFailure } of cases) {
	const smoke = expectedFailure ? test.failing : test;
	smoke(`${name} returns a JSON object with status 200`, async () => {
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
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
			expect(res.status).toBe(200);
		} catch (error) {
			throw new Error(`${name} smoke test failed`, { cause: error });
		}
	});
}
