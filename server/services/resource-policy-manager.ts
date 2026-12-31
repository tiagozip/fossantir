import { kvGet, kvSet } from "../db";
import { visibilityFor } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, me, org, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { usageAccountRid } from "./usage-aggregator";

const prefix = "/resource-policy-manager/api";
const queuePrefix = "ri.resource-policy-manager.main.resource-queue.";

const canAdminister = () => currentUser().isAdmin;

const adminOnly = () => conjureErrorResponse("PERMISSION_DENIED");

const queuePermissions = () => canAdminister() ? ["VIEW", "EDIT", "EDIT_ASSIGNMENTS"] : ["VIEW"];

const resourceFor = (rid: string): Resource | undefined => {
  if (rid.startsWith(queuePrefix)) return byRid(rid.slice(queuePrefix.length));
  return byRid(rid);
};

const queueOf = (resource: Resource) => ({
  rid: queuePrefix + resource.rid,
  displayName: resource.name,
  resourceRid: resource.rid,
  scope: {
    type: resource.type === "compass-project" ? "PROJECT" : "FOLDER",
    billingEntity: { enrollment: { rid: org.rid, name: org.name } },
  },
  createdBy: resource.createdBy,
  createdAt: resource.createdAt,
  updatedAt: resource.updatedAt,
});

const grantsFor = () => [
  {
    principal: { id: me.id, username: me.username, type: "user" },
    roleIds: ["owner"],
  },
];

const enrollmentRid = "ri.resource-policy-manager..resource-management-enrollment.fossantir";

const localUsageAccounts = new Map<string, ReturnType<typeof defaultUsageAccount>>();
const projectAssignments = new Map<string, string>();

const loadAccounts = async () => {
  const state = await kvGet<{ accounts: Array<[string, ReturnType<typeof defaultUsageAccount>]>; assignments: Array<[string, string]> }>("resource-policy-manager", "accounts");
  if (state) {
    localUsageAccounts.clear();
    projectAssignments.clear();
    for (const [rid, account] of state.accounts) localUsageAccounts.set(rid, account);
    for (const [rid, account] of state.assignments) projectAssignments.set(rid, account);
  }
};

const saveAccounts = () => kvSet("resource-policy-manager", "accounts", {
  accounts: [...localUsageAccounts], assignments: [...projectAssignments],
});

await loadAccounts();

type Enrollment = { rid: string; displayName: string; controlPanelEnrollmentRid?: string };
const enrollments = async () => {
  const stored = await kvGet<Enrollment[]>("resource-policy-manager", "enrollments");
  if (stored) return stored;
  const seeded = [{ rid: enrollmentRid, displayName: org.name, controlPanelEnrollmentRid: "ri.control-panel.main.enrollment.fossantir" }];
  await kvSet("resource-policy-manager", "enrollments", seeded);
  return seeded;
};
const enrollmentWithPermissions = (item: Enrollment) => ({
  resourceManagementEnrollment: item,
  permissions: canAdminister() ? ["VIEW_USAGE", "EDIT_USAGE"] : ["VIEW_USAGE"],
});

const defaultUsageAccount = () => ({
  rid: usageAccountRid,
  displayName: "Default",
  description: "All projects in the fossantir enrollment",
  enrollmentRid,
  isInternal: false,
});

const usageAccount = (rid = usageAccountRid) =>
  rid === usageAccountRid
    ? defaultUsageAccount()
    : localUsageAccounts.get(rid) ?? defaultUsageAccount();

const permissions = () => ({ canEdit: canAdminister(), canEditAssignments: canAdminister() });

const usageAccountWithPermissions = (rid = usageAccountRid) => ({
  usageAccount: usageAccount(rid),
  permissions: permissions(),
});

const usageAccountsWithPermissions = (requestedEnrollmentRid?: string) =>
  [
    usageAccountWithPermissions(),
    ...[...localUsageAccounts.keys()].map((rid) => usageAccountWithPermissions(rid)),
  ].filter(
    ({ usageAccount }) =>
      !requestedEnrollmentRid || usageAccount.enrollmentRid === requestedEnrollmentRid,
  );

const projectRids = () =>
  resources.filter((x) => x.type === "compass-project").map((x) => x.rid);

const visibleOnly = async (rids: string[]) => {
  const visible = await visibilityFor();
  return rids.filter((rid) => visible(rid));
};

const projectRidFrom = (value: unknown) => {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return [
    record.projectRid,
    record.resourceRid,
    record.rid,
    record.project?.toString(),
  ].find((v): v is string => typeof v === "string");
};

const arrayOfStrings = (value: unknown) => {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return arrayOfStrings(
    record.projectRids ??
      record.usageAccountRids ??
      record.enrollmentRids ??
      record.rids ??
      record.values,
  );
};

export const accountRidForProject = (projectRid: string) =>
  projectAssignments.get(projectRid) ?? usageAccountRid;

const accountForProject = (projectRid: string) => ({
  usageAccount: usageAccount(accountRidForProject(projectRid)),
  permissions: permissions(),
});

const projectsForAccount = (rid: string) => {
  if (rid === usageAccountRid)
    return projectRids().filter((projectRid) => accountRidForProject(projectRid) === rid);
  if (!localUsageAccounts.has(rid)) return undefined;
  return projectRids().filter((projectRid) => projectAssignments.get(projectRid) === rid);
};

const accountInput = (body: Record<string, unknown>) => {
  const rid =
    typeof body.rid === "string"
      ? body.rid
      : `ri.resource-policy-manager..usage-account.${crypto.randomUUID()}`;
  return {
    rid,
    displayName:
      typeof body.displayName === "string"
        ? body.displayName
        : typeof body.name === "string"
          ? body.name
          : "Usage account",
    description: typeof body.description === "string" ? body.description : "",
    enrollmentRid:
      typeof body.enrollmentRid === "string" ? body.enrollmentRid : enrollmentRid,
    isInternal: Boolean(body.isInternal),
  };
};

const usageAccountNotFound = (rid: string) =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: "Default:NotFound",
      errorInstanceId: crypto.randomUUID(),
      parameters: { rid },
    },
    { status: 404 },
  );

const usageAccountsV2 = async (
  rest: string,
  method: string,
  body: () => Promise<Record<string, unknown>>,
) => {
  if (!rest.startsWith("/usage-accounts/")) return undefined;
  const path = rest.slice("/usage-accounts".length);

  if (method === "GET" && path === "/v2/enabled")
    return json((await kvGet<{ enabled: boolean }>("resource-policy-manager", "usage-accounts-v2"))?.enabled ?? true);
  if (method === "GET" && path === "/enrollments")
    return json({ resourceManagementEnrollments: await enrollments() });
  if (method === "GET" && path === "/enrollments-with-permissions")
    return json({ resourceManagementEnrollments: (await enrollments()).map(enrollmentWithPermissions) });
  if (method === "POST" && path === "/enrollments-with-permissions-by-rids") {
    const rids = new Set(arrayOfStrings(await body()));
    return json({ resourceManagementEnrollments: (await enrollments()).filter((item) => rids.has(item.rid)).map(enrollmentWithPermissions) });
  }
  if (method === "GET" && path === "/v2")
    return json({ usageAccountsWithPermissions: usageAccountsWithPermissions() });
  if (method === "GET" && path === "/v2/enrollments-with-permissions") {
    const items = await enrollments();
    return json({
      resourceManagementEnrollments: items.map(enrollmentWithPermissions),
      resourceManagementEnrollmentsWithPermissions: items.map((item) => ({ resourceManagementEnrollment: item, permissions: { canView: true, canEdit: canAdminister() } })),
    });
  }

  if (method === "POST" && path === "/v2") {
    if (!canAdminister()) return adminOnly();
    const account = accountInput(await body());
    localUsageAccounts.set(account.rid, account);
    await saveAccounts();
    return json(usageAccountWithPermissions(account.rid));
  }

  if (method === "POST" && path === "/v2/visible/batch") {
    const request = await body();
    const rids = arrayOfStrings(request);
    return json({
      usageAccountsWithPermissionsByRid: Object.fromEntries(
        (rids.length ? rids : [usageAccountRid]).map((rid) => [
          rid,
          rid === usageAccountRid || localUsageAccounts.has(rid)
            ? usageAccountWithPermissions(rid)
            : undefined,
        ]),
      ),
    });
  }

  if (method === "POST" && path === "/v2/projects") {
    const request = await body();
    const projectRid = projectRidFrom(request);
    if (!projectRid) return json({ usageAccount: usageAccount(), permissions: permissions() });
    return json(accountForProject(projectRid));
  }

  if (method === "POST" && path === "/v2/projects/bulk") {
    const request = await body();
    const rids = arrayOfStrings(request);
    return json({
      usageAccountsByProjectRid: Object.fromEntries(
        rids.map((projectRid) => [projectRid, accountForProject(projectRid)]),
      ),
    });
  }

  if (method === "POST" && path === "/v2/assign") {
    if (!canAdminister()) return adminOnly();
    const request = await body();
    const projectRid = projectRidFrom(request);
    const rid =
      typeof request.usageAccountRid === "string" ? request.usageAccountRid : usageAccountRid;
    if (projectRid) projectAssignments.set(projectRid, rid);
    await saveAccounts();
    return json({});
  }

  if (method === "POST" && path === "/v2/assign/bulk") {
    if (!canAdminister()) return adminOnly();
    const request = await body();
    const rid =
      typeof request.usageAccountRid === "string" ? request.usageAccountRid : usageAccountRid;
    if (rid !== usageAccountRid && !localUsageAccounts.has(rid)) return usageAccountNotFound(rid);
    const rids = arrayOfStrings(request);
    const missing = rids.find((projectRid) => byRid(projectRid)?.type !== "compass-project");
    if (missing) return usageAccountNotFound(missing);
    for (const projectRid of rids) projectAssignments.set(projectRid, rid);
    await saveAccounts();
    return json({});
  }

  if (method === "POST" && path === "/v2/enrollments/bulk") {
    const request = await body();
    const rids = arrayOfStrings(request);
    return json({
      usageAccountsByEnrollmentRid: Object.fromEntries(
        (rids.length ? rids : [enrollmentRid]).map((rid) => [
          rid,
          { usageAccountsWithPermissions: usageAccountsWithPermissions(rid) },
        ]),
      ),
    });
  }

  if (method === "PUT" && path === "/v2/namespaces") {
    const request = await body();
    const rids = arrayOfStrings(request);
    const visible = await visibilityFor();
    return json({
      namespacesByUsageAccountRid: Object.fromEntries(
        (rids.length ? rids : [usageAccountRid]).map((rid) => [rid, (projectsForAccount(rid) ?? []).filter((projectRid) => visible(projectRid))]),
      ),
    });
  }

  if (method === "POST" && path === "/v2/can-be-deleted") {
    const request = await body();
    return json({
      canBeDeletedByUsageAccountRid: Object.fromEntries(
        arrayOfStrings(request).map((rid) => [
          rid,
          rid !== usageAccountRid && localUsageAccounts.has(rid) && !(projectsForAccount(rid) ?? []).length,
        ]),
      ),
    });
  }

  const byProject = path.match(/^\/v2\/project\/(.+)$/);
  if (method === "GET" && byProject)
    return json(accountForProject(decodeURIComponent(byProject[1])));

  const assigned = path.match(/^\/v2\/currently-assigned-projects\/(.+)$/);
  if (assigned) {
    const rid = decodeURIComponent(assigned[1]);
    const projectRidsForAccount = projectsForAccount(rid);
    if (!projectRidsForAccount) return usageAccountNotFound(rid);
    const assignedProjectRids = await visibleOnly(projectRidsForAccount);
    if (method === "GET") return json({ projectRids: assignedProjectRids });
    if (method === "POST") {
      const request = await body();
      const offset = Math.max(0, Number(request.pageToken) || 0);
      const pageSize = Math.max(1, Number(request.pageSize) || 50);
      return json({ values: assignedProjectRids.slice(offset, offset + pageSize), nextPageToken: offset + pageSize < assignedProjectRids.length ? String(offset + pageSize) : undefined });
    }
  }

  const edit = path.match(/^\/v2\/editUsageAccount\/(.+)$/);
  if (method === "PUT" && edit) {
    if (!canAdminister()) return adminOnly();
    const rid = decodeURIComponent(edit[1]);
    if (rid === usageAccountRid) return json(usageAccountWithPermissions());
    if (!localUsageAccounts.has(rid)) return usageAccountNotFound(rid);
    localUsageAccounts.set(
      rid,
      accountInput({ ...usageAccount(rid), ...(await body()), rid }),
    );
    await saveAccounts();
    return json(usageAccountWithPermissions(rid));
  }

  const accountPath = path.match(/^\/v2\/([^/]+)$/);
  if (accountPath) {
    const rid = decodeURIComponent(accountPath[1]);
    if (method === "GET")
      return json({ usageAccountsWithPermissions: usageAccountsWithPermissions(rid) });
    if (method === "PUT") {
      if (!canAdminister()) return adminOnly();
      if (rid !== usageAccountRid && !localUsageAccounts.has(rid)) return usageAccountNotFound(rid);
      if (rid !== usageAccountRid)
        localUsageAccounts.set(
          rid,
          accountInput({ ...usageAccount(rid), ...(await body()), rid }),
        );
      await saveAccounts();
      return json(usageAccountWithPermissions(rid));
    }
    if (method === "DELETE") {
      if (!canAdminister()) return adminOnly();
      if (rid === usageAccountRid) return usageAccountNotFound(rid);
      localUsageAccounts.delete(rid);
      for (const [projectRid, accountRid] of projectAssignments)
        if (accountRid === rid) projectAssignments.delete(projectRid);
      await saveAccounts();
      return json({});
    }
  }

  return undefined;
};

type StoredQueue = ReturnType<typeof queueOf> & { dynamicComputeGroup?: string; restricted?: boolean; deleted?: boolean };

const queueState = new Map<string, StoredQueue>();
const loadQueues = async () => {
  const stored = await kvGet<Array<[string, StoredQueue]>>("resource-policy-manager", "queues");
  if (stored) for (const [rid, queue] of stored) queueState.set(rid, queue);
};
const saveQueues = () => kvSet("resource-policy-manager", "queues", [...queueState]);
await loadQueues();

const queueInput = (nested: Record<string, unknown>): StoredQueue => {
  const rid = typeof nested.rid === "string" ? nested.rid : `${queuePrefix}${crypto.randomUUID()}`;
  return {
    rid,
    displayName: typeof nested.displayName === "string" ? nested.displayName : typeof nested.name === "string" ? nested.name : "Resource queue",
    resourceRid: typeof nested.resourceRid === "string" ? nested.resourceRid : rid,
    scope: nested.scope && typeof nested.scope === "object" ? nested.scope as ReturnType<typeof queueOf>["scope"] : { type: "ENROLLMENT", billingEntity: { enrollment: { rid: enrollmentRid, name: org.name } } },
    createdBy: me.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(typeof nested.dynamicComputeGroup === "string" ? { dynamicComputeGroup: nested.dynamicComputeGroup } : {}),
    ...(typeof nested.restricted === "boolean" ? { restricted: nested.restricted } : {}),
  };
};
const sameQueue = (queue: { rid: string }, rid: string) => queue.rid === rid || queue.rid === queuePrefix + rid;

const allQueues = async () => {
  const visible = await visibilityFor();
  return [
    ...resources.filter((resource) => visible(resource.rid)).map(queueOf),
    ...[...queueState.values()].filter((queue) => !queue.deleted && visible(queue.resourceRid)),
  ];
};
const queueWithPermissions = (queue: ReturnType<typeof queueOf>) => ({ resourceQueue: queue, permissions: queuePermissions(), roleGrants: grantsFor() });
const scopeRidOf = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return typeof record.enrollmentRid === "string" ? record.enrollmentRid : typeof record.projectRid === "string" ? record.projectRid : scopeRidOf(record.scope);
};
const requestedScopeRid = async (value: unknown) => {
  const rid = scopeRidOf(value);
  return (await enrollments()).find((item) => item.controlPanelEnrollmentRid === rid)?.rid ?? rid;
};
const queueMatchesScope = (queue: StoredQueue | ReturnType<typeof queueOf>, rid: string | undefined) => !rid || scopeRidOf(queue.scope) === rid || queue.scope.billingEntity?.enrollment?.rid === rid || queue.resourceRid === rid;

const notFound = (rid: string) =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: "Default:NotFound",
      errorInstanceId: crypto.randomUUID(),
      parameters: { rid },
    },
    { status: 404 },
  );

const svc: Service = {
  name: "resourcePolicyManager",
  prefix,
  handle: async ({ path, method, body }) => {
    const rest = path.slice(prefix.length);

    const accounts = await usageAccountsV2(rest, method, body);
    if (accounts) return accounts;

    if (method === "POST" && rest === "/resource-queues/all") {
      await body();
      return json(await allQueues());
    }

    if (method === "POST" && ["/resource-queues", "/resource-queues/with-permissions", "/resource-queues/create-and-assign-project"].includes(rest)) {
      if (!canAdminister()) return adminOnly();
      const input = await body();
      if (!input || typeof input !== "object" || Array.isArray(input)) return conjureErrorResponse("INVALID_ARGUMENT");
      const projectRid = typeof input.projectRid === "string" ? input.projectRid : undefined;
      if (rest === "/resource-queues/create-and-assign-project" && (!projectRid || byRid(projectRid)?.type !== "compass-project")) return notFound(projectRid ?? "");
      const nested = input.resourceQueue && typeof input.resourceQueue === "object" ? input.resourceQueue : input;
      const queue = queueInput({ ...nested, ...(projectRid ? { resourceRid: projectRid } : {}) });
      if (queueState.has(queue.rid) || (queue.rid.startsWith(queuePrefix) && resourceFor(queue.rid))) return conjureErrorResponse("CONFLICT", "Default:Conflict", { rid: queue.rid });
      queueState.set(queue.rid, queue);
      await saveQueues();
      return json(rest === "/resource-queues" ? queue : queueWithPermissions(queue));
    }

    if (method === "POST" && rest === "/resource-queues/update") {
      if (!canAdminister()) return adminOnly();
      const input = await body();
      if (!input || typeof input !== "object" || Array.isArray(input)) return conjureErrorResponse("INVALID_ARGUMENT");
      const nested = input.resourceQueue && typeof input.resourceQueue === "object" ? input.resourceQueue : input;
      const rid = String(nested.rid ?? "");
      const existing = queueState.get(rid);
      if (!existing || existing.deleted) return notFound(rid);
      const update = queueInput({ ...existing, ...nested });
      const queue = { ...existing, ...update, createdAt: existing.createdAt, updatedAt: new Date().toISOString() };
      queueState.set(queue.rid, queue);
      await saveQueues();
      return json(queue);
    }

    if (method === "DELETE" && rest === "/resource-queues") {
      if (!canAdminister()) return adminOnly();
      const input = await body();
      const rid = typeof input === "string" ? input : typeof input?.rid === "string" ? input.rid : typeof input?.resourceQueueRid === "string" ? input.resourceQueueRid : "";
      const queue = queueState.get(rid);
      if (!queue || queue.deleted) return notFound(rid);
      queueState.set(rid, { ...queue, deleted: true, updatedAt: new Date().toISOString() });
      await saveQueues();
      return json({ deletedRid: rid });
    }

    if (method === "POST" && ["/resource-queues/scope", "/resource-queues/scope/v2", "/resource-queues/scope/v2/dynamic", "/resource-queues/restricted"].includes(rest)) {
      const input = await body();
      const scopeRid = await requestedScopeRid(input);
      const queues = (await allQueues()).filter((queue) => queueMatchesScope(queue, scopeRid) && (rest !== "/resource-queues/restricted" || ("restricted" in queue && queue.restricted)));
      if (rest === "/resource-queues/scope") return json(queues);
      if (rest === "/resource-queues/scope/v2/dynamic") return json(queues.map((queue) => ({ ...queueWithPermissions(queue), dynamicComputeGroup: "dynamicComputeGroup" in queue ? queue.dynamicComputeGroup ?? null : null })));
      return json(queues.map(queueWithPermissions));
    }

    if (method === "POST" && rest === "/resource-queues/scopes/bulk") {
      const input = await body();
      const scopes = Array.isArray(input?.scopes) ? input.scopes : Array.isArray(input) ? input : [];
      const queues = await allQueues();
      return json({ resourceQueuesByScope: Object.fromEntries(await Promise.all(scopes.map(async (scope) => {
        const scopeRid = await requestedScopeRid(scope) ?? String(scope);
        return [scopeRidOf(scope) ?? String(scope), queues.filter((queue) => queueMatchesScope(queue, scopeRid)).map(queueWithPermissions)];
      }))) });
    }

    if (method === "POST" && rest === "/resource-queues/longLivedComputeFeatureGate") {
      const input = await body();
      const queue = (await allQueues()).find((item) => item.rid === (typeof input === "string" ? input : input?.rid ?? input?.resourceQueueRid));
      return json(Boolean(queue && "dynamicComputeGroup" in queue && queue.dynamicComputeGroup));
    }

    const dynamic = rest.match(/^\/resource-queues\/dynamic\/(.+)$/);
    if (method === "GET" && dynamic) {
      const rid = decodeURIComponent(dynamic[1]);
      const queue = (await allQueues()).find((item) => sameQueue(item, rid));
      if (!queue) return notFound(rid);
      return json({ ...queueWithPermissions(queue), dynamicComputeGroup: "dynamicComputeGroup" in queue ? queue.dynamicComputeGroup ?? null : null });
    }

    const withPermissions = rest.match(
      /^\/resource-queues\/with-permissions?\/(.+)$/,
    );
    if (method === "GET" && withPermissions) {
      const rid = decodeURIComponent(withPermissions[1]);
      const queue = (await allQueues()).find((item) => sameQueue(item, rid));
      if (!queue) return notFound(rid);
      return json(queueWithPermissions(queue));
    }

    const single = rest.match(/^\/resource-queues\/(?:not-deleted\/)?(.+)$/);
    if (method === "GET" && single) {
      const rid = decodeURIComponent(single[1]);
      const queue = (await allQueues()).find((item) => sameQueue(item, rid));
      if (!queue) return notFound(rid);
      return json(queue);
    }

    return undefined;
  },
};

export default svc;
