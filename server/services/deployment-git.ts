import { kvGet, kvSet } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { branchList, commitWorkState, createBranch, diffFiles, dirty, localHead, openWorkState, persistWorkState, pushWorkState, resetWorkState, resolve, statusOf, workStateOf, type WorkState } from "../lib/code-repo";
import { newViolations } from "../lib/code-security";
import { json, type Service } from "../router";
import { containers, deployments } from "./code-workspaces";

const prefix = "/foundry-container-service/api";
const failure = (status: number) => json({ errorCode: status === 404 ? "NOT_FOUND" : status === 409 ? "CONFLICT" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : status === 409 ? "Default:Conflict" : "Default:InvalidArgument" }, status);
const states = new Map<string, WorkState>();

const authorizeDeployment = async (rid: string, operation: string) => {
	const deployment = deployments.find(item => item.deploymentRid === rid);
	if (deployment) await assertAccess(deployment.containerRid, operation);
};

export const deploymentWorkState = async (rid: string) => {
	const deployment = deployments.find(item => item.deploymentRid === rid);
	const container = containers.find(item => item.rid === deployment?.containerRid);
	if (!deployment || !container?.repositoryRid) return undefined;
	const cached = states.get(rid);
	if (cached) return cached;
	const stored = await kvGet<string>("deployment-git", rid);
	const state = (stored ? workStateOf(stored) : undefined) ?? await openWorkState(container.repositoryRid, deployment.branch, { unique: true });
	await kvSet("deployment-git", rid, state.rid);
	states.set(rid, state);
	return state;
};

export default {
	name: "deployment-git",
	prefix,
	async handle({ path, method, body, req, url }) {
		const file = path.slice(prefix.length).match(/^\/deployments\/([^/]+)\/files\/contents\/(.+)$/);
		if (file && ["GET", "POST"].includes(method)) {
			const deploymentRid = decodeURIComponent(file[1]);
			await authorizeDeployment(deploymentRid, method === "GET" ? READ : WRITE);
			const state = await deploymentWorkState(deploymentRid);
			if (!state) return failure(404);
			const name = decodeURIComponent(file[2]);
			if (name.split("/").some(part => !part || [".", "..", ".git"].includes(part))) return failure(400);
			const previous = state.files.get(name);
			if (method === "GET") return previous === undefined ? failure(404) : new Response(previous, { headers: { "content-type": "application/octet-stream" } });
			if (previous !== undefined && url.searchParams.get("doNotOverride") === "true") return failure(409);
			state.files.set(name, await req.text());
			await persistWorkState(state);
			return new Response(null, { status: 204 });
		}
		const match = path.slice(prefix.length).match(/^\/deployments\/([^/]+)\/git\/(checkout|pull|reset|status|sync)$/);
		if (!match) return undefined;
		const [, rid, action] = match;
		if (method !== (["pull", "status"].includes(action) ? "GET" : "POST")) return undefined;
		const deploymentRid = decodeURIComponent(rid);
		await authorizeDeployment(deploymentRid, action === "status" ? READ : WRITE);
		const state = await deploymentWorkState(deploymentRid);
		if (!state) return failure(404);
		const request = await body();
		if (action === "status") return json({ gitStatus: statusOf(state) });
		if (action === "pull") {
			if (dirty(state) || state.pending.length) return failure(409);
			if (!await resetWorkState(state, state.branch)) return failure(404);
			return json({ gitStatus: statusOf(state) });
		}
		if (action === "checkout") {
			if (typeof request?.name !== "string" || !/^[\w./-]+$/.test(request.name)) return failure(400);
			if (dirty(state) || state.pending.length) return failure(409);
			const branch = request.name.replace(/^refs\/heads\//, "");
			if (!branch || branch.startsWith("refs/")) return failure(400);
			const existing = branchList(state.repositoryRid).find(({ name }) => name === branch);
			const target = request.createBranch ? localHead(state) : existing?.hash;
			if (!target) return failure(404);
			if (request.createBranch && (existing || !(await createBranch(state.repositoryRid, branch, target)))) return failure(409);
			if (!(await resetWorkState(state, target))) return failure(404);
			state.branch = branch;
			await persistWorkState(state);
			return json({ gitStatus: statusOf(state) });
		}
		if (action === "reset") {
			if (typeof request?.commitish !== "string") return failure(400);
			if (!await resetWorkState(state, request.commitish)) return failure(404);
			return json({ gitStatus: statusOf(state) });
		}
		if (typeof request?.commitMessage !== "string" || !Array.isArray(request.files) || !request.files.every((file: unknown) => typeof file === "string")) return failure(400);
		if (resolve(state.repositoryRid, state.branch) !== state.base) return failure(409);
		const selected = new Map(state.original);
		for (const path of new Set([...state.original.keys(), ...state.files.keys()])) {
			if (!request.files.includes("*") && !request.files.includes(path)) continue;
			const content = state.files.get(path);
			if (content === undefined) selected.delete(path);
			else selected.set(path, content);
		}
		if (newViolations(state.repositoryRid, state.branch, selected).length) return failure(409);
		const committedFileChanges = diffFiles(state.original, selected);
		const commit = await commitWorkState(state, request.commitMessage, request.files);
		const result = await pushWorkState(state);
		if (result === "REJECTED_NON_FAST_FORWARD") return failure(409);
		return json({ commit, committedFileChanges, gitStatus: statusOf(state) });
	},
} satisfies Service;
