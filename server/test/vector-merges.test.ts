import { expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { asCurrent, createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { vectorMerges } from "../services/workbook-merges";

registerExtraSeed();
await loadServices();

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`/vector/api/workbooks${path}`, "http://localhost");
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, value: response.status === 204 ? undefined : await response.json() };
};

const workbookWithBranch = async () => {
	const { value } = await call("POST", "", { name: `Merge ${crypto.randomUUID()}`, parentFolderRid: "ri.compass.main.folder.home" });
	const rid = value.workbook.rid as string;
	await call("POST", `/${rid}/branches`, { name: "feature", fromBranchName: "master" });
	const node = await call("POST", `/${rid}/branches/feature/logicNodes`, { spec: { type: "source", value: 7 }, inputs: [], outputAlias: "merged" });
	return { rid, nodeId: node.value.logicNode.id as string };
};

test("the vector base creates, refreshes, resolves and completes a merge", async () => {
	const { rid, nodeId } = await workbookWithBranch();
	const { merge } = (await call("POST", `/${rid}/merges`, { sourceBranch: "feature" })).value;
	expect(merge).toMatchObject({ sourceBranch: "feature", targetBranch: "master", status: "OPEN" });
	const base = `/${rid}/merges/${merge.mergeRid}`;
	expect((await call("GET", base)).value.merge.mergeRid).toBe(merge.mergeRid);
	expect((await call("GET", `/${rid}/merges?status=OPEN`)).value.merges).toHaveLength(1);
	expect((await call("GET", `${base}/stale`)).value).toBe(false);
	await call("POST", `/${rid}/branches/feature/logicNodes`, { spec: { type: "source", value: 8 }, inputs: [] });
	expect((await call("GET", `${base}/stale`)).value).toBe(true);
	expect((await call("POST", `${base}/complete`, {})).status).toBe(409);
	expect((await call("POST", `${base}/update`)).value.merge.mergeRid).toBe(merge.mergeRid);
	expect((await call("GET", `${base}/stale`)).value).toBe(false);
	const resolved = await call("POST", `${base}/resolveBoardMergeConflict`, { logicNodeId: nodeId, takeFromSource: true });
	expect(resolved.value.updatedLogicNode.id).toBe(nodeId);
	expect((await call("POST", `${base}/complete`, { shouldDeleteSourceBranch: true })).status).toBe(204);
	expect((await call("GET", base)).value.merge.status).toBe("COMPLETED");
	const { nodes } = (await call("POST", `/${rid}/branches/master/logicNodes-batchGet`)).value;
	expect(nodes.find((node: { id: string }) => node.id === nodeId).spec).toEqual({ type: "source", value: 7 });
	expect((await call("GET", `/${rid}/branches/feature`)).status).toBe(404);
});

test("the vector base closes a merge once and rejects unknown merges", async () => {
	const { rid } = await workbookWithBranch();
	const { merge } = (await call("POST", `/${rid}/merges`, { sourceBranch: "feature" })).value;
	expect((await call("POST", `/${rid}/merges/${merge.mergeRid}/close`)).status).toBe(204);
	expect((await call("GET", `/${rid}/merges?status=OPEN`)).value.merges).toEqual([]);
	expect((await call("POST", `/${rid}/merges/${merge.mergeRid}/close`)).status).toBe(409);
	expect((await call("POST", `/${rid}/merges/${crypto.randomUUID()}/close`)).status).toBe(404);
	expect((await call("POST", `/${rid}/merges`, { sourceBranch: "absent" })).status).toBe(400);
});

test("a user without access cannot read or change merges", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const owner = asCurrent(await createUser({ username: `merge-owner-${suffix}`, isAdmin: false }));
	const outsider = asCurrent(await createUser({ username: `merge-outsider-${suffix}`, isAdmin: false }));
	setOrganizationMembers(createOrganization(`merge-a-${suffix}`).rid, [owner.id]);
	setOrganizationMembers(createOrganization(`merge-b-${suffix}`).rid, [outsider.id]);
	const project = `ri.compass.main.folder.merge-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `merge-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	const { rid, mergeRid } = await userContext.run(owner, async () => {
		const { value } = await call("POST", "", { name: `Private ${suffix}`, parentFolderRid: project });
		const workbookRid = value.workbook?.rid as string;
		await call("POST", `/${workbookRid}/branches`, { name: "feature" });
		const created = await call("POST", `/${workbookRid}/merges`, { sourceBranch: "feature" });
		return { rid: workbookRid, mergeRid: created.value.merge.mergeRid as string };
	});
	await userContext.run(outsider, async () => {
		for (const [method, path] of [["GET", ""], ["POST", ""], ["GET", `/${mergeRid}`], ["GET", `/${mergeRid}/stale`], ["POST", `/${mergeRid}/update`], ["POST", `/${mergeRid}/close`], ["POST", `/${mergeRid}/complete`], ["POST", `/${mergeRid}/resolveBoardMergeConflict`]])
			expect([403, 404]).toContain((await call(method, `/${rid}/merges${path}`, method === "POST" ? { sourceBranch: "feature" } : undefined)).status);
		const url = new URL(`http://localhost/vector/api/workbooks/${rid}/merges`);
		await expect(vectorMerges.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ sourceBranch: "feature" }) })).rejects.toThrow();
	});
	await userContext.run(owner, async () => {
		const { merges } = (await call("GET", `/${rid}/merges`)).value;
		expect(merges.map((merge: { mergeRid: string; status: string }) => [merge.mergeRid, merge.status])).toEqual([[mergeRid, "OPEN"]]);
	});
});
