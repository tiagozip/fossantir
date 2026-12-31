import { commitToBranch, filesAt, settingsOf, defaultBranchOf } from "../lib/code-repo";
import { pg } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { byRid } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import interventions from "./interventions";

const prefix = "/repository-bootstrapper/api/upgrade";
const replacement = (text: string) => text.replace(/python([ =:>-]*)3\.9\b/gi, "python$13.11");
const needsUpgrade = (rid: string, branch: string) => [...filesAt(rid, branch).values()].some((text) => replacement(text) !== text);

const upgradePr = async (rid: string) => {
	const row = (await pg`select * from stemma_pull_requests where rid = ${rid}`)[0];
	if (!row) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
	await assertAccess(String(row.head_repository_rid), WRITE);
	if (row.status !== "OPEN") return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
	const branch = String(row.head_commitish).replace(/^refs\/heads\//, "");
	const files = filesAt(row.head_repository_rid, branch);
	let changed = false;
	for (const [path, text] of files) {
		const updated = replacement(text);
		if (updated === text) continue;
		files.set(path, updated);
		changed = true;
	}
	if (changed) await commitToBranch(row.head_repository_rid, branch, "Upgrade Python runtime to 3.11", files);
	await pg`update stemma_pull_requests set updated_at = now() where rid = ${rid}`;
	return undefined;
};

const delegate = (ctx: Ctx, path: string, input?: unknown) => interventions.handle({ ...ctx, path: `/interventions/api/upgrade${path}`, body: input === undefined ? ctx.body : async () => input });

export default {
	name: "repository-upgrades",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const repo = path.match(/^\/repos\/([^/]+)(.*)$/);
		if (repo) {
			const rid = decodeURIComponent(repo[1]);
			if (byRid(rid)?.type !== "code-repository") return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			const rest = repo[2];
			if (ctx.method === "GET" && rest === "/auto-upgrade-status") {
				const row = (await pg`select settings from code_repo_meta where repo_rid = ${rid}`)[0];
				return json({ enabled: Boolean(row?.settings?.autoUpgradeEnabled ?? settingsOf(rid).autoUpgradeEnabled) });
			}
			const need = rest.match(/^\/need-upgrade\/([^/]+)$/);
			if (ctx.method === "GET" && need) return json({ needsUpgrade: needsUpgrade(rid, decodeURIComponent(need[1])), repositoryRid: rid, branch: decodeURIComponent(need[1]) });
			const task = rest.match(/^\/tasks\/([^/]+)\/run$/);
			if (ctx.method === "POST" && (task || !rest)) {
				if (task && !["PYTHON_39_UPGRADE", "python-39-upgrade"].includes(decodeURIComponent(task[1]))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				if (!needsUpgrade(rid, defaultBranchOf(rid))) return json({ status: "INELIGIBLE", message: "No deprecated Python runtime found." });
				const result = await delegate(ctx, `/repos/${repo[1]}`, task ? { templateTokens: { interventionKey: "transforms-python:python-39-upgrade" } } : undefined);
				if (!result) return undefined;
				const input = await result.clone().json();
				if (input.pullRequest) await upgradePr(input.pullRequest);
				return result;
			}
		}
		const pr = path.match(/^\/pull-requests\/([^/]+)$/);
		if (ctx.method === "POST" && pr) {
			const error = await upgradePr(decodeURIComponent(pr[1]));
			if (error) return error;
		}
		return delegate(ctx, path);
	},
} satisfies Service;
