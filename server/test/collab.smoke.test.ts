import { expect, test } from "bun:test";
import { migrate } from "../db/index";
await migrate();
import type { Ctx, Service } from "../router";
import comments from "../services/comments";
import issues from "../services/issues";
import marketplace from "../services/marketplace";
import notifications from "../services/notifications";
import shareLinkService from "../services/share-link-service";
import workspace from "../services/workspace";

const errorKeys = ["errorCode", "errorName", "errorInstanceId", "parameters"];

const cases: {
	service: Service;
	path: string;
	method: string;
	status: number;
	keys: string[];
}[] = [
	{
		service: comments,
		path: "/comments/api/comments/page-v2",
		method: "POST",
		status: 400,
		keys: errorKeys,
	},
	{
		service: comments,
		path: "/comments/api/comments/batch/page-v2",
		method: "POST",
		status: 200,
		keys: ["responses"],
	},
	{
		service: comments,
		path: "/comments/api/comments/counts",
		method: "POST",
		status: 200,
		keys: ["responses"],
	},
	{
		service: notifications,
		path: "/notifications/api/notifications",
		method: "GET",
		status: 200,
		keys: ["values", "nextPageToken"],
	},
	{
		service: notifications,
		path: "/notifications/api/notifications/unread-count",
		method: "GET",
		status: 200,
		keys: ["count"],
	},
	{
		service: notifications,
		path: "/notifications/api/notifications/mark-read",
		method: "POST",
		status: 200,
		keys: ["ok"],
	},
	{
		service: issues,
		path: "/issues/api/issues/ri.issues.main.issue.seed-1/full-summary",
		method: "GET",
		status: 200,
		keys: ["issue", "assignees", "linkedResource"],
	},
	{
		service: issues,
		path: "/issues/api/issues/ri.issues.main.issue.seed-1/records",
		method: "GET",
		status: 200,
		keys: ["records"],
	},
	{
		service: issues,
		path: "/issues/api/issues/collab-smoke-missing/full-summary",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: marketplace,
		path: "/marketplace/api/installation-app-service/collab-smoke/blockSet/missing",
		method: "POST",
		status: 404,
		keys: errorKeys,
	},
	{
		service: marketplace,
		path: "/marketplace/api/marketplaces/collab-smoke-missing",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: marketplace,
		path: "/marketplace/api/marketplaces/managedStores/collab-smoke-missing",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: shareLinkService,
		path: "/shares/api/shares/links",
		method: "GET",
		status: 200,
		keys: ["values", "nextPageToken"],
	},
	{
		service: shareLinkService,
		path: "/shares/api/shares/links/collab-smoke-missing",
		method: "GET",
		status: 404,
		keys: errorKeys,
	},
	{
		service: shareLinkService,
		path: "/shares/api/shares/links/collab-smoke-missing",
		method: "POST",
		status: 404,
		keys: errorKeys,
	},
	{
		service: workspace,
		path: "/workspace/api/userConfigurationSettings",
		method: "GET",
		status: 200,
		keys: ["settings", "userId"],
	},
	{
		service: workspace,
		path: "/workspace/api/developerModeOptions",
		method: "GET",
		status: 200,
		keys: ["developerModeEnabled", "available"],
	},
	{
		service: workspace,
		path: "/workspace/api/user-preferences",
		method: "GET",
		status: 200,
		keys: ["tablePreferences"],
	},
];

for (const { service, path, method, status, keys } of cases) {
	test(`${service.name} ${method} ${path}`, async () => {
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
		if (!response) throw new Error(`no response for ${method} ${path}`);
		expect(response.status).toBe(status);
		const data = await response.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(Array.isArray(data)).toBe(false);
		for (const key of keys) {
			expect(Object.hasOwn(data, key)).toBe(true);
		}
	});
}
