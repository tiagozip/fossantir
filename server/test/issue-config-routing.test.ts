import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { openIssue } from "../services/issues";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/issues/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("router serves issue support configuration writes and resolves them for issues", async () => {
	await loadServices();
	const original = (await kvGet<unknown[]>("issue-config", "support")) ?? [];
	try {
		await kvSet("issue-config", "support", []);
		const created = await call("PUT", "/config/support", { supportTeamRid: "routing-team", issueCreationRedirect: "/routing-help" });
		expect(created.status).toBe(200);
		const config = await created.json();
		const issue = openIssue({ title: "routing issue", supportType: "routing-team" });
		const resolved = await call("GET", `/config/configV2/${issue.rid}`);
		expect(resolved.status).toBe(200);
		expect((await resolved.json()).supportConfig.rid).toBe(config.rid);
		const list = await call("POST", "/config/support/all", { configRids: [config.rid] });
		expect(list.status).toBe(200);
		expect((await list.json()).values.map((entry: { rid: string }) => entry.rid)).toEqual([config.rid]);
		const redirects = await call("GET", "/config/issue-creation-redirects");
		expect(redirects.status).toBe(200);
		expect((await redirects.json()).redirects["routing-team"]).toBe("/routing-help");
	} finally {
		await kvSet("issue-config", "support", original);
	}
}, 60000);
