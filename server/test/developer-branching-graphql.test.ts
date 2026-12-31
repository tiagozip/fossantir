import { expect, test } from "bun:test";
import { currentUser, userContext } from "../lib/current-user";
import gateway from "../services/graphql-gateway";

const execute = async (query: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ query, variables }),
	});
	if (!response) throw new Error("gateway did not handle request");
	return JSON.parse((await response.text()).trim().split("\n\n")[0].slice(5)).data;
};

const branchQuery = `query Branches($filter: [GlobalBranchFilter!]!, $pageSize: Int!, $pageToken: String) {
	globalBranchesV2(filter: $filter, pageSize: $pageSize, pageToken: $pageToken) {
		values { rid name description status created { time user { id } } proposal { rid name } }
		totalNumberOfResults nextPageToken
	}
}`;
const proposalQuery = `query Proposals($filter: GlobalProposalFilter, $pageSize: Int!, $pageToken: String) {
	globalProposals(filter: $filter, pageSize: $pageSize, pageToken: $pageToken) {
		values { rid name description status created { time user { id } } }
		totalNumberOfResults nextPageToken
	}
}`;

test("global branching home lists persisted branches and proposals with filters", async () => {
	const prefix = `test-${crypto.randomUUID()}`;
	const createBranch = async (name: string) => {
		const result = await execute(`mutation Create($name: String!) {
			createGlobalBranchV3(name: $name, description: "branch description") {
				branch { rid name }
			}
		}`, { name });
		return result.createGlobalBranchV3.branch;
	};
	const first = await createBranch(`${prefix}-one`);
	const second = await createBranch(`${prefix}-two`);
	const proposal = await execute(`mutation CreateProposal($branchRid: RID!, $name: String!) {
		createGlobalProposalV2(branchRid: $branchRid, name: $name, description: "proposal description") {
			proposal { rid name status updated { time } }
		}
	}`, { branchRid: first.rid, name: `${prefix}-proposal` });
	const proposalRid = proposal.createGlobalProposalV2.proposal.rid;
	const page = await execute(branchQuery, { filter: [{ creator: currentUser().id, status: "OPEN" }], pageSize: 1 });
	expect(page.globalBranchesV2.totalNumberOfResults).toBeGreaterThanOrEqual(2);
	expect(page.globalBranchesV2.nextPageToken).not.toBeNull();
	const next = await execute(branchQuery, { filter: [{ creator: currentUser().id, status: "OPEN" }], pageSize: 1, pageToken: page.globalBranchesV2.nextPageToken });
	expect(next.globalBranchesV2.values[0].rid).not.toBe(page.globalBranchesV2.values[0].rid);
	const listed = await execute(branchQuery, { filter: [{ datasetBranchId: [first.name], status: "OPEN" }], pageSize: 20 });
	expect(listed.globalBranchesV2.values).toHaveLength(1);
	expect(listed.globalBranchesV2.values[0].proposal.rid).toBe(proposalRid);
	expect(listed.globalBranchesV2.values[0].description).toBe("branch description");
	const closed = await execute(branchQuery, { filter: [{ status: "CLOSED", creator: currentUser().id }], pageSize: 20 });
	expect(closed.globalBranchesV2.totalNumberOfResults).toBe(0);
	const proposals = await execute(proposalQuery, { filter: { status: "OPEN", creator: currentUser().id }, pageSize: 50 });
	const found = proposals.globalProposals.values.find((item: { rid: string }) => item.rid === proposalRid);
	expect(found.name).toBe(`${prefix}-proposal`);
	expect(found.description).toBe("proposal description");
	const detailQuery = `query FindProposal($rid: RID!) {
		globalProposal(rid: $rid) { name branch { rid } }
	}`;
	const detail = await execute(detailQuery, { rid: proposalRid });
	expect(detail.globalProposal.branch.rid).toBe(first.rid);
	const deployed = await execute(proposalQuery, { filter: { status: ["CLOSED", "DEPLOYED"] }, pageSize: 50 });
	expect(deployed.globalProposals.totalNumberOfResults).toBe(0);
	const missing = await execute(`mutation Missing($branchRid: RID!) {
		createGlobalProposalV2(branchRid: $branchRid, name: "missing") { proposal { rid } }
	}`, { branchRid: "missing" });
	expect(missing.createGlobalProposalV2.proposal).toBeNull();
	const other = { ...currentUser(), id: crypto.randomUUID() };
	await userContext.run(other, async () => {
		const hidden = await execute(proposalQuery, { filter: {}, pageSize: 50 });
		expect(hidden.globalProposals.values.some((item: { rid: string }) => item.rid === proposalRid)).toBe(false);
		const hiddenDetail = await execute(detailQuery, { rid: proposalRid });
		expect(hiddenDetail.globalProposal).toBeNull();
		const forbidden = await execute(`mutation Forbidden($branchRid: RID!) {
			createGlobalProposalV2(branchRid: $branchRid, name: "forbidden") { proposal { rid } }
		}`, { branchRid: second.rid });
		expect(forbidden.createGlobalProposalV2.proposal).toBeNull();
	});
	const duplicate = await execute(`mutation CreateProposal($branchRid: RID!, $name: String!) {
		createGlobalProposalV2(branchRid: $branchRid, name: $name) { proposal { rid } }
	}`, { branchRid: first.rid, name: "duplicate" });
	expect(duplicate.createGlobalProposalV2.proposal).toBeNull();
	expect(second.rid).not.toBe(first.rid);
});
