import { conflict, resourceNotFound } from "../lib/conjure";
import { handleBranchProtection } from "./_branch-protection";
import { deleteBranch, filesAt, mergeBase, mergeBranches, resolve, shortRef, threeWay } from "../lib/code-repo";
import { listUsers } from "../lib/accounts";
import { type ApprovalRule, approvalGroups, evaluateApproval } from "../lib/approval-rule";
import { resolvePrincipal } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { assertAccess, authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { readPolicy } from "./branch-policy";
import jemma from "./jemma";
import enabledChecks from "./stemma-enabled-checks";
import mergeModes from "./stemma-merge-modes";
import { principals } from "../lib/store";
import { json, type Service } from "../router";
import { kvGet, migrate, pg } from "../db";

const prefix = "/stemma-pull-request/api";
const notFound = (rid: string) => resourceNotFound("Stemma:RefNotFound", { pullRequestRid: rid });
const one = async (rid: string) => (await pg`select * from stemma_pull_requests where rid = ${rid}`)[0];
const canRead = async (row: { base_repository_rid: string; head_repository_rid: string }) =>
	(await authorize(row.base_repository_rid, READ)).allowed && (await authorize(row.head_repository_rid, READ)).allowed;
const guardRead = async (row: { base_repository_rid: string; head_repository_rid: string }) => {
	for (const rid of new Set([row.base_repository_rid, row.head_repository_rid])) {
		const decision = await authorize(rid, READ);
		if (!decision.allowed) return deniedResponse(decision);
	}
	return undefined;
};
const readable = async <T extends { base_repository_rid: string; head_repository_rid: string }>(rows: T[]) => {
	const allowed = await Promise.all(rows.map(canRead));
	return rows.filter((_, index) => allowed[index]);
};
const guardCreate = async (pr: any) => {
	const base = pr?.baseRepositoryRid;
	if (typeof base !== "string") return undefined;
	const head = typeof pr.headRepositoryRid === "string" ? pr.headRepositoryRid : base;
	return guardRead({ base_repository_rid: base, head_repository_rid: head });
};
const visibleOne = async (rid: string) => {
	const row = await one(rid);
	return row && (await canRead(row)) ? row : undefined;
};
const approvalsOf = async (rid: string) => (await pg`select user_id, status, file_review_status, updated_at from stemma_pull_request_approvals where pull_request_rid = ${rid} order by user_id`).map((row) => ({ userId: row.user_id, reviewStatus: row.status, fileReviewStatus: row.file_review_status, updatedAt: row.updated_at.toISOString() }));
type Options = { reviewers?: string[]; groupReviewers?: string[]; mergeWhenReady?: boolean; deleteAfterMerge?: boolean };
const strings = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter((entry): entry is string => typeof entry === "string"))] : undefined;
const optionsOf = (request: any): Options => {
	const reviewers = strings(request.reviewers);
	const groupReviewers = strings(request.groupReviewers);
	return {
		...(reviewers ? { reviewers } : {}),
		...(groupReviewers ? { groupReviewers } : {}),
		...(typeof request.mergeWhenReady === "boolean" ? { mergeWhenReady: request.mergeWhenReady } : {}),
		...(typeof request.deleteAfterMerge === "boolean" ? { deleteAfterMerge: request.deleteAfterMerge } : {}),
	};
};
const commitsOf = (row: any): { headCommitHash: string; baseCommitHash: string | null } => {
	if (row.options.commits) return row.options.commits;
	const head = resolve(row.head_repository_rid, row.head_commitish);
	const base = resolve(row.base_repository_rid, row.base_branch_name);
	return { headCommitHash: head ?? row.head_commitish, baseCommitHash: (head && base && mergeBase(row.base_repository_rid, base, head)) || base || null };
};
const viewOf = async (row: any) => {
	const reviews = await approvalsOf(row.rid);
	const requested = (row.options.reviewers ?? []).map((userId: string) => ({ userId, reviewStatus: "NEUTRAL", fileReviewStatus: {} }));
	const reviewRecordByReviewers: Record<string, { reviewStatus: string }> = Object.fromEntries([...requested, ...reviews].map((review) => [review.userId, review]));
	const view = rowToCamel(row);
	return {
		...view,
		currentRecord: {
			...view.currentRecord,
			...commitsOf(row),
			reviewRecordByReviewers,
			reviewStatusByReviewers: Object.fromEntries(Object.entries(reviewRecordByReviewers).map(([userId, review]) => [userId, review.reviewStatus])),
		},
	};
};
const updateOne = async (rid: string, request: any) => {
	const [row] = await pg`update stemma_pull_requests set title = coalesce(${request.title ?? null}, title), description = coalesce(${request.description ?? null}, description), status = coalesce(${["OPEN", "CLOSED"].includes(request.status) ? request.status : null}, status), options = options || ${optionsOf(request) as object}, updated_at = now() where rid = ${rid} and (status <> 'MERGED' or ${!["OPEN", "CLOSED"].includes(request.status)}) returning *`;
	if (!row) return undefined;
	await snapshot(row);
	return viewOf(row);
};
const itemsOf = (request: any) => Array.isArray(request) ? request : request.requests ?? request.pullRequests ?? [];
const ridsOf = (request: any) => Array.isArray(request) ? request : request.pullRequestRids ?? request.rids ?? [];

const hasConflicts = (row: any) => {
	const base = resolve(row.base_repository_rid, row.base_branch_name);
	const head = resolve(row.head_repository_rid, row.head_commitish);
	if (!base || !head || row.base_repository_rid !== row.head_repository_rid) return false;
	return threeWay(filesAt(row.base_repository_rid, mergeBase(row.base_repository_rid, base, head)), filesAt(row.base_repository_rid, base), filesAt(row.base_repository_rid, head)).conflicts.length > 0;
};

const policyApprovalOf = async (row: any, approvals: { userId: string; reviewStatus: string }[]) => {
	const branch = shortRef(row.base_branch_name);
	const policies = (await Promise.all([branch, `refs/heads/${branch}`].map((name) => readPolicy(row.base_repository_rid, name)))) as { type?: string; v1?: { approval?: { rule?: ApprovalRule } } }[];
	const rule = policies.find((policy) => policy.type === "v1")?.v1?.approval?.rule;
	if (!rule) return { result: null, groupToContainingUsers: {} };
	const groupsByUser = new Map(await Promise.all(approvals.map(async ({ userId }) => [userId, (await resolvePrincipal(userId)).groups] as const)));
	const groupToContainingUsers = Object.fromEntries(
		approvalGroups(rule).map((id) => [id, [...groupsByUser].filter(([, groups]) => groups.has(id)).map(([userId]) => userId)]),
	);
	const approvers = approvals.filter((approval) => approval.reviewStatus === "APPROVED").map((approval) => approval.userId);
	const author = (await listUsers()).find((user) => user.username === row.created_by)?.id;
	return { result: evaluateApproval(rule, { author, approvers, groupMembers: groupToContainingUsers }), groupToContainingUsers };
};

const mergeInfoOf = async (row: any, ignoreApprovals = false) => {
	const approvals = await approvalsOf(row.rid);
	const checks = ((await kvGet<{ required: Record<string, { serviceId: string; id: string }[]> }>("stemma-enabled-checks", row.base_repository_rid))?.required[row.base_branch_name] ?? []).map((check) => `${check.serviceId}:${check.id}`);
	const rejected = approvals.some((approval) => approval.reviewStatus === "REJECTED");
	const unapproved = rejected || (await policyApprovalOf(row, approvals)).result?.satisfied === false;
	const conflicted = row.status === "OPEN" && hasConflicts(row);
	const mergeable = row.status === "OPEN" && !conflicted && (ignoreApprovals || !unapproved);
	return {
		mergeable,
		mergeableStatus: row.status !== "OPEN" ? "ALREADY_MERGED" : conflicted ? "CONFLICTS" : !ignoreApprovals && unapproved ? "NOT_APPROVED" : "MERGEABLE",
		approvalsStatus: rejected ? "FAILED" : unapproved ? "PENDING" : "OK",
		reviewable: row.status === "OPEN",
		requiredCheckNames: checks,
	};
};

const snapshot = async (row: any, extra: Record<string, unknown> = {}) => {
	const reviews = await approvalsOf(row.rid);
	const record = { ...(await viewOf(row)).currentRecord, reviews, ...extra };
	const [stored] = await pg`insert into stemma_pull_request_records (pull_request_rid, record) values (${row.rid}, ${record as object}) returning version_id`;
	return { ...record, versionId: String(stored.version_id) };
};

const recordsOf = async (row: any) => {
	const rows = await pg`select version_id, record from stemma_pull_request_records where pull_request_rid = ${row.rid} order by version_id asc`;
	return rows.length ? rows.map((entry) => ({ ...entry.record, versionId: String(entry.version_id) })) : [await snapshot(row)];
};

const mergeOne = async (rid: string) => {
	const row = await one(rid);
	if (!row) return { error: notFound(rid) };
	if (row.status !== "OPEN") return { error: conflict("Default:Conflict", { pullRequestRid: rid, message: "Pull request is not open" }) };
	await assertAccess(row.base_repository_rid, WRITE);
	const info = await mergeInfoOf(row);
	if (!info.mergeable || info.requiredCheckNames.length) return { error: conflict("Default:Conflict", { pullRequestRid: rid, mergeableStatus: info.mergeableStatus, message: info.mergeableStatus === "NOT_APPROVED" ? "The branch approval policy is not satisfied" : "Merge requirements are not satisfied" }) };
	if (row.base_repository_rid !== row.head_repository_rid || !resolve(row.base_repository_rid, row.base_branch_name) || !resolve(row.head_repository_rid, row.head_commitish)) return { error: conflict("Default:Conflict", { pullRequestRid: rid, message: "Repository branches cannot be resolved" }) };
	const commits = commitsOf(row);
	{
		const merged = await mergeBranches(row.base_repository_rid, row.base_branch_name, row.head_commitish);
		if (!merged.ok) return { error: conflict("Default:Conflict", { pullRequestRid: rid, conflicts: merged.conflicts }) };
	}
	const [updated] = await pg`update stemma_pull_requests set status = 'MERGED', options = options || ${{ commits } as object}, updated_at = now() where rid = ${rid} returning *`;
	await snapshot(updated);
	if (row.options.deleteAfterMerge && shortRef(row.base_branch_name) !== shortRef(row.head_commitish)) await deleteBranch(row.head_repository_rid, row.head_commitish);
	return { pr: await viewOf(updated) };
};

const createOne = async (pr: any) => {
	const rid = `ri.stemma.main.pull-request.${crypto.randomUUID()}`;
	const [row] = await pg`insert into stemma_pull_requests (rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by, options) values (${rid}, ${pr.baseRepositoryRid}, ${pr.baseBranchName}, ${pr.headRepositoryRid ?? pr.baseRepositoryRid}, ${pr.headCommitish}, ${pr.title || ""}, ${pr.description || ""}, 'OPEN', ${currentUser().username}, ${optionsOf(pr) as object}) returning *`;
	await snapshot(row);
	return viewOf(row);
};

const reviewOne = async (rid: string, review: any) => {
	const status = review.reviewStatus ?? review.review?.reviewStatus ?? "APPROVED";
	const files = review.fileReviewStatus ?? review.review?.fileReviewStatus ?? {};
	await pg`insert into stemma_pull_request_approvals (pull_request_rid, user_id, status, file_review_status) values (${rid}, ${currentUser().id}, ${status}, ${files as object}) on conflict (pull_request_rid, user_id) do update set status = excluded.status, file_review_status = excluded.file_review_status, updated_at = now()`;
	return snapshot(await one(rid));
};

const svc: Service = {
	name: "stemmaPullRequest",
	prefix,
	handle: async (ctx) => {
		const { path, method, url, body } = ctx;
		const rest = path.slice(prefix.length);
		if (rest === "/repos/merge/modes/batch" || /^\/repos\/[^/]+\/merge\/modes(?:\/default)?$/.test(rest)) return mergeModes.handle(ctx);
		const targeted = /^\/pulls\/(?:v2\/)?(ri\.stemma\.main\.pull-request\.[^/]+)(\/.*)?$/.exec(rest);
		if (targeted) {
			const target = await one(decodeURIComponent(targeted[1]));
			if (target) {
				const refused = await guardRead(target);
				if (refused) return refused;
				if (method === "PUT" && targeted[2] === "/update") {
					const write = await authorize(target.base_repository_rid, WRITE);
					if (!write.allowed) return deniedResponse(write);
				}
			}
		}
		const commentMatch = /^\/pulls\/([^/]+)\/comments\/(file(?:\/transformed)?|global|transformedLocations)$/.exec(rest);
		if (commentMatch) {
			await migrate();
			const pullRid = decodeURIComponent(commentMatch[1]);
			const pull = await one(pullRid);
			if (!pull) return notFound(pullRid);
			const refused = await guardRead(pull);
			if (refused) return refused;
			const kind = commentMatch[2].startsWith("file") ? "file" : "global";
			if (commentMatch[2] === "transformedLocations" && method === "POST") {
				const input = await body();
				const rows = await pg`select * from stemma_pull_request_comments where pull_request_rid = ${pullRid} and kind = 'file'`;
				const parent = await pg`select head_repository_rid from stemma_pull_requests where rid = ${pullRid}`;
				const requested = input.commentRids ?? input.commentIds;
				return json({ transformedLocations: Object.fromEntries(rows.filter((row) => !Array.isArray(requested) || requested.includes(row.rid)).map((row) => [row.rid, transformLocation(row, parent[0]?.head_repository_rid, input.pullRequestVersionId)])) });
			}
			if (method === "GET") {
				const rows = await pg`select * from stemma_pull_request_comments where pull_request_rid = ${pullRid} and kind = ${kind} order by created_at, rid`;
				const selected = kind === "file" && url.searchParams.has("path")
					? rows.filter((row) => row.location?.path === url.searchParams.get("path") || row.metadata?.path === url.searchParams.get("path")) : rows;
				if (commentMatch[2] === "file/transformed") {
					const parent = await pg`select head_repository_rid from stemma_pull_requests where rid = ${pullRid}`;
					return json(selected.map((row) => ({ ...commentRow(row), location: transformLocation(row, parent[0]?.head_repository_rid, url.searchParams.get("pullRequestVersionId")) })));
				}
				return json(selected.map(commentRow));
			}
			if (method === "POST" && commentMatch[2] !== "file/transformed") {
				const input = await body();
				if (input.content == null) return json({ error: "comment content is required" }, 400);
				const rid = `ri.stemma.main.comment.${crypto.randomUUID()}`;
				const content = input.content ?? {};
				const location = kind === "file" ? input.location ?? null : null;
				const metadata = { ...input, createdBy: currentUser().id };
				const rows = await pg`insert into stemma_pull_request_comments (rid, pull_request_rid, kind, content, location, metadata) values (${rid}, ${pullRid}, ${kind}, ${content}, ${location}, ${metadata}) returning *`;
				return json(commentRow(rows[0]));
			}
		}
		const commentEdit = /^\/pulls\/comments\/(file\/|global\/)?([^/]+)$/.exec(rest);
		if (commentEdit && (method === "DELETE" || method === "PUT")) {
			await migrate();
			const rid = decodeURIComponent(commentEdit[2]);
			const [existing] = await pg`select c.metadata->>'createdBy' as created_by, p.base_repository_rid, p.head_repository_rid from stemma_pull_request_comments c join stemma_pull_requests p on p.rid = c.pull_request_rid where c.rid = ${rid}`;
			if (!existing) return resourceNotFound(undefined, { commentRid: rid });
			const refused = await guardRead(existing);
			if (refused) return refused;
			if (existing.created_by !== currentUser().id) {
				const write = await authorize(existing.base_repository_rid, WRITE);
				if (!write.allowed) return deniedResponse(write);
			}
			if (method === "DELETE") {
				const rows = await pg`delete from stemma_pull_request_comments where rid = ${rid} returning rid`;
				return rows.length ? json({}) : resourceNotFound(undefined, { commentRid: rid });
			}
			const input = await body();
			if (input.content == null) return json({ error: "comment content is required" }, 400);
			const { createdBy: _, ...patch } = input;
			const rows = await pg`update stemma_pull_request_comments set content = ${input.content ?? {}}, location = coalesce(${input.location ?? null}, location), metadata = metadata || ${patch}, updated_at = now() where rid = ${rid} and kind = ${commentEdit[1]?.slice(0, -1)} returning *`;
			return rows.length ? json(commentRow(rows[0])) : resourceNotFound(undefined, { commentRid: rid });
		}

		if (method === "GET") {
			if (/^\/enabled-checks\/(available|enabled)\//.test(rest)) return (await enabledChecks.handle(ctx)) ?? json([]);

			if (rest === "/pulls") {
				let query = pg`select * from stemma_pull_requests where 1=1`;
				const baseRepositoryRid = url.searchParams.get("baseRepositoryRid");
				const baseBranchName = url.searchParams.get("baseBranchName");
				const status = url.searchParams.get("status");
				if (baseRepositoryRid) query = pg`${query} and base_repository_rid = ${baseRepositoryRid}`;
				if (baseBranchName) query = pg`${query} and base_branch_name = ${baseBranchName}`;
				if (status) query = pg`${query} and status = ${status}`;
				return json(await Promise.all((await readable(await query)).map(viewOf)));
			}

			const m = /^\/pulls\/([^/]+)$/.exec(rest);
			if (m) {
				const rid = decodeURIComponent(m[1]);
				const row = await one(rid);
				return row ? json(await viewOf(row)) : notFound(rid);
			}

			const recordMatch = /^\/pulls\/([^/]+)\/record(?:\/(all))?$/.exec(rest);
			if (recordMatch) {
				const rid = decodeURIComponent(recordMatch[1]);
				const row = await one(rid);
				if (!row) return notFound(rid);
				const records = await recordsOf(row);
				if (recordMatch[2]) return json(records);
				const versionId = url.searchParams.get("versionId");
				return json((versionId ? records.find((record) => record.versionId === versionId) : records.at(-1)) ?? records.at(-1));
			}

			const mergeInfoMatch = /^\/pulls\/([^/]+)\/merge\/info$/.exec(rest);
			if (mergeInfoMatch) {
				const rid = decodeURIComponent(mergeInfoMatch[1]);
				const row = await one(rid);
				return row ? json(await mergeInfoOf(row, url.searchParams.get("ignoreApprovalRequirements") === "true")) : notFound(rid);
			}

			const approvalMatch = /^\/pulls\/([^/]+)\/(v2-)?approval$/.exec(rest);
			if (approvalMatch) {
				const rid = decodeURIComponent(approvalMatch[1]);
				const row = await one(rid);
				if (!row) return notFound(rid);
				const approvals = await approvalsOf(rid);
				const approved = approvals.some((approval) => approval.reviewStatus === "APPROVED") && !approvals.some((approval) => approval.reviewStatus === "REJECTED");
				const status = approvals.some((approval) => approval.reviewStatus === "REJECTED") ? "REJECTED" : approved ? "APPROVED" : "PENDING";
				if (approvalMatch[2]) return json({ type: "v2", v2: { approved, status, reviews: approvals } });
				return json({ status, approvals, ...(await policyApprovalOf(row, approvals)) });
			}
		}

		if (method === "POST") {
			if (rest === "/pulls") {
				const pr = await body();
				const refused = await guardCreate(pr);
				if (refused) return refused;
				return json(await createOne(pr));
			}

			if (rest === "/pulls/v2") {
				const prQuery = await body();
				let query = pg`select * from stemma_pull_requests where 1=1`;
				if (prQuery.status) query = pg`${query} and status = ${prQuery.status}`;
				if (prQuery.baseRepositoryRid) query = pg`${query} and base_repository_rid = ${prQuery.baseRepositoryRid}`;
				if (prQuery.baseBranchName) query = pg`${query} and base_branch_name = ${prQuery.baseBranchName}`;
				if (prQuery.headRepositoryRid) query = pg`${query} and head_repository_rid = ${prQuery.headRepositoryRid}`;
				if (prQuery.headCommitish) query = pg`${query} and head_commitish = ${prQuery.headCommitish}`;
				if (prQuery.search) query = pg`${query} and title ilike ${`%${prQuery.search}%`}`;
				const offset = Math.max(0, Number(url.searchParams.get("pageOffset") ?? prQuery.pageOffset) || 0);
				const size = Math.min(1000, Math.max(1, Number(url.searchParams.get("pageSize") ?? prQuery.pageSize) || 100));
				const rows = await readable(await pg`${query} order by updated_at desc, rid`);
				const page = rows.slice(offset, offset + size + 1);
				return json({ values: await Promise.all(page.slice(0, size).map(viewOf)), nextPageToken: page.length > size ? String(offset + size) : null });
			}

			if (rest === "/pulls/batch") {
				const rids = ridsOf(await body());
				const rows = rids.length ? await readable(await pg`select * from stemma_pull_requests where rid in ${pg(rids)}`) : [];
				return json(Object.fromEntries(await Promise.all(rows.map(async (row) => [row.rid, await viewOf(row)]))));
			}

			if (rest === "/pulls/branch/pull-requests/batch") {
				const request = await body();
				const rows = await readable(await pg`select * from stemma_pull_requests where base_repository_rid = ${request.repositoryRid} and status = ${request.status ?? "OPEN"} order by updated_at desc`);
				return json(Object.fromEntries(await Promise.all((request.branches ?? []).map(async (branch: string) => [branch, await Promise.all(rows.filter((row) => row.head_commitish === branch || row.head_commitish === `refs/heads/${branch}`).slice(0, request.count ?? 100).map(viewOf))]))));
			}

			if (rest === "/pulls/v2/merge/batch") {
				const merged: Record<string, unknown> = {};
				for (const item of itemsOf(await body())) {
					const rid = typeof item === "string" ? item : item.pullRequestRid ?? item.rid;
					const outcome = await mergeOne(rid);
					if (outcome.pr) merged[rid] = outcome.pr;
				}
				return json(merged);
			}

			const mergeMatch = /^\/pulls\/(?:v2\/)?([^/]+)\/merge$/.exec(rest);
			if (mergeMatch) {
				const outcome = await mergeOne(decodeURIComponent(mergeMatch[1]));
				return outcome.error ?? json(outcome.pr);
			}

			const retrigger = /^\/pulls\/([^/]+)\/retrigger-checks$/.exec(rest);
			if (retrigger) {
				const rid = decodeURIComponent(retrigger[1]);
				const row = await one(rid);
				if (!row) return notFound(rid);
				await assertAccess(row.base_repository_rid, WRITE);
				await assertAccess(row.head_repository_rid, READ);
				const target = new URL("http://localhost/jemma/api/builds");
				const request = { repositoryRid: row.head_repository_rid, ref: row.head_commitish, jobs: [{ name: "checks", type: "Checks" }] };
				const response = await jemma.handle({ path: target.pathname, url: target, method: "POST", req: new Request(target, { method: "POST" }), body: async () => request });
				if (!response?.ok) return response;
				const build = await response.json();
				return json(await snapshot(row, { checkBuildRid: build.build.rid }));
			}
		}

		if (method === "PUT") {
			if (rest === "/pulls/review/batch") {
				const results = [];
				for (const item of itemsOf(await body())) {
					const rid = item.pullRequestRid ?? item.rid;
					if (await visibleOne(rid)) results.push(await reviewOne(rid, item));
				}
				return json(results);
			}

			if (rest === "/pulls/update/batch") {
				const results = [];
				for (const item of itemsOf(await body())) {
					const rid = item.pullRequestRid ?? item.rid;
					const current = await visibleOne(rid);
					if (!current || !(await authorize(current.base_repository_rid, WRITE)).allowed) continue;
					const updated = await updateOne(rid, item);
					if (updated) results.push(updated);
				}
				return json(results);
			}

			if (rest === "/pulls/v2/approved-by-eligible-merger/batch") {
				const result: Record<string, boolean> = {};
				for (const rid of ridsOf(await body())) {
					const row = await visibleOne(rid);
					if (!row) continue;
					const approvals = await approvalsOf(rid);
					const eligible = row ? (await Promise.all(approvals.filter((approval) => approval.reviewStatus === "APPROVED").map(async (approval) => (await authorize(row.base_repository_rid, "compass:write-resource", { ...currentUser(), id: approval.userId })).allowed))).some(Boolean) : false;
					result[rid] = eligible && !approvals.some((approval) => approval.reviewStatus === "REJECTED");
				}
				return json(result);
			}

			const mReview = /^\/pulls\/([^/]+)\/review$/.exec(rest);
			if (mReview) {
				const rid = decodeURIComponent(mReview[1]);
				return (await one(rid)) ? json(await reviewOne(rid, await body())) : notFound(rid);
			}

			const mUpdate = /^\/pulls\/([^/]+)\/update$/.exec(rest);
			if (mUpdate) {
				const rid = decodeURIComponent(mUpdate[1]);
				const pr = await body();
				const current = await one(rid);
				if (!current) return notFound(rid);
				const updated = await updateOne(rid, pr);
				return updated ? json(updated) : conflict("Default:Conflict", { pullRequestRid: rid, message: "Merged pull requests cannot change status" });
			}

			if (rest === "/pulls") {
				const pr = await body();
				const refused = await guardCreate(pr);
				if (refused) return refused;
				const [existing] = await pg`select * from stemma_pull_requests where base_repository_rid = ${pr.baseRepositoryRid} and base_branch_name = ${pr.baseBranchName} and head_commitish = ${pr.headCommitish} and status = 'OPEN' limit 1`;
				return json({ pullRequest: existing ? await viewOf(existing) : await createOne(pr), wasPullRequestCreated: !existing });
			}
		}

		return handleBranchProtection({ path: rest, method, body });
	},
};

function transformLocation(row: any, repository: string | undefined, version: string | null | undefined) {
	const location = row.location;
	if (!repository || !version || !location || !row.metadata.pullRequestVersionId) return location;
	if (version === row.metadata.pullRequestVersionId) return location;
	const before = filesAt(repository, row.metadata.pullRequestVersionId).get(location.path);
	const after = filesAt(repository, version).get(location.path);
	if (before == null || after == null) return null;
	const line = Number(location.line);
	if (!Number.isInteger(line) || line < 1) return null;
	const text = before.split("\n")[line - 1];
	const candidates = after.split("\n").flatMap((value, index) => value === text ? [index + 1] : []);
	if (!candidates.length) return null;
	const shifted = candidates.reduce((best, value) => Math.abs(value - line) < Math.abs(best - line) ? value : best);
	return { ...location, line: shifted };
}

function commentRow(row: any) {
	return {
		...row.metadata,
		rid: row.rid,
		pullRequestRid: row.pull_request_rid,
		content: row.content,
		...(row.kind === "file" ? { location: row.location } : {}),
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
	};
}

function rowToCamel(row: any) {
	const createdAt = row.created_at.toISOString();
	const updatedAt = row.updated_at.toISOString();
	return {
		__typename: "StemmaPullRequest",
		rid: row.rid,
		baseRepositoryRid: row.base_repository_rid,
		baseBranchName: row.base_branch_name,
		headRepositoryRid: row.head_repository_rid,
		headCommitish: row.head_commitish,
		title: row.title,
		description: row.description,
		status: row.status,
		createdBy: row.created_by,
		author: row.created_by,
		authorUserId: [...principals, currentUser()].find((person) => person.username === row.created_by)?.id ?? null,
		mergeWhenReady: row.options.mergeWhenReady ?? false,
		deleteAfterMerge: row.options.deleteAfterMerge ?? false,
		createdAt,
		updatedAt,
		currentRecord: {
			__typename: "StemmaPullRequestRecord",
			rid: row.rid,
			status: row.status,
			title: row.title,
			description: row.description,
			groupReviewers: row.options.groupReviewers ?? [],
			merged: row.status === "MERGED",
			mergeStatus: row.status === "MERGED" ? "MERGED" : "MERGEABLE",
			createdAt,
			updatedAt,
			closeAttribution: row.status === "OPEN" ? null : { time: updatedAt },
		},
	};
}

export default svc;
