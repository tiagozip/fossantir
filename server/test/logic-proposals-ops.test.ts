import { expect, test } from "bun:test";
import service from "../services/ai-fde";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("logic proposals filter, review, reset, close, and expose branch state", async () => {
	const createdLogic = await call("POST", "/logic/create", { name: "Proposal operations" });
	const logicRid = createdLogic.logic.rid as string;
	const main = createdLogic.initialSandbox.id as string;
	const branch = await call("POST", `/logic/${logicRid}/sandboxes/create`, {
		name: "Feature",
		branchingConfig: { globalBranchRid: "ri.foundry.main.branch.ops086" },
	});
	const prior = await call("GET", `/logic/${logicRid}/sandboxes/${branch.sandbox.id}/latest`);
	await call("POST", `/logic/${logicRid}/sandboxes/${branch.sandbox.id}/push`, { message: "new version", snapshot: { functions: [] } });
	const created = await call("POST", `/logic/${logicRid}/proposals/create`, {
		proposalDetails: { name: "Change", description: "initial", sourceSandbox: branch.sandbox.id, targetSandbox: main },
	});
	const proposal = created.proposal;

	const page = await call("POST", `/logic/${logicRid}/proposals/by-created-at?limit=1`, {
		statusKind: "open",
		sourceSandboxIds: [branch.sandbox.id],
	});
	expect(page.proposals.map((item: { id: string }) => item.id)).toEqual([proposal.id]);
	const global = await call("PUT", `/logic/${logicRid}/proposals/get-proposal-for-global-branch`, {
		globalBranchRid: "ri.foundry.main.branch.ops086",
	});
	expect(global.proposalRid).toBe(proposal.proposalRid);

	const reviewed = await call("POST", `/logic/${logicRid}/proposals/${proposal.id}/review`, { decision: "approve", note: "looks good" });
	expect(reviewed.proposal.review.note).toBe("looks good");
	const events = await call("PUT", `/logic/${logicRid}/proposals/${proposal.id}/events?limit=10`, {});
	expect(events.events.some((event: { type: string }) => event.type === "review")).toBe(true);

	const reset = await call("POST", `/logic/${logicRid}/proposals/${proposal.id}/reset-to-prior-version`, { name: "Revert change", description: "restore" });
	expect(reset.proposal.id).not.toBe(proposal.id);
	expect(reset.proposal.details.name).toBe("Revert change");
	const resetSandbox = await call("GET", `/logic/${logicRid}/sandboxes/${reset.proposal.details.sourceSandbox}/latest`);
	expect(resetSandbox.sandbox.version).toBe(prior.sandbox.version);
	const closed = await call("POST", `/logic/${logicRid}/proposals/${proposal.id}/close`, { oldVersion: reviewed.proposal.version });
	expect(closed.proposal.status.type).toBe("closed");
	const open = await call("POST", `/logic/${logicRid}/proposals/by-created-at`, { statusKind: "open" });
	expect(open.proposals.map((item: { id: string }) => item.id)).toContain(reset.proposal.id);
	expect(open.proposals.map((item: { id: string }) => item.id)).not.toContain(proposal.id);
});
