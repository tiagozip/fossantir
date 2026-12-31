import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import workflowBuilder from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

beforeAll(loadServices);
const workflow = (path: string, method = "GET", input?: unknown, status = 200) =>
	operationRequest(workflowBuilder, path, method, input, status);

for (const prefix of ["/flow/api", "/workflow-builder/api"]) test(`save, validate, publish, and migrate a legacy workflow through ${prefix}`, async () => {
	const legacy = async (path: string, method = "GET", input?: unknown, status = 200) => {
		const url = new URL(`${prefix}${path}`, "http://localhost");
		const response = await dispatch(new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}), url, url.pathname);
		expect(response?.status).toBe(status);
		return response?.json();
	};
	const created = await legacy("/work-builder/create", "POST", { name: "Lineage" });
	const other = await legacy("/work-builder/create", "POST", { name: "Independent" });
	const rid = created.workflowDetails.rid;
	expect(other.workflowDetails.rid).not.toBe(rid);
	expect((await legacy(`/work-builder/${other.workflowDetails.rid}`)).workflowDetails.name).toBe("Independent");
	const sandboxId = created.initialSandbox.id;
	const graph = { nodes: [{ id: "node-1", entity: { type: "text" } }] };
	const local = await legacy(`/work-builder/${rid}/${sandboxId}`, "POST", {
		currentVersionId: created.initialSandbox.version,
		workflow: graph,
	});
	expect(local.versionDetails.id).not.toBe(created.initialSandbox.version);
	await legacy(`/work-builder/${rid}/${sandboxId}`, "POST", { currentVersionId: created.initialSandbox.version, workflow: graph }, 409);
	expect((await legacy(`/work-builder/${rid}/${sandboxId}`)).versionDetails.flow).toEqual(graph);
	expect(await legacy("/work-builder/check", "POST", { workflow: graph })).toEqual({ errors: [] });
	expect(await legacy("/work-builder/check", "POST", { workflowRid: rid, sandboxId })).toEqual({ errors: [] });
	expect(await legacy("/work-builder/check", "POST", { workflow: { nodes: [...graph.nodes, ...graph.nodes] } })).toEqual({ errors: ["Duplicate node id: node-1"] });
	const published = await legacy("/work-builder/publish", "POST", { workflowRid: rid, sandboxId: "main", currentVersionId: local.versionDetails.id });
	expect(published.versionDetails.flow).toEqual(graph);
	expect((await legacy(`/work-builder/${rid}`)).workflowDetails).toMatchObject({ name: "Lineage", publishedVersion: local.versionDetails.id, sandboxes: ["main"] });
	expect((await legacy(`/work-builder/${other.workflowDetails.rid}`)).workflowDetails.publishedVersion).not.toBe(local.versionDetails.id);
	const migrated = await workflow("/workflow/migrate", "POST", { workflowRid: rid });
	const hash = migrated.data.metadata.hash;
	expect((await workflow(`/workflow/${rid}/commit/${hash}`)).data.snapshot.display.nodes).toEqual(graph.nodes);
	expect((await workflow(`/workflow/${rid}/commit/${hash}/metadata`)).data.message).toBe("Migrate legacy workflow");
});

test("branch creation, rebase and merge update the commit graph", async () => {
	const { workflowMetadata: { rid } } = await workflow("/workflow", "POST", { name: "Branch test" });
	const branch = { type: "branch", branch: "feature" };
	const main = { type: "main" };
	const created = await workflow(`/workflow/${rid}/branch/create`, "POST", { branch, fromBranch: main });
	expect(created.data.foundryBranch).toEqual(branch);
	const base = created.data.headCommit;
	const mainTip = (await workflow(`/workflow/${rid}/branch/commit`, "POST", { branch: main, message: "main edit" })).data.branch.headCommit;
	const feature = (await workflow(`/workflow/${rid}/branch/commit`, "POST", { branch, message: "feature edit" })).data.branch.headCommit;
	const rebased = await workflow(`/workflow/${rid}/branch/rebase`, "POST", { branch, expectedHead: feature, onto: mainTip, message: "rebase onto main" });
	expect(rebased.data.headCommit.metadata.parentHashes).toEqual([feature, mainTip]);
	const merged = await workflow(`/workflow/${rid}/branch/merge`, "POST", { branch: main, expectedHead: mainTip, onto: rebased.data.branch.headCommit, message: "merge feature" });
	expect(merged.data.headCommit.metadata.parentHashes).toEqual([mainTip, rebased.data.branch.headCommit]);
	expect(base).not.toBe(merged.data.branch.headCommit);
	const branches = await workflow(`/workflow/${rid}/branches`);
	expect(branches.branches.map((entry: { headCommit: string }) => entry.headCommit).sort()).toEqual([merged.data.branch.headCommit, rebased.data.branch.headCommit].sort());
	expect((await workflow(`/workflow/${rid}/branchMetadata`, "POST", { branch })).data.headCommit).toBe(rebased.data.branch.headCommit);
	const mergeBase = await workflow(`/workflow/${rid}/merge-base`, "POST", { left: { type: "branch", branch: main }, right: { type: "branch", branch } });
	expect(mergeBase.mergeBase).toBe(rebased.data.branch.headCommit);
	const history = await workflow(`/workflow/${rid}/commit/${merged.data.branch.headCommit}/history`);
	expect(history.commits.map((commit: { hash: string }) => commit.hash)).toEqual(expect.arrayContaining([base, mainTip, feature, rebased.data.branch.headCommit, merged.data.branch.headCommit]));
	await workflow(`/workflow/${rid}/branch/merge`, "POST", { branch: main, onto: "missing" }, 404);
});
