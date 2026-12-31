import { kvGet, kvSet } from "../db";
import { hasCurrentOrganizationRole } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

type Policy = Record<string, unknown> & {
  rid: string;
  approvalState?: string;
  permissions?: unknown;
  groupRids?: string[];
  enrollmentRid?: string;
};
type State = {
  policies: Record<string, Policy>;
  groups: Record<string, string[]>;
  securityGroups: Record<string, unknown>;
};
const empty = (): State => ({ policies: {}, groups: {}, securityGroups: {} });
const load = async (): Promise<State> => ({
  ...((await kvGet<State>("network-policy", "state")) ?? empty()),
  policies:
    (await kvGet<Record<string, Policy>>(
      "network-egress-policies",
      "policies",
    )) ?? {},
});
const save = async (state: State) => {
  await kvSet("network-egress-policies", "policies", state.policies);
  await kvSet("network-policy", "state", {
    groups: state.groups,
    securityGroups: state.securityGroups,
  });
};
const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
const ids = (value: unknown): string[] => {
  const v = Array.isArray(value)
    ? value
    : (record(value).policyRids ??
      record(value).networkPolicyRids ??
      record(value).rids ??
      record(value).policies ??
      []);
  return Array.isArray(v)
    ? v
        .map((item) => (typeof item === "string" ? item : record(item).rid))
        .filter((id): id is string => typeof id === "string")
    : [];
};
const error = () =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: "NetworkPolicyService:PolicyNotFound",
    },
    404,
  );
const denied = () =>
  json(
    {
      errorCode: "PERMISSION_DENIED",
      errorName: "Default:PermissionDenied",
    },
    403,
  );
const administers = () => hasCurrentOrganizationRole("organization-administrator");
const policyFor = (state: State, rid: string) => state.policies[rid];
const create = (
  state: State,
  value: unknown,
  overrides: Record<string, unknown> = {},
) => {
  const input = record(value);
  const rid = `ri.connectivity-config.main.network-policy.${crypto.randomUUID()}`;
  const policy: Policy = {
    ...input,
    ...overrides,
    rid,
    approvalState:
      (overrides.approvalState as string) ?? input.approvalState ?? "APPROVED",
    permissions: input.permissions ?? {},
    groupRids: input.groupRids ?? [],
    enrollment: input.enrollment ?? input.enrollmentRid ?? "",
    enrollmentRid: input.enrollmentRid ?? input.enrollment ?? "",
    description: input.description ?? "",
    network: input.network ?? { type: "direct", direct: {} },
    projectRids: input.projectRids ?? [],
    isRevoked: false,
    createdAt: new Date().toISOString(),
  };
  state.policies[rid] = policy;
  return policy;
};
const prefix = "/ai-fde/api/network-policies";
export const handleNetworkPolicy = async (
  ctx: Ctx,
): Promise<Response | undefined> => {
  const rest = ctx.path.replace(/^\/(?:ai-fde|connectivity-config)\/api/, "");
  if (!rest.startsWith("/network-policies")) return undefined;
  const { method, url } = ctx;
  const input = method === "GET" || method === "DELETE" ? {} : await ctx.body();
  const data = record(input);
  const state = await load();
  if (rest === "/network-policies" || rest === "/network-policies-untyped") {
    if (method !== "POST") return undefined;
    if (!administers()) return denied();
    const policy = create(
      state,
      input,
      rest.endsWith("-untyped") ? { untyped: true } : {},
    );
    await save(state);
    return json(policy);
  }
  if (rest === "/network-policies/requests" && method === "POST") {
    const policy = create(state, input, { approvalState: "PENDING" });
    await save(state);
    return json(policy);
  }
  const request = rest.match(/^\/network-policies\/requests\/([^/]+)$/);
  if (request && method === "POST") {
    if (!administers()) return denied();
    const policy = policyFor(state, decodeURIComponent(request[1]));
    if (!policy) return error();
    Object.assign(policy, data, { approvalState: "PENDING" });
    await save(state);
    return json(policy);
  }
  if (rest === "/network-policies/global" && method === "POST")
    return json(
      Object.values(state.policies).filter(
        (p) =>
          (!data.enrollmentRid && !data.enrollment) ||
          (p.enrollmentRid ?? p.enrollment) ===
            (data.enrollmentRid ?? data.enrollment),
      ),
    );
  if (rest === "/network-policies/batch" && method === "POST")
    return json(
      Object.fromEntries(
        ids(input)
          .filter((rid) => policyFor(state, rid))
          .map((rid) => [rid, policyFor(state, rid)]),
      ),
    );
  if (rest === "/network-policies/resources" && method === "POST") {
    const resources = ids(input).concat(
      Array.isArray(data.resourceRids) ? data.resourceRids : [],
    );
    return json(
      Object.values(state.policies).filter((p) =>
        resources.some(
          (rid) =>
            (p.resourceRids as string[] | undefined)?.includes(rid) ||
            p.resourceRid === rid,
        ),
      ),
    );
  }
  if (rest === "/network-policies/batch/requests" && method === "POST")
    return json(
      Object.fromEntries(
        ids(input)
          .filter((rid) => state.policies[rid]?.approvalState === "PENDING")
          .map((rid) => [rid, state.policies[rid]]),
      ),
    );
  if (
    (rest === "/network-policies/batch/permissions" && method === "POST") ||
    (rest === "/network-policies/batch/permissions/v2" && method === "PUT")
  )
    return json(
      Object.fromEntries(
        ids(input)
          .filter((rid) => state.policies[rid])
          .map((rid) => [rid, state.policies[rid].permissions]),
      ),
    );
  if (rest === "/network-policies/buckets" && method === "POST") {
    const buckets = Array.isArray(data.buckets)
      ? data.buckets
      : Array.isArray(data.bucketNames)
        ? data.bucketNames
        : [];
    const policies: Policy[] = [];
    for (const item of buckets) {
      const bucket =
        typeof item === "string"
          ? item
          : String(record(item).bucketName ?? record(item).name ?? "");
      const found = Object.values(state.policies).find(
        (p) =>
          p.bucketName === bucket &&
          p.enrollmentRid === (data.enrollmentRid ?? data.enrollment ?? ""),
      );
      if (found) {
        policies.push(found);
        continue;
      }
      if (!administers()) return denied();
      policies.push(
        create(state, {
          bucketName: bucket,
          enrollmentRid: data.enrollmentRid ?? data.enrollment,
          address: { address: `${bucket}.s3.amazonaws.com` },
          network: { type: "bucketEndpoint" },
        }),
      );
    }
    await save(state);
    return json(policies);
  }
  if (
    rest === "/network-policies/buckets/egress-security-group" &&
    method === "POST"
  ) {
    if (!administers()) return denied();
    const key = JSON.stringify(input);
    const group = state.securityGroups[key] ?? {
      rid: `ri.connectivity-config.main.egress-security-group.${crypto.randomUUID()}`,
      ...data,
    };
    state.securityGroups[key] = group;
    await save(state);
    return json(group);
  }
  if (
    (rest === "/network-policies/sync/groups" ||
      rest === "/network-policies/add/groups") &&
    method === "PUT"
  ) {
    if (!administers()) return denied();
    const groups = Array.isArray(input)
      ? input
      : (data.groups ?? data.egressSecurityGroups ?? []);
    if (rest === "/network-policies/sync/groups") state.securityGroups = {};
    for (const raw of groups) {
      const group = record(raw);
      if (typeof group.rid === "string")
        state.securityGroups[group.rid] = group;
    }
    await save(state);
    return json(Object.values(state.securityGroups));
  }
  if (rest === "/network-policies/migrate" && method === "POST") {
    if (!administers()) return denied();
    const policy = policyFor(state, data.rid ?? data.policyRid);
    if (!policy) return error();
    Object.assign(policy, data, { migrated: true });
    await save(state);
    return json(policy);
  }
  if (
    rest === "/network-policies/internal-bucket-egress-routes" &&
    method === "GET"
  )
    return json(
      Object.values(state.policies)
        .filter((p) => p.bucketName)
        .map((p) => ({
          rid: p.rid,
          address: p.address,
          bucketName: p.bucketName,
        })),
    );
  if (
    rest === "/network-policies/egress-routes-and-groups/v3/resolve" &&
    method === "POST"
  ) {
    const rids = ids(input);
    return json({
      routes: rids
        .filter((rid) => state.policies[rid])
        .map((rid) => state.policies[rid]),
      groups: Object.values(state.securityGroups),
    });
  }
  if (
    /^\/network-policies\/egress-routes-and-groups(?:\/v[23])?$/.test(rest) &&
    method === "GET"
  )
    return json({
      routes: Object.values(state.policies)
        .filter(
          (p) =>
            p.approvalState === "APPROVED" &&
            (!url.searchParams.has("secondary") ||
              url.searchParams.get("secondary") === "true" ||
              !p.secondary),
        )
        .map((p) => ({ rid: p.rid, address: p.address, network: p.network })),
      groups: Object.values(state.securityGroups),
    });
  const enrollment = rest.match(
    /^\/network-policies\/(?:enrollment|public-egress-cidrs)\/([^/]+)$/,
  );
  if (enrollment && method === "GET") {
    const policies = Object.values(state.policies).filter(
      (p) =>
        (p.enrollmentRid ?? p.enrollment) === decodeURIComponent(enrollment[1]),
    );
    return json(
      rest.includes("public-egress-cidrs")
        ? policies
            .map((p) => record(p.address).cidr ?? record(p.address).address)
            .filter(
              (address): address is string =>
                typeof address === "string" && address.includes("/"),
            )
        : policies,
    );
  }
  const group = rest.match(/^\/network-policies\/group\/([^/]+)$/);
  if (group) {
    const rid = decodeURIComponent(group[1]);
    if (method === "GET")
      return json(
        (state.groups[rid] ?? [])
          .map((id) => state.policies[id])
          .filter(Boolean),
      );
    if (method === "POST") {
      if (!administers()) return denied();
      state.groups[rid] = [
        ...new Set([...(state.groups[rid] ?? []), ...ids(input)]),
      ];
      await save(state);
      return json(
        state.groups[rid].map((id) => state.policies[id]).filter(Boolean),
      );
    }
    if (method === "DELETE") {
      if (!administers()) return denied();
      delete state.groups[rid];
      await save(state);
      return json(null);
    }
  }
  const item = rest.match(
    /^\/network-policies(-untyped)?\/([^/]+?)(?:\/(disapprove|permissions))?$/,
  );
  if (!item) return undefined;
  const rid = decodeURIComponent(item[2]);
  const policy = state.policies[rid];
  if (!policy) return error();
  if (method === "DELETE" && !item[3]) {
    if (!administers()) return denied();
    delete state.policies[rid];
    for (const [key, rids] of Object.entries(state.groups))
      state.groups[key] = rids.filter((id) => id !== rid);
    await save(state);
    return json(null);
  }
  if (method === "POST" && item[3] === "disapprove") {
    if (!administers()) return denied();
    policy.approvalState = "DISAPPROVED";
    await save(state);
    return json(policy);
  }
  if (method === "PUT" && item[3] === "permissions") {
    if (!administers()) return denied();
    policy.permissions = data.permissions ?? input;
    await save(state);
    return json(policy.permissions);
  }
  if (method === "POST" && !item[3]) {
    if (!administers()) return denied();
    Object.assign(policy, data, { rid });
    await save(state);
    return json(policy);
  }
  return undefined;
};
export default {
  name: "network-policy",
  prefix,
  handle: handleNetworkPolicy,
} satisfies Service;
