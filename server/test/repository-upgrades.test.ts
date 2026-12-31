import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitToBranch, defaultBranchOf, filesAt, setSetting } from "../lib/code-repo";
import { seedRid } from "../lib/code-seed";
import upgrades from "../services/repository-upgrades";

const call = async (method: string, suffix: string, payload: object = {}) => {
	const path = `/repository-bootstrapper/api${suffix}`;
	const url = new URL(path, "http://localhost");
	const res = await upgrades.handle({ path, url, method, req: new Request(url, { method }), body: async () => payload });
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};

test("repository upgrade creates a real changed branch and reports its PR", async () => {
	const branch = defaultBranchOf(seedRid);
	const files = filesAt(seedRid, branch);
	files.set("transforms-python/conda_recipe/meta.yaml", "python >=3.9\n");
	await commitToBranch(seedRid, branch, "Add deprecated runtime", files);

	const needPath = `/upgrade/repos/${encodeURIComponent(seedRid)}/need-upgrade/${branch}`;
	expect((await (await call("GET", needPath)).json()).needsUpgrade).toBe(true);
	const autoPath = `/upgrade/repos/${encodeURIComponent(seedRid)}/auto-upgrade-status`;
	expect((await (await call("GET", autoPath)).json()).enabled).toBe(false);

	const taskPath = `/upgrade/repos/${encodeURIComponent(seedRid)}/tasks/${encodeURIComponent("PYTHON_39_UPGRADE")}/run`;
	const started = await (await call("POST", taskPath)).json();
	expect(started.status).toBe("PULL_REQUEST_SUBMITTED");
	const prRid = started.pullRequest as string;
	const repoStart = await (await call("POST", `/upgrade/repos/${encodeURIComponent(seedRid)}`, { templateTokens: { interventionKey: "transforms-python:python-39-upgrade" } })).json();
	expect(repoStart.pullRequest).toBe(prRid);

	const latestPath = `/upgrade/repos/${encodeURIComponent(seedRid)}/latest-upgrade-pr/${encodeURIComponent("transforms-python:python-39-upgrade")}`;
	const latest = await (await call("GET", latestPath)).json();
	expect(latest.pullRequest.rid).toBe(prRid);
	const openPath = `/upgrade/repos/${encodeURIComponent(seedRid)}/open-upgrade-prs/${branch}`;
	expect((await (await call("GET", openPath)).json()).some((pr: { rid: string }) => pr.rid === prRid)).toBe(true);

	const pr = await (await call("POST", `/upgrade/pull-requests/${encodeURIComponent(prRid)}`)).json();
	expect(pr.pullRequest.rid).toBe(prRid);
	const upgradedBranch = String(pr.pullRequest.currentRecord.headCommitHash).replace(/^refs\/heads\//, "");
	expect(filesAt(seedRid, upgradedBranch).get("transforms-python/conda_recipe/meta.yaml")).toBe("python >=3.11\n");
	expect((await (await call("GET", needPath)).json()).needsUpgrade).toBe(true);
	await pg`update stemma_pull_requests set status = 'CLOSED' where rid = ${prRid}`;
	expect(await (await call("GET", openPath)).json()).toEqual([]);
	expect((await (await call("GET", latestPath)).json()).pullRequest.rid).toBe(prRid);
	expect((await call("POST", `/upgrade/pull-requests/${encodeURIComponent(prRid)}`)).status).toBe(409);
});

test("repository upgrade is input-sensitive for clean repositories and task types", async () => {
	const rid = encodeURIComponent(seedRid);
	const branch = defaultBranchOf(seedRid);
	const clean = filesAt(seedRid, branch);
	clean.set("transforms-python/conda_recipe/meta.yaml", "python >=3.11\n");
	await commitToBranch(seedRid, branch, "Use current runtime", clean);
	const noUpgrade = await call("POST", `/upgrade/repos/${rid}`, {});
	expect((await noUpgrade.json()).status).toBe("INELIGIBLE");
	expect((await call("POST", `/upgrade/repos/${rid}/tasks/UNKNOWN/run`)).status).toBe(400);
	await setSetting(seedRid, "autoUpgradeEnabled", true);
	expect((await (await call("GET", `/upgrade/repos/${rid}/auto-upgrade-status`)).json()).enabled).toBe(true);
	expect((await (await call("GET", `/upgrade/repos/${rid}/need-upgrade/${branch}`)).json()).needsUpgrade).toBe(false);
});
