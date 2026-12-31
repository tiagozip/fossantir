import { pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { markingsOf } from "../lib/markings-enforce";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/jemma/api/unmarking";
const missing = () => resourceNotFound("Stemma:RefNotFound");
const noContent = () => new Response(null, { status: 204 });
const ids = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((id) => typeof id === "string" && id.length > 0);
const modesFor = async (repositoryRid: string) => new Map<string, string>((await pg`select marking_id, mode from jemma_unmarking_modes where repository_rid = ${repositoryRid}`).map((row) => [row.marking_id, row.mode]));
const approvedByBranch = async (repositoryRid: string) => {
	const rows = await pg`select distinct p.base_branch_name, a.marking_id from stemma_pull_requests p join jemma_unmarking_approvals a on a.pull_request_rid = p.rid where p.base_repository_rid = ${repositoryRid} and p.status = 'MERGED' and a.approved order by p.base_branch_name, a.marking_id`;
	const branches = new Map<string, string[]>();
	for (const row of rows) branches.set(row.base_branch_name, [...(branches.get(row.base_branch_name) ?? []), row.marking_id]);
	return Object.fromEntries(branches);
};

type Decision = { markingId: string; approved?: boolean };
const isDecision = (item: Decision | null): item is Decision => !!item && typeof item.markingId === "string" && item.markingId.length > 0 && (item.approved === undefined || typeof item.approved === "boolean");

const svc: Service = {
	name: "unmarking-approvals",
	prefix,
	handle: async ({ path, method, body }) => {
		const [rid, action, modePath, ...extra] = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (!rid || extra.length) return undefined;
		if (method === "GET" && ((action && action !== "avenues") || modePath)) return undefined;
		if (method === "POST" && (modePath || (action && !["batch", "dismiss", "modes", "validate-desired-unmarkings"].includes(action)))) return undefined;
		if (method === "PUT" && (!action || modePath !== "mode")) return undefined;
		const pullRequest = method === "GET" && action === "avenues" || method === "POST" && (!action || action === "batch" || action === "dismiss");
		if (pullRequest && !modePath) {
			const [pr] = await pg`select base_repository_rid, status from stemma_pull_requests where rid = ${rid}`;
			if (!pr) return missing();
			await assertAccess(pr.base_repository_rid, method === "POST" ? WRITE : undefined);
			const markings = markingsOf(pr.base_repository_rid);
			if (method === "GET") {
				const modes = await modesFor(pr.base_repository_rid);
				const rows = await pg`select marking_id, approved, reviewer from jemma_unmarking_approvals where pull_request_rid = ${rid}`;
				const approvals = new Map(rows.map((row) => [row.marking_id, { approved: row.approved, reviewer: row.reviewer }]));
				return json({ avenues: markings.map((markingId) => ({ markingId, mode: modes.get(markingId) ?? "NEW_UNMARKINGS", approval: approvals.get(markingId) })) });
			}
			if (!currentUser().isAdmin) return permissionDenied();
			if (pr.status !== "OPEN") return invalidArgument("Default:InvalidArgument", { message: "Pull request is not open" });
			const raw = await body();
			const decisions = action === "batch" ? raw?.approvals ?? raw : [typeof raw === "string" ? { markingId: raw } : raw];
			if (!Array.isArray(decisions) || !decisions.every(isDecision) || decisions.some(({ markingId }) => !markings.includes(markingId))) return invalidArgument();
			await transaction(async () => {
				for (const { markingId, approved = true } of decisions as Decision[]) {
					if (action === "dismiss") await pg`delete from jemma_unmarking_approvals where pull_request_rid = ${rid} and marking_id = ${markingId}`;
					else await pg`insert into jemma_unmarking_approvals (pull_request_rid, marking_id, approved, reviewer) values (${rid}, ${markingId}, ${approved}, ${currentUser().id}) on conflict (pull_request_rid, marking_id) do update set approved = excluded.approved, reviewer = excluded.reviewer`;
				}
			});
			return noContent();
		}
		if (byRid(rid)?.type !== "code-repository") return missing();
		if (method === "GET" && !action) return json(await approvedByBranch(rid));
		if (method === "PUT" && modePath === "mode") {
			await assertAccess(rid, WRITE);
			if (!currentUser().isAdmin) return permissionDenied();
			const mode = await body();
			if (!["STRICT", "NEW_UNMARKINGS"].includes(mode) || !markingsOf(rid).includes(action)) return invalidArgument();
			await pg`insert into jemma_unmarking_modes (repository_rid, marking_id, mode) values (${rid}, ${action}, ${mode}) on conflict (repository_rid, marking_id) do update set mode = excluded.mode`;
			return noContent();
		}
		if (method === "POST" && action === "modes" && !modePath) {
			const requested = await body();
			if (!ids(requested)) return invalidArgument();
			const modes = await modesFor(rid);
			return json(Object.fromEntries(requested.map((id) => [id, modes.get(id) ?? "NEW_UNMARKINGS"])));
		}
		if (method === "POST" && action === "validate-desired-unmarkings" && !modePath) {
			const raw = await body();
			const desired = raw?.markingIds ?? raw;
			if (!ids(desired)) return invalidArgument();
			const known = markingsOf(rid);
			const approved = (await approvedByBranch(rid))[raw?.branchName ?? "master"] ?? [];
			const modes = await modesFor(rid);
			const invalidMarkingIds = [...new Set(desired.filter((id) => !known.includes(id) || !approved.includes(id) || modes.get(id) === "STRICT"))];
			return json({ valid: invalidMarkingIds.length === 0, invalidMarkingIds });
		}
		return undefined;
	},
};
export default svc;
