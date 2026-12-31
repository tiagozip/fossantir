import { kvGet, kvSet, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { createPolicy, deactivatePolicy, policiesOnResource, policyOf, savePolicies, updatePolicy } from "./_approval-policies";

const prefix = "/control-panel/api/custom-approval-policies";
const enrollmentPolicies = (enrollment: string) => policiesOnResource(enrollment).filter((policy) => policy.contextParam.param === "enrollmentRid");
const selfApproval = (settings: Record<string, boolean> | undefined, subtaskType: string) => settings?.[subtaskType] !== false;
const requirements = (value: Record<string, any>, contributorsCanApprove: boolean) => {
	const principal = value.principal && typeof value.principal === "object" ? value.principal : {};
	const minApprovals = principal.mode?.minApprovers?.minApprovals;
	const mode = typeof minApprovals === "number" ? { ...principal.mode, minApprovals: { minApprovals } } : principal.mode;
	return { ...value, principal: { ...principal, ...(mode ? { mode } : {}), contributorsCanApprove } };
};

export default {
	name: "custom-approval-policies",
	prefix,
	handle: async ({ path, method, body }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		const enrollment = parts[0] === "enrollment" ? parts[1] : parts[0];
		if (!enrollment) return undefined;
		const collection = parts.length === 1;
		const policyRoute = parts.length === 4 && parts[0] === "enrollment" && parts[2] === "policy";
		const selfRoute = parts.length === 3 && parts[0] === "enrollment" && ["get-self-approval-policies", "set-self-approval-policy"].includes(parts[2]);
		if (!(collection && ["GET", "POST"].includes(method)) && !(policyRoute && ["PUT", "DELETE"].includes(method)) && !(selfRoute && method === "PUT")) return undefined;
		const read = method === "GET" || parts[2] === "get-self-approval-policies";
		if (!read && !currentUser().isAdmin) return permissionDenied();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`custom-approval:${enrollment}`}))`;
			if (collection && method === "GET") return json(enrollmentPolicies(enrollment));
			const input = method === "DELETE" ? {} : await body();
			if (!input || typeof input !== "object") return invalidArgument();
			if (selfRoute) {
				const saved = (await kvGet<Record<string, boolean>>("approvals-self-policies", enrollment)) ?? {};
				if (read) {
					const requested = Array.isArray(input) ? input : input.subtaskTypes ?? Object.keys(saved);
					if (!Array.isArray(requested) || requested.some((value: unknown) => typeof value !== "string")) return invalidArgument();
					return json(Object.fromEntries(requested.map((type: string) => [type, { subtaskType: type, allowContributorsToSelfApprove: selfApproval(saved, type) }])));
				}
				if (typeof input.subtaskType !== "string" || !input.subtaskType || typeof input.allowContributorsToSelfApprove !== "boolean") return invalidArgument();
				await kvSet("approvals-self-policies", enrollment, { ...saved, [input.subtaskType]: input.allowContributorsToSelfApprove });
				for (const policy of enrollmentPolicies(enrollment).filter((entry) => entry.subtaskType === input.subtaskType)) {
					updatePolicy(policy.policyRid, { approvalRequirements: requirements(policy.approvalRequirements, input.allowContributorsToSelfApprove) });
				}
				await savePolicies();
				return new Response(null, { status: 204 });
			}
			if (collection) {
				if (typeof input.subtaskType !== "string" || !input.subtaskType || !input.approvalRequirements || typeof input.approvalRequirements !== "object" || Array.isArray(input.approvalRequirements)) return invalidArgument();
				const self = await kvGet<Record<string, boolean>>("approvals-self-policies", enrollment);
				const policy = createPolicy({ ...input, contextParam: { param: "enrollmentRid", values: [enrollment], includeDescendants: false }, approvalRequirements: requirements(input.approvalRequirements, selfApproval(self, input.subtaskType)) });
				await savePolicies();
				return json(policy);
			}
			const policy = policyOf(parts[3]);
			if (!policy?.active || policy.contextParam.param !== "enrollmentRid" || !policy.contextParam.values.includes(enrollment)) return resourceNotFound();
			if (method === "DELETE") {
				deactivatePolicy(policy.policyRid);
				await savePolicies();
				return new Response(null, { status: 204 });
			}
			if (!input.approvalRequirements || typeof input.approvalRequirements !== "object" || Array.isArray(input.approvalRequirements)) return invalidArgument();
			const self = await kvGet<Record<string, boolean>>("approvals-self-policies", enrollment);
			const updated = updatePolicy(policy.policyRid, { approvalRequirements: requirements(input.approvalRequirements, selfApproval(self, policy.subtaskType)) });
			await savePolicies();
			return json(updated);
		});
	},
} satisfies Service;
