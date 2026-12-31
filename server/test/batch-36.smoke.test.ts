import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import webhooks from "../services/webhooks";
import widgetRegistry from "../services/widget-registry";
import workshop from "../services/workshop";
import workspace from "../services/workspace";

const cases = [
	{ service: webhooks, path: "/webhooks/api/webhooks", method: "GET" },
	{
		service: widgetRegistry,
		path: "/widget-registry/api/widgets",
		method: "GET",
	},
	{
		service: workshop,
		path: "/carbon-server/api/modules/v2/metadata",
		method: "POST",
	},
	{
		service: workspace,
		path: "/workspace/api/commands/load",
		method: "GET",
	},
];

for (const { service, path, method } of cases) {
	test(`${method} ${path} returns a JSON object`, async () => {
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
			expect(Array.isArray(data)).toBe(false);
		} catch (error) {
			throw new Error(`${method} ${path} smoke test failed`, { cause: error });
		}
	});
}
