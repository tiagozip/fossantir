import { kvGet, kvSet } from "../db";

export type GlobalBranch = {
	rid: string;
	name: string;
	description: string;
	namespaceRid: string;
	ontologyRid: string;
	createdAt: string;
	createdBy: string;
	isProtected: boolean;
};

export type GlobalProposal = {
	rid: string;
	branchRid: string;
	name: string;
	description: string;
	status: "OPEN";
	createdAt: string;
	createdBy: string;
};

type State = {
	byRid: Record<string, GlobalBranch>;
	proposals: Record<string, GlobalProposal>;
};

const ns = "graphql-gateway";
const key = "global-branches";

const loadState = async (): Promise<State> => {
	const stored = await kvGet<State>(ns, key);
	return {
		byRid: stored?.byRid ?? {},
		proposals: stored?.proposals ?? {},
	};
};

const saveState = async (state: State) => {
	await kvSet(ns, key, state);
};

export const listGlobalBranches = async () => {
	const state = await loadState();
	return Object.values(state.byRid).sort((a, b) =>
		b.createdAt.localeCompare(a.createdAt),
	);
};

export const getGlobalBranch = async (rid: string) => {
	const state = await loadState();
	return state.byRid[rid] ?? null;
};

export const createGlobalBranch = async (params: {
	name: string;
	description: string;
	namespaceRid: string;
	ontologyRid: string;
	createdBy: string;
}) => {
	const state = await loadState();
	const existing = Object.values(state.byRid).find(
		(branch) => branch.name.toLowerCase() === params.name.toLowerCase(),
	);
	if (existing) return existing;
	const safe = params.name.trim().replace(/\s+/g, "-").toLowerCase();
	const rid = `ri.global-branch.main.branch.${safe}`;
	const now = new Date().toISOString();
	const branch: GlobalBranch = {
		rid,
		name: params.name,
		description: params.description,
		namespaceRid: params.namespaceRid,
		ontologyRid: params.ontologyRid,
		createdAt: now,
		createdBy: params.createdBy,
		isProtected: false,
	};
	state.byRid[rid] = branch;
	await saveState(state);
	return branch;
};

export const listGlobalProposals = async (userId: string) => {
	const state = await loadState();
	return Object.values(state.proposals).filter((proposal) => proposal.createdBy === userId);
};

export const createGlobalProposal = async (params: {
	branchRid: string;
	name: string;
	description: string;
	createdBy: string;
}) => {
	const state = await loadState();
	const branch = state.byRid[params.branchRid];
	const name = params.name.trim();
	if (!branch || branch.createdBy !== params.createdBy || !name) return null;
	if (Object.values(state.proposals).some((proposal) => proposal.branchRid === branch.rid))
		return null;
	const proposal: GlobalProposal = {
		...params,
		name,
		rid: `ri.global-branch.main.proposal.${crypto.randomUUID()}`,
		status: "OPEN",
		createdAt: new Date().toISOString(),
	};
	state.proposals[proposal.rid] = proposal;
	await saveState(state);
	return proposal;
};

export const setMainGlobalBranchProtected = async (namespaceRid: string, value: boolean) => {
	const state = await loadState();
	for (const branch of Object.values(state.byRid)) {
		if (branch.namespaceRid !== namespaceRid) continue;
		if (branch.name !== "Main" && branch.name !== "master") continue;
		branch.isProtected = value;
	}
	await saveState(state);
	return value;
};
