import { kvGet, kvSet, pg } from "../db";
import {
	createBranch,
	createTag,
	defaultBranchOf,
	deleteBranch,
	filesAt,
	isAncestor,
	mergeBase,
	resolve,
	tagList,
	threeWay,
} from "../lib/code-repo";
import "../lib/code-seed";
import { json, type Service } from "../router";
import { changeBranchResources } from "./branch";
import { getGlobalBranch } from "./branches";

const prefix = "/branching";
const missing = () => json({ errorName: "Authoring:BranchNotFound" }, 404);
const isFunctionFile = (path: string) => /(^|\/)functions(\/|\.)/.test(path);

export const authoringBranch =
	(base: string): Service["handle"] =>
	async ({ path, method, body, url }) => {
		const segments = path
			.slice(base.length + prefix.length)
			.split("/")
			.slice(1);
		const [action, type, id, branchMark, branch] = segments;
		if (
			(segments.length === 1 && method === "DELETE") ||
			(segments.length === 2 && type === "add-to-branch" && method === "POST")
		) {
			const input = (await body()) ?? {};
			const branchRid = input.branchRid ?? url.searchParams.get("branchRid");
			if (typeof branchRid !== "string" || !branchRid)
				return json({ errorName: "Default:InvalidArgument" }, 400);
			if (branchRid.startsWith("ri.global-branch.")) {
				if (!(await getGlobalBranch(branchRid))) return missing();
				if (method === "DELETE") {
					if (!(await deleteBranch(action, branchRid))) return missing();
					return json({});
				}
				const hash = resolve(action, input.sourceBranchName ?? "HEAD");
				if (!hash) return missing();
				if (!(await createBranch(action, branchRid, hash)))
					return json({ errorName: "Default:Conflict" }, 409);
				return json({ repositoryRid: action, branchRid });
			}
			const result = await changeBranchResources(
				{ branchRid, resourceRids: [action] },
				method === "POST",
			);
			if (!result?.ok) return result;
			return json(method === "POST" ? { repositoryRid: action, branchRid } : {});
		}
		if (segments.length === 2 && type === "create-tag" && method === "POST") {
			const input = (await body()) ?? {};
			const name = input.name ?? input.tagName ?? input.branchName;
			if (typeof name !== "string" || !name.trim())
				return json({ errorName: "Default:InvalidArgument" }, 400);
			const hash = resolve(action, input.commitHash ?? input.branchRid ?? "HEAD");
			if (!hash) return missing();
			const message = input.message ?? "";
			if (!(await createTag(action, name, hash, message)))
				return json({ errorName: "Default:Conflict" }, 409);
			return json({ repositoryRid: action, name, hash, message });
		}
		if (action === "check-global-branchable" && method === "PUT") {
			const input = (await body()) ?? {};
			const ids =
				input.repositoryRids ?? (input.repositoryRid ? [input.repositoryRid] : []);
			if (!Array.isArray(ids) || !ids.every((rid) => typeof rid === "string"))
				return json({ errorName: "Default:InvalidArgument" }, 400);
			const repos = [...new Set<string>(ids)];
			return json({
				isBranchable:
					repos.length > 0 &&
					repos.every((rid) => !!resolve(rid, input.sourceBranchName)),
			});
		}
		if (
			action === "check-deployable" &&
			type === "repository" &&
			id === "pull-request" &&
			branchMark &&
			method === "GET"
		) {
			const [pr] =
				await pg`select * from stemma_pull_requests where rid = ${branchMark}`;
			if (!pr) return missing();
			const head = resolve(pr.head_repository_rid, pr.head_commitish);
			const target = resolve(pr.base_repository_rid, pr.base_branch_name);
			return json({
				isDeployable:
					pr.status === "OPEN" &&
					!!head &&
					!!target &&
					isAncestor(pr.head_repository_rid, target, head),
			});
		}
		if (
			action === "get-stemma-pull-requests-for-branch" &&
			type === "branch" &&
			id &&
			method === "GET"
		) {
			const rows =
				await pg`select rid from stemma_pull_requests where status = 'OPEN' and head_commitish in (${id}, ${`refs/heads/${id}`}) order by created_at desc`;
			return json({ pullRequests: rows.map((row) => row.rid) });
		}
		if (
			type !== "repository" ||
			!id ||
			branchMark !== "branch" ||
			!branch ||
			segments.length !== 5
		)
			return undefined;
		if (action === "get-stemma-pull-request-for-branch" && method === "GET") {
			const [row] =
				await pg`select rid from stemma_pull_requests where head_repository_rid = ${id} and status = 'OPEN' and head_commitish in (${branch}, ${`refs/heads/${branch}`}) order by created_at desc limit 1`;
			return json(row?.rid ?? null);
		}
		if (action === "version-target" && method === "GET") {
			const head = resolve(id, branch);
			if (!head) return missing();
			const versions = tagList(id)
				.flatMap((tag) => {
					const version = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag.name);
					return version && isAncestor(id, tag.hash, head)
						? [version.slice(1).map(Number)]
						: [];
				})
				.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
			const latest = versions[0];
			return json({
				repositoryRid: id,
				branchRid: branch,
				versionTarget: latest
					? `${latest[0]}.${latest[1]}.${latest[2] + 1}`
					: "0.1.0",
			});
		}
		if (action !== "functions-rebase" || method !== "POST") return undefined;
		const head = resolve(id, branch);
		const input = (await body()) ?? {};
		const target = resolve(id, input.targetRef ?? defaultBranchOf(id));
		if (!head || !target) return missing();
		const common = mergeBase(id, head, target);
		if (!common) return json({ errorName: "Authoring:UnrelatedBranches" }, 409);
		const files = (ref: string) =>
			new Map([...filesAt(id, ref)].filter(([file]) => isFunctionFile(file)));
		const { merged, conflicts } = threeWay(
			files(common),
			files(target),
			files(head),
		);
		if (conflicts.length) return json({ status: "CONFLICT", conflicts });
		const key = JSON.stringify([id, branch]);
		const previous = await kvGet<{ sourceCommit: string; targetCommit: string }>(
			"authoring-function-rebases",
			key,
		);
		const functions = Object.fromEntries(merged);
		await kvSet("authoring-function-rebases", key, {
			sourceCommit: head,
			targetCommit: target,
			functions,
		});
		return json({
			status: "SUCCESS",
			sourceCommit: head,
			targetCommit: target,
			changed:
				previous?.sourceCommit !== head || previous?.targetCommit !== target,
			functionFiles: Object.keys(functions),
		});
	};

export default {
	name: "authoring-branch-compat",
	prefix: "/ai-fde/api/branching",
	handle: authoringBranch("/ai-fde/api"),
} satisfies Service;
