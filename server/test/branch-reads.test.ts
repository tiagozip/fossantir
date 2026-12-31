import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { person, sendAs } from "./_as-user";

beforeAll(loadServices);

test("branch resources use the list the monitor screen filters and proposals open for reviewers", async () => {
	const owner = person("branch-owner");
	const reviewer = person("branch-reviewer");
	const now = new Date().toISOString();
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	resources.push({ rid, name: "branched", type: "dataset", parent: null, createdBy: owner.id, createdAt: now, updatedAt: now });
	const api = "/branch-service/api/branch";
	const created = await sendAs(owner, "POST", `${api}/create-v2`, { name: `reads-${crypto.randomUUID()}`, resourceRids: [rid] });
	const branchRid = created.data.branchRecord.rid;
	const listed = await sendAs(owner, "PUT", `${api}/branch-resources/${branchRid}`, {});
	expect(listed.data.branchedResources).toEqual([rid]);
	const { proposal } = (await sendAs(owner, "POST", `${api}/proposal/create-v2`, { branchRid, title: "review me" })).data;
	const loaded = await sendAs(reviewer, "PUT", `${api}/proposal/load/${proposal.rid}`, {});
	expect(loaded.status).toBe(200);
	expect(loaded.data.proposal.title).toBe("review me");
	expect((await sendAs(reviewer, "PUT", `${api}/proposal/update-v2/${proposal.rid}`, { title: "mine" })).status).toBe(403);
	expect((await sendAs(reviewer, "PUT", `${api}/proposal/close/${proposal.rid}`, {})).status).toBe(403);
	expect((await sendAs(owner, "PUT", `${api}/proposal/load/${proposal.rid}`, {})).data.proposal).toMatchObject({ title: "review me", status: "OPEN" });
});
