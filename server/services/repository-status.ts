import { branchList, defaultBranchOf, localHead, resolve, workStateOf } from "../lib/code-repo";
import "../lib/code-seed";
import { byRid } from "../lib/store";
import { type Handler, json, type Service } from "../router";

export const repositoryStatus: Handler = async ({ method, body }) => {
	if (method !== "POST") return undefined;
	const input = await body();
	const rid = input?.repositoryRid;
	if (typeof rid !== "string" || byRid(rid)?.type !== "code-repository")
		return json({ errorName: "StatusService:RepositoryNotFound" }, 404);
	const refs = input.branchWorkState ?? {};
	const defaultBranch = defaultBranchOf(rid);
	const defaultHead = resolve(rid, refs.defaultRef ?? defaultBranch);
	const branchHead = resolve(rid, refs.branchRef ?? defaultBranch);
	const state = typeof refs.workStateRid === "string" ? workStateOf(refs.workStateRid) : undefined;
	const local = state?.repositoryRid === rid ? localHead(state) : branchHead;
	return json({
		status: branchHead ? "READY" : branchList(rid).length ? "BRANCH_NOT_FOUND" : "EMPTY",
		defaultBranchStatus: defaultHead === branchHead ? "IN_SYNC" : "OUT_OF_SYNC",
		remoteBranchStatus: local === branchHead ? "IN_SYNC" : "OUT_OF_SYNC",
	});
};

export default {
	name: "repository-status",
	prefix: "/ai-fde/api/status",
	handle: (ctx) => ctx.path === "/ai-fde/api/status" ? repositoryStatus(ctx) : undefined,
} satisfies Service;
