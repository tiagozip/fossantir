import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const ontologyRid = "ri.ontology.main.ontology.fossantir";
const call = async (base: string, path: string, value: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, {
		method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

for (const base of ["/ai-fde/api", "/ontology-metadata/api"]) {
	test(`${base} creates, lists and modifies persisted ontology proposals`, async () => {
		const create = await call(base, `/ontology/approvals/experimental/${ontologyRid}/createBranch`, {
			displayName: "proposal", description: "before", datasourceBranchId: "draft",
		});
		expect(create.status).toBe(200);
		const { ontologyBranchWithProposal: proposal } = await create.json();
		expect(proposal.rid).toStartWith("ri.ontology.main.branch.");
		expect(proposal.displayName).toBe("proposal");
		expect(proposal.branch.datasourceBranchName).toBe("draft");
		const list = async () => {
			const response = await call(base, `/ontology/approvals/experimental/${ontologyRid}/loadAllBranchesWithProposal`, {});
			expect(response.status).toBe(200);
			return (await response.json()).ontologyBranchesWithProposal;
		};
		expect(await list()).toContainEqual(proposal);
		const changed = await call(base, `/ontology/approvals/experimental/ontology/${ontologyRid}/modifyBranch`, {
			rid: proposal.rid, displayName: "renamed proposal", description: "after", datasourceBranchId: "review",
		});
		expect(changed.status).toBe(200);
		expect((await changed.json()).ontologyBranchWithProposal).toMatchObject({
			rid: proposal.rid, displayName: "renamed proposal", description: "after", branch: {datasourceBranchName:"review"},
		});
		expect((await list()).find((entry: {rid: string}) => entry.rid === proposal.rid)).toMatchObject({displayName:"renamed proposal",description:"after"});
		const stored = await kvGet<{ branches: Record<string, {displayName: string; description: string; changeProposalTaskRid: string}> }>("fossantir", "ontology-changes");
		expect(stored?.branches[proposal.rid]).toMatchObject({displayName:"renamed proposal",description:"after"});
		expect(stored?.branches[proposal.rid]?.changeProposalTaskRid).toBeTruthy();
		const missing = await call(base, `/ontology/approvals/experimental/ontology/${ontologyRid}/modifyBranch`, {rid:"ri.ontology.main.branch.missing", displayName:"bad"});
		expect(missing.status).toBe(404);
	});
}
