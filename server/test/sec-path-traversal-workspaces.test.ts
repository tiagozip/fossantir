import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "../db";
import type { Service } from "../router";
import containers, { containerProxyResponse } from "../services/code-workspaces";
import bootstrapper from "../services/repository-bootstrapper";
import stemma from "../services/stemma";

beforeAll(async () => {
	await migrate();
});

const call = async (service: Service, path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost:5583${service.prefix}${path}`);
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

const workspace = async () => {
	const repo = await (
		await call(stemma, "/repos", "POST", {
			name: `trav-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();
	await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
		parentTemplateId: "vscode-workspaces",
	});
	const created = await (
		await call(containers, "/containers", "POST", {
			name: "trav workspace",
			imageType: "CODE",
			repositoryRid: repo.rid,
			parentRid: repo.rid,
		})
	).json();
	return (
		await call(containers, `/containers/${created.rid}/deployments?branch=master`, "POST")
	).json() as Promise<{ url: string }>;
};

const execute = async (deployment: { url: string }, action: string, body: unknown) => {
	const url = new URL(deployment.url);
	const target = new URL(`${url.pathname}/${action}${url.search}`, url.origin);
	const response = await containerProxyResponse(
		target,
		new Request(target, { method: "POST", body: JSON.stringify(body) }),
	);
	return response?.json() as Promise<Record<string, unknown>>;
};

const escaped: string[] = [];
afterAll(() => {
	for (const file of escaped) rmSync(file, { force: true });
});

test("execute refuses a file path that climbs out of the scratch directory", async () => {
	const deployment = await workspace();
	const name = `fossantir-escape-${crypto.randomUUID()}.py`;
	const outside = join(tmpdir(), name);
	escaped.push(outside);
	const result = await execute(deployment, "execute", {
		path: `../${name}`,
		contents: "print('x')\n",
	});
	expect(existsSync(outside)).toBe(false);
	expect(result.ok).toBe(false);
});

test("execute still runs a nested file", async () => {
	const deployment = await workspace();
	const result = await execute(deployment, "execute", {
		path: "sub/dir/ok.py",
		contents: "print('nested ok')\n",
	});
	expect(result.ok).toBe(true);
	expect(String(result.stdout)).toContain("nested ok");
});
