import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { commitToBranch, dropRepository, filesAt } from "../lib/code-repo";
import { dispatch, loadServices } from "../router";
import workspaces from "../services/code-workspaces";
import git from "../services/deployment-git";

const call = async (service: typeof git | typeof workspaces, path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/foundry-container-service/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method, req: new Request(url, { method, body: typeof data === "string" ? data : undefined }), body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("deployment git tracks edits, commits selected files and follows the repository", async () => {
	await loadServices();
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const initial = await commitToBranch(repositoryRid, "master", "initial", new Map([["a.py", "initial"]]));
	const container = await (await call(workspaces, "/containers", "POST", { repositoryRid })).json();
	const deployment = await (await call(workspaces, `/containers/${container.rid}/deployments`, "POST", {})).json();
	const base = `/deployments/${deployment.deploymentRid}`;
	const paths = {
		status: `/deployments/${deployment.deploymentRid}/git/status`,
		checkout: `/deployments/${deployment.deploymentRid}/git/checkout`,
		sync: `/deployments/${deployment.deploymentRid}/git/sync`,
		pull: `/deployments/${deployment.deploymentRid}/git/pull`,
		reset: `/deployments/${deployment.deploymentRid}/git/reset`,
	};
	const run = async (path: string, method = "GET", data?: unknown, status = 200) => {
		const url = new URL(`http://localhost/foundry-container-service/api${path}`);
		const response = await dispatch(new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
		expect(response?.status).toBe(status);
		return response?.json();
	};
	try {
		expect((await run(paths.status)).gitStatus.currentVersion).toBe(initial.hash);
		expect((await run(paths.checkout, "POST", { name: "refs/heads/review", createBranch: true })).gitStatus.branch).toBe("refs/heads/review");
		const file = "/files/contents/a.py";
		expect((await call(git, `${base}${file}`, "POST", "changed")).status).toBe(204);
		expect(await (await call(git, `${base}${file}`)).text()).toBe("changed");
		await call(git, `${base}/files/contents/unselected.py`, "POST", "keep local");
		expect((await run(paths.status)).gitStatus.fileChanges.modifiedFiles).toEqual(["a.py"]);
		await run(paths.pull, "GET", undefined, 409);
		await run(paths.checkout, "POST", { name: "master" }, 409);
		const synced = await run(paths.sync, "POST", { commitMessage: "edit", files: ["a.py"] });
		expect(synced.commit.hash).not.toBe(initial.hash);
		expect(filesAt(repositoryRid, "review").get("a.py")).toBe("changed");
		expect(filesAt(repositoryRid, "review").has("unselected.py")).toBe(false);
		expect(synced.committedFileChanges.modifiedFiles).toEqual(["a.py"]);
		expect(synced.gitStatus.fileChanges.addedFiles).toEqual(["unselected.py"]);
		await run(paths.reset, "POST", {commitish: synced.commit.hash});
		expect((await run(paths.status)).gitStatus.fileChanges.addedFiles).toEqual([]);
		const remote = await commitToBranch(repositoryRid, "review", "remote", new Map([["a.py", "remote"]]));
		expect((await run(paths.pull)).gitStatus.currentVersion).toBe(remote.hash);
		expect((await run(paths.reset, "POST", { commitish: initial.hash })).gitStatus.currentVersion).toBe(initial.hash);
		expect(await (await call(git, `${base}${file}`)).text()).toBe("initial");
		await run(paths.reset, "POST", {commitish: "no-such-commit"}, 404);
		expect((await run(paths.status)).gitStatus.currentVersion).toBe(initial.hash);
		expect((await run(paths.checkout, "POST", { name: "refs/heads/review" })).gitStatus.currentVersion).toBe(remote.hash);
		expect((await run(paths.reset, "POST", { commitish: initial.hash })).gitStatus.branch).toBe("refs/heads/review");
		const workStateRid = await kvGet<string>("deployment-git", deployment.deploymentRid);
		expect(workStateRid).toBeDefined();
		const [persisted] = await pg`select repository_rid, branch, base, files from code_work_states where rid = ${workStateRid}`;
		expect(persisted.repository_rid).toBe(repositoryRid);
		expect(persisted.branch).toBe("review");
		expect(persisted.base).toBe(initial.hash);
		expect(persisted.files).toEqual({"a.py": "initial"});
	} finally {
		await dropRepository(repositoryRid);
	}
});
