import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { commitToBranch, filesOf } from "../lib/code-repo";
import {
	type CurrentUser,
	LEGACY_USER_ID,
	userContext,
} from "../lib/current-user";
import type { Service } from "../router";
import containers, {
	containerProxyResponse,
} from "../services/code-workspaces";
import bootstrapper from "../services/repository-bootstrapper";
import stemma from "../services/stemma";

beforeAll(async () => {
	await migrate();
});

const owner: CurrentUser = {
	id: LEGACY_USER_ID,
	username: "admin",
	displayName: "Admin",
	email: "admin@example.com",
	isAdmin: true,
};

const call = async (
	service: Service,
	path: string,
	method = "GET",
	data?: unknown,
) => {
	const url = new URL(`http://localhost:5584${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json(),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const payload = "</script><script>document.title='pwned'</script>";

const runtimeHtml = (
	template: string,
	imageType: string,
	pick: (paths: string[]) => string,
	content = payload,
) =>
	userContext.run(owner, async () => {
		const repo = await (
			await call(stemma, "/repos", "POST", {
				name: `xss-${crypto.randomUUID()}`,
				parentRid: "ri.compass.main.folder.proj-demo",
			})
		).json();
		await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
			parentTemplateId: template,
		});
		const existing = new Map(filesOf(repo.rid));
		await commitToBranch(
			repo.rid,
			"master",
			"plant payload",
			existing.set(pick([...existing.keys()]), content),
		);
		const created = await (
			await call(containers, "/containers", "POST", {
				name: "workspace",
				imageType,
				repositoryRid: repo.rid,
				parentRid: repo.rid,
			})
		).json();
		const deployment = await (
			await call(
				containers,
				`/containers/${created.rid}/deployments?branch=master`,
				"POST",
			)
		).json();
		const url = new URL(deployment.url);
		const response = await containerProxyResponse(url, new Request(url));
		expect(response?.status).toBe(200);
		return (await response?.text()) ?? "";
	});

test("repository files cannot close the editor runtime script", async () => {
	const html = await runtimeHtml("vscode-workspaces", "CODE", () => "main.py");
	expect(html).toContain("pwned");
	expect(html).not.toContain(payload);
	expect(html.match(/<script>/g)?.length).toBe(1);
	const json = html.slice(html.indexOf("const data=") + 11, html.indexOf(";document"));
	const data = JSON.parse(json) as { files: { path: string; content: string }[] };
	expect(data.files.find((f) => f.path === "main.py")?.content).toBe(payload);
});

test("notebook cells cannot close the notebook runtime script", async () => {
	const html = await runtimeHtml(
		"jupyter-workspaces",
		"JUPYTER",
		(paths) => paths.find((path) => path.endsWith(".ipynb")) ?? "notebook.ipynb",
		JSON.stringify({ cells: [{ cell_type: "code", source: [payload] }] }),
	);
	expect(html).toContain("pwned");
	expect(html).not.toContain(payload);
	expect(html.match(/<script>/g)?.length).toBe(1);
	const json = html.slice(html.indexOf("const data=") + 11, html.indexOf(";const path"));
	const data = JSON.parse(json) as { cells: string[] };
	expect(data.cells).toEqual([payload]);
});
