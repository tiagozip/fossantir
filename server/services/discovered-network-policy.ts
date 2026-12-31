import { kvGet } from "../db";
import { type Ctx, json, type Service } from "../router";

const handle = async ({ method, path }: Ctx) => {
	const match = /^\/(?:ai-fde|connectivity-config)\/api\/network-policies\/discovered\/([^/]+)$/.exec(path);
	if (method !== "GET" || !match) return undefined;
	const enrollmentRid = decodeURIComponent(match[1]);
	const policies = await kvGet<Record<string, Record<string, unknown>>>("network-egress-policies", "policies") ?? {};
	return json(Object.values(policies).filter((policy) => (policy.enrollmentRid ?? policy.enrollment) === enrollmentRid && policy.approvalState === "APPROVED" && policy.isRevoked !== true));
};

export const connectivityPolicyDiscovery = { name: "connectivity-policy-discovery", prefix: "/connectivity-config/api/network-policies/discovered", handle } satisfies Service;
export default { name: "discovered-network-policy", prefix: "/ai-fde/api/network-policies/discovered", handle } satisfies Service;
