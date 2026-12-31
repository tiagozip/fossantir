import { describe, expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import { asCurrent, createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { gitUser } from "../lib/git-transport";
import authoring from "../services/authoring";
import codeLocalDevAccess from "../services/code-local-dev-access";

const services: Service[] = [codeLocalDevAccess, authoring];
const seedRid = "ri.stemma.main.repository.demo-transforms";

const call = async (path: string, method = "GET", payload?: unknown) => {
	const init: RequestInit = { method };
	if (payload !== undefined) {
		init.body = JSON.stringify(payload);
		init.headers = { "content-type": "application/json" };
	}
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, init);
	const ctx: Ctx = {
		req,
		url,
		path: url.pathname,
		method: method.toUpperCase(),
		body: () => req.json(),
	};
	for (const svc of services) {
		if (
			ctx.path === svc.prefix ||
			ctx.path.startsWith(`${svc.prefix}/`)
		) {
			const res = await svc.handle(ctx);
			if (res) return { status: res.status, body: await res.json() };
		}
	}
	throw new Error(`unhandled ${method} ${path}`);
};

describe("code authoring conjure and template endpoints", () => {
	test("template endpoints return populated repository templates and batch map", async () => {
		const list = await call("/code/api/templates");
		expect(list.status).toBe(200);
		expect(Array.isArray(list.body)).toBe(true);
		expect(list.body.length).toBeGreaterThanOrEqual(4);
		expect(list.body.map((t: { id: string }) => t.id)).toContain("python");

		const repoTemplates = await call("/code/api/repository-templates");
		expect(repoTemplates.status).toBe(200);
		expect(repoTemplates.body).toEqual(list.body);

		const allBatch = await call("/code/api/templates/batch", "POST", {});
		expect(allBatch.status).toBe(200);
		expect(allBatch.body.python?.id).toBe("python");
		expect(allBatch.body["typescript-functions"]?.id).toBe(
			"typescript-functions",
		);

		const filteredBatch = await call("/code/api/templates/batch", "POST", {
			templateIds: ["python"],
		});
		expect(Object.keys(filteredBatch.body)).toEqual(["python"]);
	});

	test("security, lms-token, status and user settings services work", async () => {
		const username = `code-${crypto.randomUUID()}`;
		const owner = await createUser({ username, isAdmin: true });
		await userContext.run(asCurrent(owner), async () => {
		const gitToken = await call("/code/api/security/gitToken", "POST", {
			repositoryRid: seedRid,
		});
		expect(gitToken.status).toBe(200);
		expect(typeof gitToken.body.gitToken).toBe("string");
		expect(gitToken.body.gitToken.length).toBeGreaterThan(0);

		const basic = (token: string) =>
			new Request("http://localhost/stemma/git/x", {
				headers: { authorization: `Basic ${btoa(`${username}:${token}`)}` },
			});
		expect((await gitUser(basic(gitToken.body.gitToken)))?.username).toBe(username);
		expect((await gitUser(basic("not-a-token")))?.username).toBeUndefined();
		const again = await call("/code/api/security/gitToken", "POST", {
			repositoryRid: seedRid,
		});
		expect(again.body.gitToken).toBe(gitToken.body.gitToken);
		const other = await call("/code/api/security/gitToken", "POST", {
			repositoryRid: "ri.stemma.main.repository.missing",
		});
		expect(other.status).toBe(404);
		expect((await call("/code/api/security/gitToken", "POST", {})).status).toBe(400);

		const superToken = await call("/code/api/security/superRepoToken", "POST", {
			capabilities: ["SUPERREPO_PREVIEW"],
		});
		expect(superToken.status).toBe(200);
		expect(superToken.body.gitToken).not.toBe(gitToken.body.gitToken);
		expect((await gitUser(basic(superToken.body.gitToken)))?.username).toBe(username);
		const superAgain = await call("/code/api/security/superRepoToken", "POST", {
			capabilities: ["SUPERREPO_PREVIEW"],
		});
		expect(superAgain.body.gitToken).toBe(superToken.body.gitToken);
		const differentScope = await call("/code/api/security/superRepoToken", "POST", {
			capabilities: [],
		});
		expect(differentScope.body.gitToken).not.toBe(superToken.body.gitToken);
		expect(
			(await call("/code/api/security/superRepoToken", "POST", { capabilities: "x" })).status,
		).toBe(400);

		await call(
			`/code/api/security/token/store?repositoryRid=${encodeURIComponent(seedRid)}`,
			"POST",
			"secret-1",
		);
		const retrieved = await call(
			`/code/api/security/token/retrieve?repositoryRid=${encodeURIComponent(seedRid)}`,
			"POST",
			"secret-1",
		);
		expect(retrieved.status).toBe(200);
		expect(retrieved.body).toBe(gitToken.body.gitToken);
		expect(
			(await call(`/code/api/security/token/retrieve?repositoryRid=${encodeURIComponent(seedRid)}`, "POST", "unknown-secret")).status,
		).toBe(404);

		const projectRid = "ri.compass.main.folder.proj-demo";
		expect(
			(await call("/code/api/security/token/store/projects", "POST", { secret: "project-secret", projectRids: [] })).status,
		).toBe(400);
		expect(
			(await call("/code/api/security/token/store/projects", "POST", { secret: "project-secret", projectRids: ["ri.compass.main.folder.nope"] })).status,
		).toBe(404);
		const stored = await call("/code/api/security/token/store/projects", "POST", {
			secret: "project-secret",
			projectRids: [projectRid],
			thirdPartyApplicationRids: [],
		});
		expect(stored.status).toBe(200);
		const projectToken = await call(
			`/code/api/security/token/retrieve?repositoryRid=${encodeURIComponent(seedRid)}`,
			"POST",
			"project-secret",
		);
		expect(projectToken.status).toBe(200);
		expect(projectToken.body).not.toBe(gitToken.body.gitToken);
		expect((await gitUser(basic(projectToken.body)))?.username).toBe(username);
		expect(
			(await call("/code/api/security/token/retrieve", "POST", "project-secret")).status,
		).toBe(403);

		const lms = await call("/code/api/lms-token", "POST", { name: "local" });
		expect(lms.status).toBe(200);
		expect(typeof lms.body).toBe("string");

		const status = await call("/code/api/status", "POST", {
			repositoryRid: seedRid,
		});
		expect(status.body.status).toBe("READY");

		const sync = await call("/code/api/syncStatus", "POST", {
			repositoryRid: seedRid,
			branchWorkState: {
				branchRef: "refs/heads/master",
				defaultRef: "refs/heads/master",
			},
		});
		expect(sync.body).toEqual({
			defaultBranchStatus: "IN_SYNC",
			remoteBranchStatus: "IN_SYNC",
		});

		const updatedSettings = await call("/code/api/settings", "PUT", {
			showVerticalRuler: true,
		});
		expect(updatedSettings.body.showVerticalRuler).toBe(true);
		expect(updatedSettings.body.syntaxTheme).toBe("LIGHT");
		});
	});

	test("local dev access, extension, datasets-info and branching services work", async () => {
		const refresh = await call(
			`/code/api/local-dev-access/refresh-token/${encodeURIComponent(seedRid)}`,
		);
		expect(refresh.body).toEqual({ type: "allowed", allowed: {} });

		const extAccess = await call(
			`/code/api/local-dev-access/extension/${encodeURIComponent(seedRid)}?version=0.24.0`,
		);
		expect(extAccess.body).toEqual({ type: "allowed", allowed: {} });

		const preview = await call(`/code/api/local-dev-access/preview/${encodeURIComponent(seedRid)}`);
		expect(preview).toEqual({ status: 200, body: { type: "allowed", allowed: {} } });
		const missingPreview = await call(`/code/api/local-dev-access/preview/ri.stemma.main.repository.missing`);
		expect(missingPreview.body.denied.reason).toBe("REPOSITORY_NOT_FOUND");

		const mcpV2 = await call("/code/api/local-dev-access/palantir-mcp/v2");
		expect(mcpV2.body).toEqual({ type: "allowed", allowed: { allowDataAccess: true } });

		const version = await call("/code/api/extension/version");
		expect(version.body.latestVersion).toBe("0.24.0");

		const supported = await call("/code/api/extension/is-supported", "POST", {
			version: "0.24.0",
		});
		expect(supported.body.isSupported).toBe(true);

		const datasets = await call(
			"/code/api/datasets-info/directly-affected-datasets",
			"POST",
			{ repositoryRid: seedRid },
		);
		expect(datasets.body).toEqual({ datasets: [] });

		const branchable = await call(
			"/code/api/branching/check-global-branchable",
			"PUT",
			{ repositoryRid: seedRid },
		);
		expect(branchable.body).toEqual({ isBranchable: true });

		const createdBranch = await call(
			`/code/api/branching/${encodeURIComponent(seedRid)}/create-branch`,
			"POST",
			{ branchName: "feature/authoring-test" },
		);
		expect(createdBranch.body.branchName).toBe("feature/authoring-test");
	});
});
