import { expect, test } from "bun:test";
import { migrate } from "../db";
await migrate();
const { commitToBranch, setSetting } = await import("../lib/code-repo");
const { resources, me } = await import("../lib/store");
const { default: service } = await import("../services/repository-bootstrapper");

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({ path: url.pathname, url, req: new Request(url, { method }), method, body: async () => payload });
	expect(response?.status).toBeLessThan(300);
	return response!;
};

test("repository metadata follows branch files and persistent allowlist settings", async () => {
	const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	resources.push({ rid, name: "metadata", type: "code-repository", parent: "ri.compass.main.folder.home", createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	await commitToBranch(rid, "master", "initial", new Map([["main.py", "print(1)"], ["runtime.txt", "python-3.11.9"], ["requirements.txt", "numpy==1.2\nfoundry-ml>=0.1\n# ignored"], ["Makefile", "test:\n\tpython main.py"]]));
	await commitToBranch(rid, "other", "other", new Map([["main.py", "print(2)"], ["runtime.txt", "python-3.12.1"], ["requirements.txt", "pandas==2.0"]]));
	expect(await (await call(`/repos/${rid}/pythonVersion`)).json()).toEqual({ pythonVersion: "3.11.9" });
	expect(await (await call(`/repos/${rid}/pythonVersion?branch=other`)).json()).toEqual({ pythonVersion: "3.12.1" });
	expect(await (await call(`/repos/${rid}/pythonLibraries`)).json()).toEqual({ libraryNames: ["foundry_ml", "numpy"] });
	expect(await (await call(`/repos/${rid}/taskRunnerEnabled`)).json()).toEqual({ taskRunnerEnabled: true });
	expect(await (await call(`/repos/${rid}/taskRunnerEnabled?branch=other`)).json()).toEqual({ taskRunnerEnabled: false });
	expect(await (await call(`/repos/${rid}/canAllowlistPythonVersion`)).json()).toEqual({ canAllowlist: true });
	await call(`/repos/python-allowlisted/${rid}`, "PUT");
	expect(await (await call(`/repos/${rid}/canAllowlistPythonVersion`)).json()).toEqual({ canAllowlist: false });
	await call(`/repos/python-allowlisted/${rid}`, "DELETE");
	expect(await (await call(`/repos/${rid}/canAllowlistPythonVersion`)).json()).toEqual({ canAllowlist: true });
	await setSetting(rid, "pythonIntervention", "legacy");
	expect(await (await call("/repos/pythonReposUnderInterventionWithPriority/legacy")).json()).toContain(rid);
	expect(await (await call("/repos/pythonReposUnderInterventionWithPriority/other")).json()).not.toContain(rid);
	const batch = await (await call("/repos/upgrade-metadata/all", "POST", { repositoryRids: [rid, "missing"] })).json();
	expect(Object.keys(batch)).toEqual([rid]);
	expect(batch[rid]).toEqual({ pythonVersion: "3.11.9", libraryNames: ["foundry_ml", "numpy"], taskRunnerEnabled: true });
});
