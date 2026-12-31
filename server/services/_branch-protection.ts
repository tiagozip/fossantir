import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { type Ctx, json } from "../router";
import { conflict, invalidArgument } from "../lib/conjure";
import { requireWrite } from "../lib/access";

const NS = "branch-protection";
type State = {
	resources: Record<string, boolean>;
	branches: Record<string, Record<string, unknown>>;
	projects: Record<string, { autoProtectNewResources: boolean; policy?: Record<string, unknown> }>;
};
const entries = (value: unknown): [string, unknown][] => Object.entries(value && typeof value === "object" && !Array.isArray(value) ? value : {});
const branchKey = (rid: string, branch: string) => `${rid}:${branch}`;

export const handleBranchProtection = async ({ path, method, body }: Pick<Ctx, "path" | "method" | "body">) => {
	if (!path.startsWith("/branch/protection/") && !/^\/repos\/(?:v2\/)?[^/]+\/(?:.+\/(?:protect|unprotect)|protect\/branches)$/.test(path) && path !== "/repos/protect/branches/batch") return undefined;
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${NS}))`;
		const state: State = (await kvGet<State>(NS, "state")) ?? { resources: {}, branches: {}, projects: {} };
		const save = () => kvSet(NS, "state", state);
		if (path === "/branch/protection/batch-get" && method === "PUT") {
			const input = (await body()) as { resourceRids?: string[]; requests?: Record<string, unknown> };
			const rids = input?.resourceRids ?? Object.keys(input?.requests ?? input ?? {});
			return json({ results: Object.fromEntries(rids.map((rid) => [rid, { status: state.resources[rid] ?? false }])), unprocessedResources: {} });
		}
		if (path === "/branch/protection/batch-set" && method === "POST") {
			const input = (await body()) as { requests?: Record<string, unknown> };
			const requests = input?.requests ?? input;
			await requireWrite(...entries(requests).map(([rid]) => rid));
			for (const [rid, value] of entries(requests)) state.resources[rid] = typeof value === "boolean" ? value : (value as { status?: boolean })?.status === true;
			await save();
			return json({ results: Object.fromEntries(entries(requests).map(([rid]) => [rid, { status: state.resources[rid] }])), unprocessedResources: {} });
		}
		if (path === "/branch/protection/project/batch" && method === "PUT") {
			const input = (await body()) as { projectRids?: string[]; projects?: Record<string, unknown> };
			const rids = input?.projectRids ?? Object.keys(input?.projects ?? input ?? {});
			return json({ projects: Object.fromEntries(rids.flatMap((rid) => state.projects[rid] ? [[rid, state.projects[rid]]] : [])), unprocessedProjects: {} });
		}
		if (path === "/branch/protection/project/batch" && method === "POST") {
			const input = (await body()) as { projects?: Record<string, { autoProtectNewResources?: boolean }> };
			await requireWrite(...entries(input?.projects ?? input).map(([rid]) => rid));
			for (const [rid, value] of entries(input?.projects ?? input)) state.projects[rid] = { ...state.projects[rid], autoProtectNewResources: (value as { autoProtectNewResources?: boolean }).autoProtectNewResources === true };
			await save();
			return json({ projects: Object.fromEntries(entries(input?.projects ?? input).map(([rid]) => [rid, state.projects[rid]])), unprocessedProjects: {} });
		}
		if ((path === "/branch/protection/project/policy" && method === "DELETE") || ((path === "/branch/protection/project/policy/create" || path === "/branch/protection/project/policy/update") && method === "POST")) {
			const input = (await body()) as { projectRid?: string; expectedPolicyVersion?: string; requirements?: Record<string, unknown> };
			const rid = input?.projectRid ?? "";
			if (!rid || (method === "POST" && !input.requirements)) return invalidArgument("BranchService:InvalidArgument", { field: "projectRid or requirements" });
			await requireWrite(rid);
			const previous = state.projects[rid] ?? { autoProtectNewResources: false };
			if (path.endsWith("/create") && previous.policy) return conflict("BranchService:PolicyAlreadyExists", { projectRid: rid });
			if (!path.endsWith("/create") && (!previous.policy || previous.policy.policyVersion !== input.expectedPolicyVersion)) return conflict("BranchService:PolicyVersionConflict", { projectRid: rid });
			if (method === "DELETE") delete previous.policy;
			else previous.policy = { requirements: input.requirements, policyVersion: crypto.randomUUID() };
			state.projects[rid] = previous;
			await save();
			return json(previous.policy ?? {});
		}
		const legacy = /^\/repos\/([^/]+)\/(.+)\/(protect|unprotect)$/.exec(path);
		const modern = /^\/repos\/v2\/([^/]+)\/(.+)\/protect$/.exec(path);
		if ((legacy || modern) && method === "POST") {
			const match = modern ?? legacy;
			if (!match) return undefined;
			await requireWrite(decodeURIComponent(match[1]));
			const key = branchKey(decodeURIComponent(match[1]), decodeURIComponent(match[2]));
			const unprotect = !modern && legacy?.[3] === "unprotect";
			if (unprotect) delete state.branches[key];
			else {
				const input = (await body()) as { protectedBranchOptions?: Record<string, unknown> };
				state.branches[key] = input?.protectedBranchOptions ?? {};
			}
			await save();
			return json({ protected: !unprotect });
		}
		if (path === "/repos/protect/branches/batch" && method === "POST") {
			const input = (await body()) as Record<string, unknown>;
			const requests = entries(input?.requests ?? input).filter(([, branches]) => Array.isArray(branches)) as [string, string[]][];
			return json(Object.fromEntries(requests.map(([rid, branches]) => [rid, branches.filter((branch) => state.branches[branchKey(rid, branch)])])));
		}
		const list = /^\/repos\/([^/]+)\/protect\/branches$/.exec(path);
		if (list && method === "GET") {
			const rid = decodeURIComponent(list[1]);
			return json(Object.entries(state.branches).filter(([key]) => key.startsWith(`${rid}:`)).map(([key, options]) => ({ name: key.slice(rid.length + 1), protectedBranchOptions: options })));
		}
		return undefined;
	});
};
