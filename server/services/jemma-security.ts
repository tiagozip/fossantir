import { kvGet } from "../db";
import {
	enforceableMode,
	isSecurityMode,
	projectOf,
	recentBranchSummaries,
	securityModeOf,
	securitySummary,
	setSecurityMode,
	shouldPromptToEnforce,
	violationsFor,
} from "../lib/code-security";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/jemma/api/security";

const fail = (status: number, errorCode: string, errorName: string) =>
	json({ errorCode, errorName }, { status });

export default {
	name: "jemmaSecurity",
	prefix,
	async handle({ path, method, url, body }) {
		const rest = path.slice(prefix.length);
		if (method === "GET" && rest === "/is-migration-started")
			return json(Object.keys((await kvGet<Record<string, string>>("jemma", "security-modes")) ?? {}).length > 0);
		const match = /^\/([^/]+)\/(.+)$/.exec(rest);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const repository = byRid(rid);
		if (repository?.type !== "code-repository")
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "Default:NotFound",
					parameters: { repositoryRid: rid },
				},
				{ status: 404 },
			);
		const tail = match[2];
		if (method === "PUT" && tail === "enforced-mode") {
			const mode = await body();
			if (!isSecurityMode(mode) || mode === "UNSET_MODE")
				return fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
			const user = currentUser();
			if (!user.isAdmin && repository.createdBy !== user.id)
				return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied");
			const violations = violationsFor(mode, securitySummary(rid, "HEAD"));
			if (violations.inputs.length || violations.outputs.length)
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "Default:Conflict",
						parameters: { inputs: violations.inputs, outputs: violations.outputs },
					},
					{ status: 409 },
				);
			await setSecurityMode(rid, mode);
			return new Response(null, { status: 204 });
		}
		if (method !== "GET") return undefined;
		if (tail === "mode") return json(securityModeOf(rid));
		if (tail === "should-prompt-to-enforce")
			return json(shouldPromptToEnforce(rid));
		if (tail === "recent-branches/summary")
			return json(recentBranchSummaries(rid));
		if (tail === "enforceable-mode-by-branch") {
			const requested = url.searchParams.getAll("branches");
			const branches = requested.length ? requested : ["HEAD"];
			return json(
				Object.fromEntries(
					branches.map((branch) => [
						branch,
						projectOf(rid)
							? enforceableMode(securitySummary(rid, branch))
							: "INSECURE_MODE",
					]),
				),
			);
		}
		if (tail.endsWith("/summary"))
			return json(
				securitySummary(rid, decodeURIComponent(tail.slice(0, -"/summary".length))),
			);
		return undefined;
	},
} satisfies Service;
