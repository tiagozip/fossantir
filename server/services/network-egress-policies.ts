import { kvGet, kvSet } from "../db";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { createPersistedTask, disapproveAndCloseTask, registerTaskHandler, taskOf } from "./approvals";
import { resolvePrincipal } from "../lib/authz";
import { enforcementEnabled, markingsHeldBy } from "../lib/markings-enforce";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

type Grant = { type?: string; user?: { id?: string }; group?: { id?: string } };
type Permissions = { viewerRoleGrants?: Grant[]; importerRoleGrants?: Grant[]; markings?: string[] };

type Policy = {
	rid: string;
	enrollment: string;
	enrollmentRid?: string;
	bucketName?: string;
	address: unknown;
	network: { type?: string; agent?: { agentIds?: string[] } } & Record<string, unknown>;
	description: string;
	transportProtocol: unknown;
	permissions: Permissions;
	createdBy?: string;
	isRevoked: boolean;
	approvalState: "APPROVED" | "PENDING" | "DISAPPROVED";
	approvalRequestRid?: string;
	projectRids: string[];
	createdAt: string;
};

const prefix = "/resource-policy-manager/api/network-egress-policies";
const taskType = "resource-policy-manager:networkPolicy";
const load = async () => {
	const policies = (await kvGet<Record<string, Policy>>("network-egress-policies", "policies")) ?? {};
	for (const policy of Object.values(policies)) {
		const task = policy.approvalState === "PENDING" && policy.approvalRequestRid ? taskOf(policy.approvalRequestRid) : undefined;
		if (task?.status === "DISAPPROVED_AND_CLOSED") policy.approvalState = "DISAPPROVED";
	}
	return policies;
};
const save = (policies: Record<string, Policy>) => kvSet("network-egress-policies", "policies", policies);
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const notFound = () => json({ errorCode: "NOT_FOUND", errorName: "NetworkEgressPolicyService:PolicyNotFound" }, 404);
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
const invalidDomain = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "ResourcePolicyManager:CannotCreateEgressPolicyWithInvalidDomainFormat" }, 400);
const administers = () => hasCurrentOrganizationRole("organization-administrator");
const domainPattern = /^(?:\*\.)?(?:[\p{L}\p{N}_](?:[\p{L}\p{N}_-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])$/u;
const hasInvalidDomain = (address: any) => address?.type === "dns" && address.dns !== undefined && !(typeof address.dns?.dnsName === "string" && domainPattern.test(address.dns.dnsName));

const accessForCurrentUser = async () => {
	const user = currentUser();
	const [principal, markings] = await Promise.all([resolvePrincipal(user.id), markingsHeldBy(user.id)]);
	const held = new Set(markings.map((marking) => marking.id));
	const admin = administers();
	const listed = (grants: Grant[] | undefined) => (Array.isArray(grants) ? grants : []).some((grant) =>
		grant?.type === "everyone" ||
		(grant?.type === "user" && grant.user?.id === user.id) ||
		(grant?.type === "group" && principal.groups.has(grant.group?.id ?? "")));
	const allowed = (policy: Policy | undefined, roles: (keyof Omit<Permissions, "markings">)[]) => {
		if (!policy || principal.disabled) return false;
		const permissions = policy.permissions ?? {};
		if (enforcementEnabled() && (permissions.markings ?? []).some((id) => !held.has(id))) return false;
		if (admin || (policy.createdBy === user.id && roles.includes("viewerRoleGrants"))) return true;
		if (!permissions.viewerRoleGrants && !permissions.importerRoleGrants) return true;
		return roles.some((role) => listed(permissions[role]));
	};
	return {
		canView: (policy: Policy | undefined) => allowed(policy, ["viewerRoleGrants", "importerRoleGrants"]),
		canImport: (policy: Policy | undefined) => allowed(policy, ["importerRoleGrants"]),
	};
};

const visiblePolicies = async () => {
	const { canView } = await accessForCurrentUser();
	return Object.fromEntries(Object.entries(await load()).filter(([, policy]) => canView(policy)));
};

const requestApproval = (policy: Policy, title?: unknown, description?: unknown) => createPersistedTask({
	taskType,
	title: typeof title === "string" ? title : "Network egress policy",
	description: typeof description === "string" ? description : policy.description,
	invokeWhenReady: true,
	request: { networkPolicy: policy.rid, enrollment: policy.enrollment },
}, currentUser().id);

registerTaskHandler(taskType, {
	invoke: async (task) => {
		const policies = await load();
		const policy = Object.values(policies).find((item) => item.approvalRequestRid === task.taskRid);
		if (policy?.approvalState !== "PENDING") return;
		policy.approvalState = "APPROVED";
		await save(policies);
	},
});

const ridsOf = (input: any): string[] | undefined => {
	const rids = Array.isArray(input) ? input : (input?.policyRids ?? input?.networkPolicyRids ?? input?.rids);
	return Array.isArray(rids) ? rids.filter((rid): rid is string => typeof rid === "string") : undefined;
};

const build = (input: any, approvalState: Policy["approvalState"]): Policy | undefined => {
	if (!input?.address || typeof input.enrollment !== "string") return undefined;
	return {
		rid: `ri.resource-policy-manager.main.network-policy.${crypto.randomUUID()}`,
		enrollment: input.enrollment,
		address: input.address,
		network: input.network ?? { type: "direct", direct: {} },
		description: String(input.description ?? ""),
		transportProtocol: input.transportProtocol ?? "TCP",
		permissions: input.permissions ?? {},
		createdBy: currentUser().id,
		isRevoked: false,
		approvalState,
		projectRids: Array.isArray(input.projectRids) ? input.projectRids : [],
		createdAt: new Date().toISOString(),
	};
};

const svc: Service = {
	name: "network-egress-policies",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const create = {
			"/create": "APPROVED",
			"/v2/create-pending-approval": "PENDING",
		}[rest] as Policy["approvalState"] | undefined;
		if (create && method === "POST") {
			if (create === "APPROVED" && !administers()) return denied();
			const input = await body();
			const policy = build(input, create);
			if (!policy || policy.enrollment !== enrollmentRid) return invalid();
			if (hasInvalidDomain(policy.address)) return invalidDomain();
			if (create !== "APPROVED") {
				const task = await requestApproval(policy, input.approvalRequestTitle, input.approvalRequestDescription);
				policy.approvalRequestRid = task.taskRid;
			}
			const policies = await load();
			policies[policy.rid] = policy;
			await save(policies);
			return json(policy);
		}
		if (rest === "/create-disapproved-policy-approval-request" && method === "POST") {
			const input = await body();
			const rid = input?.networkPolicyRid ?? input?.policyRid;
			if (typeof rid !== "string" || typeof input.approvalRequestTitle !== "string") return invalid();
			const policies = await load();
			const policy = policies[rid];
			const { canView } = await accessForCurrentUser();
			if (!policy || !canView(policy)) return notFound();
			if (policy.approvalState !== "DISAPPROVED" || policy.isRevoked) return invalid();
			const task = await requestApproval(policy, input.approvalRequestTitle, input.approvalRequestDescription);
			policy.approvalState = "PENDING";
			policy.approvalRequestRid = task.taskRid;
			await save(policies);
			return json({ rid: task.taskRid, networkPolicy: policy });
		}
		const disapprove = rest.match(/^\/disapprove\/([^/]+)$/);
		if (disapprove && method === "POST") {
			if (!administers()) return denied();
			const policies = await load();
			const policy = policies[decodeURIComponent(disapprove[1])];
			if (!policy) return notFound();
			policy.approvalState = "DISAPPROVED";
			await save(policies);
			const task = policy.approvalRequestRid ? taskOf(policy.approvalRequestRid) : undefined;
			if (task) await disapproveAndCloseTask(task);
			return json(null);
		}
		const canRequest = rest.match(/^\/can-create-network-policy-approval-requests\/([^/]+)$/);
		if (canRequest && method === "GET") {
			const settings = await kvGet<{ scopes?: Record<string, Record<string, { value?: boolean }>> }>("workspace-settings", "state");
			return json(canRequest[1] === enrollmentRid && settings?.scopes?.[`enrollment:${enrollmentRid}`]?.networkPolicyApprovalRequests?.value !== false);
		}
		if (rest === "/get-policy-approval-requests-batch" && method === "POST") {
			const rids = ridsOf(await body());
			if (!rids) return invalid();
			const policies = await visiblePolicies();
			return json(Object.fromEntries(rids.flatMap((rid) => {
				const taskRid = policies[rid]?.approvalRequestRid;
				const task = taskRid ? taskOf(taskRid) : undefined;
				return task ? [[rid, { approvalRequestRid: task.taskRid, status: policies[rid].approvalState === "DISAPPROVED" ? "DISAPPROVED_AND_CLOSED" : task.status }]] : [];
			})));
		}
		if (rest === "/can-administer-network" && method === "POST") {
			const input = await body();
			const resources = Array.isArray(input?.resources) ? input.resources : [];
			return json(resources.length > 0 && resources.every((rid: unknown) => typeof rid === "string" && Boolean(byRid(rid))) && hasCurrentOrganizationRole("organization-administrator"));
		}
		const configuration = rest.match(/^\/configuration-state\/([^/]+)$/);
		if (configuration && method === "GET") {
			const enrollment = decodeURIComponent(configuration[1]);
			const mine = Object.values(await load()).filter((policy) => policy.enrollment === enrollment);
			return json({ configured: mine.length > 0, policyCount: mine.length, pendingCount: mine.filter((policy) => policy.approvalState === "PENDING").length });
		}
		if (rest === "/check-access" && method === "POST") {
			const rids = ridsOf(await body());
			if (!rids) return invalid();
			const policies = await load();
			const { canView, canImport } = await accessForCurrentUser();
			return json(Object.fromEntries(rids.map((rid) => [rid, { canView: canView(policies[rid]), canImport: canImport(policies[rid]), canEdit: canView(policies[rid]) && administers() }])));
		}
		if (["/get-batch", "/v2/get-batch", "/v2/get-full-batch"].includes(rest) && method === "POST") {
			const rids = ridsOf(await body());
			if (!rids) return invalid();
			const policies = await visiblePolicies();
			return json(Object.fromEntries(rids.filter((rid) => policies[rid]).map((rid) => [rid, policies[rid]])));
		}
		if (rest === "/get-policies-for-agents" && method === "POST") {
			const input = await body();
			const agentIds: string[] = Array.isArray(input) ? input : (input?.agentIds ?? input?.agentRids ?? []);
			return json(Object.values(await visiblePolicies()).filter((policy) => !policy.isRevoked && policy.approvalState === "APPROVED" && policy.network.type === "agent" && (policy.network.agent?.agentIds ?? []).some((id) => agentIds.includes(id))));
		}
		if (rest === "/get-or-create-bucket-policies" && method === "POST") {
			if (!administers()) return denied();
			const input = await body();
			const buckets: string[] = input?.buckets ?? input?.bucketNames ?? [];
			if (input?.enrollment !== enrollmentRid || !Array.isArray(buckets) || buckets.some((bucket: unknown) => typeof bucket !== "string" || !bucket.trim())) return invalid();
			const policies = await load();
			const result: Policy[] = [];
			for (const bucket of buckets) {
				let policy = Object.values(policies).find((item) => (item.enrollmentRid ?? item.enrollment) === input.enrollment && !item.isRevoked && item.approvalState === "APPROVED" && (item.bucketName === bucket || (item.address as { bucket?: string })?.bucket === bucket));
				if (!policy) {
					policy = { ...build({ enrollment: input.enrollment, address: { type: "dns", dns: { dnsName: `${bucket}.s3.amazonaws.com`, port: 443 } }, network: { type: "bucketEndpoint", bucketEndpoint: {} }, description: `Bucket ${bucket}` }, "APPROVED") as Policy, enrollmentRid: input.enrollment, bucketName: bucket };
					policies[policy.rid] = policy;
				}
				result.push(policy);
			}
			await save(policies);
			return json(result);
		}
		const edits = ["/description", "/revocation", "/transport-protocol", "/update-permissions"];
		if (method === "POST" && edits.includes(rest)) {
			if (!administers()) return denied();
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
			if (rest === "/description" && typeof input.description !== "string") return invalid();
			if (rest === "/revocation" && typeof (input.isRevoked ?? input.revoked ?? true) !== "boolean") return invalid();
			if (rest === "/transport-protocol" && (input.transportProtocol == null || !["string", "object"].includes(typeof input.transportProtocol))) return invalid();
			if (rest === "/update-permissions" && (!input.permissions || typeof input.permissions !== "object" || Array.isArray(input.permissions))) return invalid();
			const policies = await load();
			const policy = policies[input.policyRid ?? input.networkPolicyRid ?? input.rid];
			if (!policy) return notFound();
			if (rest === "/description") policy.description = input.description;
			if (rest === "/revocation") policy.isRevoked = input.isRevoked ?? input.revoked ?? true;
			if (rest === "/transport-protocol") policy.transportProtocol = input.transportProtocol;
			if (rest === "/update-permissions") policy.permissions = input.permissions;
			await save(policies);
			return json(null);
		}
		const remove = rest.match(/^\/force-delete\/([^/]+)$/);
		if (remove && method === "DELETE") {
			if (!administers()) return denied();
			const policies = await load();
			const rid = decodeURIComponent(remove[1]);
			if (!policies[rid]) return notFound();
			delete policies[rid];
			await save(policies);
			return json(null);
		}
		const project = rest.match(/^\/(?:v2\/)?enrollment\/project\/([^/]+)$/);
		if (project && method === "POST") {
			const projectRid = decodeURIComponent(project[1]);
			const input = await body();
			return json(Object.values(await visiblePolicies()).filter((policy) => (input?.includeInactive || (!policy.isRevoked && policy.approvalState === "APPROVED")) && (!policy.projectRids?.length || policy.projectRids.includes(projectRid))));
		}
		const enrollmentRoute = rest.match(/^\/(?:v2\/)?enrollment\/([^/]+)$/);
		const globalRoute = rest.match(/^\/global\/enrollment\/([^/]+)$/);
		if ((enrollmentRoute && method === "POST") || (globalRoute && method === "GET")) {
			const enrollment = decodeURIComponent((enrollmentRoute ?? globalRoute)?.[1] ?? "");
			const input = method === "POST" ? await body() : {};
			return json(Object.values(await visiblePolicies()).filter((policy) => policy.enrollment === enrollment && (input?.includeInactive || (!policy.isRevoked && policy.approvalState === "APPROVED"))));
		}
		if (method === "GET" && (rest === "/egress-policies" || rest === "/rpm-egress-policies")) {
			const all = Object.values(await visiblePolicies()).filter((policy) => !policy.isRevoked && policy.approvalState === "APPROVED");
			return json(rest === "/egress-policies" ? all : all.filter((policy) => policy.network.type === "direct"));
		}
		return undefined;
	},
};
export default svc;
