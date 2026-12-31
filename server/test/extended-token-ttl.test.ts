import { expect, test } from "bun:test";
import service from "../services/extended-token-ttl";

const request = async (method: string, suffix: string, value?: unknown) => {
	const path = `/ai-fde/api${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await service.handle({ req, url, path, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, value: text ? JSON.parse(text) : undefined };
};

test("extended ttl namespace settings are isolated and mutations are reversible", async () => {
	const rid = `ri.namespace.${crypto.randomUUID()}`;
	const other = `ri.namespace.${crypto.randomUUID()}`;
	const functionRid = `ri.function.${crypto.randomUUID()}`;
	const repo = `ri.repo.${crypto.randomUUID()}`;
	const project = `ri.project.${crypto.randomUUID()}`;
	const settings = (name: string) => request("GET", `/extended-token-ttl/namespaces/${name}/settings`);
	const allowed = (name: string) => request("GET", `/extended-token-ttl/namespaces/${name}/allowed/${functionRid}`);
	const mutate = (method: string, name: string, kind: string, values: string[]) => {
		const paths: Record<string, string> = {
			"allowlisted-functions": `/extended-token-ttl/namespaces/${name}/allowlisted-functions`,
			"publish-repos": `/extended-token-ttl/namespaces/${name}/publish-repos`,
			"marketplace-install-projects": `/extended-token-ttl/namespaces/${name}/marketplace-install-projects`,
		};
		return request(method, paths[kind], values);
	};
	const groups = [
		["allowlisted-functions", "allowlistedFunctions", functionRid],
		["publish-repos", "publishRepos", repo],
		["marketplace-install-projects", "marketplaceInstallProjects", project],
	] as const;
	for (const [kind, field, value] of groups) {
		expect((await mutate("POST", rid, kind, [value, value])).status).toBe(204);
		expect((await settings(rid)).value[field]).toEqual([value]);
	}
	expect((await allowed(rid)).value).toBe(true);
	expect((await allowed(other)).value).toBe(false);
	expect((await settings(other)).value.allowlistedFunctions).toEqual([]);
	for (const [kind, field, value] of groups) {
		expect((await mutate("DELETE", rid, kind, [value])).status).toBe(204);
		expect((await settings(rid)).value[field]).toEqual([]);
	}
	expect((await allowed(rid)).value).toBe(false);
	expect((await mutate("POST", rid, "allowlisted-functions", [""])).status).toBe(400);
});
