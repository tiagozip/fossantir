import { test, expect } from "bun:test";
import type { Ctx } from "../router";
import carbon from "../services/carbon";
import channelService from "../services/channel-service";
import checkpoints from "../services/checkpoints";
import codeWorkspaces from "../services/code-workspaces";
import codexHub from "../services/codex-hub";
import comments from "../services/comments";
import compass from "../services/compass";
import connectivityConfig from "../services/connectivity-config";
import connectors from "../services/connectors";

const cases = [
	{
		name: "carbon",
		service: carbon,
		path: "/carbon-server/api/configuration/config-for-carbon-session",
		method: "GET",
	},
	{
		name: "channel-service",
		service: channelService,
		path: "/channel-service/api/metadata/v1/channels",
		method: "GET",
	},
	{
		name: "checkpoints",
		service: checkpoints,
		path: "/checkpoints/api/checkpoints/reauthentication/isComplete",
		method: "GET",
	},
	{
		name: "code-workspaces",
		service: codeWorkspaces,
		path: "/foundry-container-service/api/containers/projects/smoke/recommended-resource-constraints",
		method: "GET",
	},
	{
		name: "codex-hub",
		service: codexHub,
		path: "/codex-hub/api/v1/computation/batch-limit",
		method: "POST",
	},
	{
		name: "comments",
		service: comments,
		path: "/comments/api/comments/batch/page-v2",
		method: "POST",
	},
	{
		name: "compass",
		service: compass,
		path: "/compass/api/batch/resources",
		method: "POST",
	},
	{
		name: "connectivity-config",
		service: connectivityConfig,
		path: "/connectivity-config/api",
		method: "GET",
	},
	{
		name: "connectors",
		service: connectors,
		path: "/fossantir/api/connectors/kinds",
		method: "GET",
	},
] as const;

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
		} catch (cause) {
			throw new Error(`${name} smoke request failed`, { cause });
		}
	});
}
