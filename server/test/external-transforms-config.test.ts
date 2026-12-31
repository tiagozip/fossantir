import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { settingsOf } from "../lib/code-repo";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", data?: unknown, owner = "user-a") => {
	const url = new URL(`http://localhost/code-assist-proxy/api${path}`);
	const req = new Request(url, { method, headers: owner ? { "On-Behalf-Of": owner } : {}, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("source transform configuration enables its repository and deletion removes only the caller's configurations", async () => {
	const a = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const b = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const first = await call("/external-transforms-preview-config/setup-external-transform", "POST", { repositoryRid: a, egressPolicy: ["example.test"] });
	expect(first.repositoryRid).toBe(a);
	const sourceRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const second = await call("/external-transforms-preview-config/setup-source-external-transform", "POST", { repositoryRid: b, sourceRid }, "user-b");
	expect(second.sourceRid).toBe(sourceRid);
	const stored = await kvGet<Record<string, { request: { egressPolicy?: string[] }; sourceRid?: string; owner: string }>>("external-transforms-config", "repositories");
	expect(stored?.[a].request.egressPolicy).toEqual(["example.test"]);
	expect(stored?.[b]).toMatchObject({ sourceRid, owner: "user-b", request: { repositoryRid: b, sourceRid } });
	expect(await call("/external-transforms-preview-config/enabled")).toBe(true);
	expect(await call(`/external-transforms-preview-config/v2/enabled/${a}`)).toBe(true);
	expect(await call(`/external-transforms-preview-config/v2/enabled/${b}`)).toBe(true);
	expect((settingsOf(a) as { isEnabledByDefault: boolean }).isEnabledByDefault).toBe(true);
	const removed = await call("/external-transforms-preview-config/setup-external-transform", "DELETE");
	expect(removed.removedRepositoryRids).toEqual([a]);
	expect(await call("/external-transforms-preview-config/setup-external-transform", "DELETE")).toEqual({ removedRepositoryRids: [] });
	expect(await call(`/external-transforms-preview-config/v2/enabled/${a}`)).toBe(false);
	expect(await call(`/external-transforms-preview-config/v2/enabled/${b}`)).toBe(true);
	expect((settingsOf(a) as { isEnabledByDefault: boolean }).isEnabledByDefault).toBe(false);
	await call("/external-transforms-preview-config/setup-external-transform", "DELETE", undefined, "user-b");
	expect(await call("/external-transforms-preview-config/enabled")).toBe(false);
	expect(await pg`select value from kv where namespace = 'external-transforms-config' and key = 'repositories'`).toHaveLength(1);
});

test("implicit ownership keeps one caller from deleting another caller's setup", async () => {
	const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const path = "/external-transforms-preview-config/setup-external-transform";
	await call(path, "POST", { repositoryRid: rid }, "");
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID() }, async () => {
		expect((await call(path, "DELETE", undefined, "")).removedRepositoryRids).not.toContain(rid);
	});
	expect((await call(path, "DELETE", undefined, "")).removedRepositoryRids).toContain(rid);
});

test("reconfiguring a repository replaces its persisted source and egress settings", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const path = "/external-transforms-preview-config/setup-external-transform";
	await call("/external-transforms-preview-config/setup-source-external-transform", "POST", { repositoryRid, sourceRid: "original-source" });
	await call(path, "POST", { repositoryRid, egressPolicy: ["replacement.invalid"] });
	const stored = await kvGet<Record<string, { sourceRid?: string; request: unknown }>>("external-transforms-config", "repositories");
	expect(stored?.[repositoryRid].sourceRid).toBeUndefined();
	expect(stored?.[repositoryRid].request).toEqual({ repositoryRid, egressPolicy: ["replacement.invalid"] });
	expect(await call(`/external-transforms-preview-config/v2/enabled/${repositoryRid}`)).toBe(true);
	await call(path, "DELETE");
	const removed = await kvGet<Record<string, unknown>>("external-transforms-config", "repositories");
	expect(removed?.[repositoryRid]).toBeUndefined();
});
