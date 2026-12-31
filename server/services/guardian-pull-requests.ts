import { kvGet, kvSet, pg } from "../db";
import { authorize, WRITE } from "../lib/access";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/pull-request";
export type Authorization = { commit: string; userId: string; authorizedAt: string };
export const authorizationFor = (repositoryRid: string, pullRequestRid: string) => kvGet<Authorization>("guardian-authorizations", JSON.stringify([repositoryRid, pullRequestRid]));

export default {
	name: "guardian-pull-requests",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		const permission = /^\/([^/]+)\/has-authorize-permission$/.exec(rest);
		if (permission && method === "GET") {
			const rid = decodeURIComponent(permission[1]);
			return json(byRid(rid)?.type === "code-repository" && (await authorize(rid, WRITE)).allowed);
		}
		const match = /^\/([^/]+)\/([^/]+)\/(authorization-status|authorize)$/.exec(rest);
		if (!match) return undefined;
		const [, repository, pull, operation] = match;
		const repositoryRid = decodeURIComponent(repository);
		const pullRequestRid = decodeURIComponent(pull);
		if (operation === "authorization-status" && method === "GET") return json((await authorizationFor(repositoryRid, pullRequestRid)) ?? null);
		if (operation !== "authorize" || method !== "POST") return undefined;
		const request = await body();
		if (typeof request?.commit !== "string" || !request.commit) return invalidArgument("Default:InvalidArgument", { argument: "commit" });
		const [pullRequest] = await pg`select head_commitish from stemma_pull_requests where rid = ${pullRequestRid} and head_repository_rid = ${repositoryRid} and status = 'OPEN'`;
		if (!pullRequest) return resourceNotFound("Default:NotFound", { pullRequestRid });
		if (pullRequest.head_commitish !== request.commit) return conflict("Default:Conflict", { commit: request.commit });
		if (byRid(repositoryRid)?.type !== "code-repository") return resourceNotFound("Default:NotFound", { repositoryRid });
		const decision = await authorize(repositoryRid, WRITE);
		if (!decision.allowed) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const entry: Authorization = { commit: request.commit, userId: currentUser().id, authorizedAt: new Date().toISOString() };
		await kvSet("guardian-authorizations", JSON.stringify([repositoryRid, pullRequestRid]), entry);
		return json(entry);
	},
} satisfies Service;
