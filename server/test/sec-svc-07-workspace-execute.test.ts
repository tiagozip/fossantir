import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { containerProxyResponse } from "../services/code-workspaces";

beforeAll(loadServices);

const previous = process.env.FOSSANTIR_CODE_EXECUTION;
afterEach(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_CODE_EXECUTION;
	else process.env.FOSSANTIR_CODE_EXECUTION = previous;
});

const member = { ...fallbackUser, id: `exec-member-${crypto.randomUUID()}`, isAdmin: false, roles: [] };

const api = async (method: string, path: string, input?: unknown, base = "/foundry-container-service/api") => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response.json();
};

const deploymentFor = (user: typeof member) =>
	userContext.run(user, async () => {
		const repo = await api("POST", "/repos", { name: `exec-${crypto.randomUUID()}`, parentRid: "ri.compass.main.folder.proj-demo" }, "/stemma/api");
		const container = await api("POST", "/containers", { name: "exec", imageType: "CODE", repositoryRid: repo.rid });
		return api("POST", `/containers/${encodeURIComponent(container.rid)}/deployments?branch=master`);
	});

const execute = async (deployment: { url: string }, body: unknown) => {
	const url = new URL(deployment.url);
	const target = new URL(`${url.pathname}/execute${url.search}`, url.origin);
	const response = await containerProxyResponse(target, new Request(target, { method: "POST", body: JSON.stringify(body) }));
	return { status: response?.status, body: (await response?.json()) as Record<string, unknown> };
};

test("proxy execution follows the code execution policy of the deployment owner", async () => {
	delete process.env.FOSSANTIR_CODE_EXECUTION;
	const deployment = await deploymentFor(member);
	const refused = await execute(deployment, { path: "probe.py", contents: "print('ran')\n" });
	expect(refused.status).toBe(403);
	expect(JSON.stringify(refused.body)).not.toContain("ran");
	const cells = await execute(deployment, { cells: ["print('ran')"] });
	expect(cells.status).toBe(403);
	process.env.FOSSANTIR_CODE_EXECUTION = "all";
	const allowed = await execute(deployment, { path: "probe.py", contents: "print('ran')\n" });
	expect(allowed.status).toBe(200);
	expect(allowed.body.stdout).toContain("ran");
});

test("proxy execution cannot write outside its scratch directory", async () => {
	process.env.FOSSANTIR_CODE_EXECUTION = "all";
	const deployment = await deploymentFor(member);
	const marker = join(tmpdir(), `fossantir-escape-${crypto.randomUUID()}.py`);
	try {
		const result = await execute(deployment, { path: `../../../../..${marker}`, contents: "print('escaped')\n" });
		expect(existsSync(marker)).toBe(false);
		expect(result.body.ok).toBe(false);
	} finally {
		rmSync(marker, { force: true });
	}
});
