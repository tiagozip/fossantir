import { demoData, onDemoPurge } from "../lib/demo-data";
import { authorize, governedRid } from "../lib/access";
import { authenticate } from "../lib/auth";
import { can } from "../lib/authz";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import {
	accessFor,
	allowedPolicyNames,
	attachPolicy,
	callerContext,
	callerForUser,
	clearPolicies,
	clearPolicy,
	datasetGroupEnabled,
	datasetPolicies,
	datasetPolicyInfo as policyInfo,
	evaluatePolicy,
	groupEnabled,
	guardView,
	latestPolicyVersion,
	policies,
	policyRids,
	requiredFieldsOf,
	restrictedColumnsOf,
	saveDatasetPolicies,
	saveGroupEnabled,
	savePolicies,
	savePolicyRids,
	versionedPolicyOf,
	setUserFacts,
	type UserFacts,
	userFactsOf,
} from "../lib/rlp-eval";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import {
	byRid,
	isDataset,
	me,
	now,
	principals,
	resources,
	scheduleFlush,
	schemaOf,
	txnsOf,
	type Field,
	type Resource,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const ownerRole = "compass:manage";
const viewerRole = "compass:view";

const roleGrantsFor = (resource: Resource) => {
  const role = resource.createdBy === me.id ? ownerRole : viewerRole;
  return [
    {
      principal: { __typename: "User", id: me.id, username: me.username, displayName: me.displayName },
      roles: [{ id: role }],
      access: { satisfiesMandatoryControls: true },
    },
  ];
};

type RecordValue = Record<string, unknown>;
const prefix = "/row-level-policy-service/api";
const { map: namespaces, save: saveNamespaces } = await persistentMap<
	string,
	RecordValue
>("row-level-policy-service", "namespaces");
const { map: groups, save: saveGroups } = await persistentMap<
	string,
	RecordValue
>("row-level-policy-service", "groups");
const { map: restrictedViews, save: saveRestrictedViews } = await persistentMap<
	string,
	RecordValue
>("row-level-policy-service", "restricted-views");
export const seededRestrictedViewRid = "ri.gps.main.restricted-view.flights";
const seededDataset = byRid("ri.foundry.main.dataset.flights");
if (demoData() && seededDataset && !byRid(seededRestrictedViewRid)) {
	if (!restrictedViews.has(seededRestrictedViewRid)) {
		restrictedViews.set(seededRestrictedViewRid, {
			datasetRid: seededDataset.rid,
			branchId: "master",
			name: "flights restricted view",
			restrictedViewRid: seededRestrictedViewRid,
		});
		saveRestrictedViews();
	}
	const stamp = now();
	resources.push({
		rid: seededRestrictedViewRid,
		name: "flights restricted view",
		type: "restricted-view",
		parent: seededDataset.parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	scheduleFlush();
}
const missing = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `RowLevelPolicyService:${thing}NotFound`,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 404 },
	);
const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);
export const canChangePolicy = async (rid: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	if (!governedRid(rid)) return false;
	if (!(await authorize(rid, "compass:read-resource", user)).allowed) return false;
	return can(user.id, governedRid(rid) as string, "compass:change-resource-permission", true);
};
const fieldSchema = (field: Field) => ({
	name: field.name,
	type: field.type,
	nullable: field.nullable,
	customMetadata: {},
});

const backingDataset = (rid: string) => {
	if (isDataset(rid)) return rid;
	const stored = restrictedViews.get(rid);
	if (typeof stored?.datasetRid === "string") return stored.datasetRid;
	return "ri.foundry.main.dataset.flights";
};

const latestTransaction = (datasetRid: string) =>
	txnsOf(datasetRid)
		.filter((transaction) => transaction.status === "COMMITTED")
		.at(-1) ?? txnsOf(datasetRid).at(-1);

const restrictedMetadata = (rid: string) => {
	const datasetRid = backingDataset(rid);
	const transaction = latestTransaction(datasetRid);
	return {
		restrictedViewRid: rid,
		datasetRid,
		branchId: transaction?.branchId ?? "master",
		policyVersion: "latest",
		latestCommittedRestrictedViewTransaction: transaction?.rid ?? null,
		assumedMarkings: [],
		type: "DEFAULT",
		...(restrictedViews.get(rid) ?? {}),
	};
};

const restrictedSchema = (rid: string, transactionRid?: string | null) => {
	const metadata = restrictedMetadata(rid);
	const transaction = transactionRid
		? txnsOf(metadata.datasetRid).find((txn) => txn.rid === transactionRid)
		: latestTransaction(metadata.datasetRid);
	const schema = schemaOf(metadata.datasetRid, transaction?.branchId ?? metadata.branchId);
	return {
		customMetadata: {},
		fieldSchemaList: schema?.fields.map(fieldSchema) ?? [],
	};
};

const transactionMetadata = (rid: string, transactionRid?: string | null) => {
	const metadata = restrictedMetadata(rid);
	const transaction = transactionRid
		? txnsOf(metadata.datasetRid).find((txn) => txn.rid === transactionRid)
		: latestTransaction(metadata.datasetRid);
	return {
		restrictedViewRid: rid,
		restrictedViewTransactionRid: transaction?.rid ?? transactionRid ?? null,
		datasetRid: metadata.datasetRid,
		branchId: transaction?.branchId ?? metadata.branchId,
		createdAt: transaction?.startedAt ?? new Date().toISOString(),
		startTime: transaction?.startedAt ?? new Date().toISOString(),
		startUserId: me.id,
		finishTime: transaction?.closedAt ?? transaction?.startedAt ?? new Date().toISOString(),
		policyVersion: "latest",
		state: {
			type: "committed",
			committed: { branchId: transaction?.branchId ?? metadata.branchId },
		},
	};
};

const allowedPoliciesFor = (userId: string) => {
	const allowedPolicies = allowedPolicyNames(callerForUser(userId));
	return { allowedPolicies, values: allowedPolicies };
};

const viewMetadata = (datasetRid: string, userId = currentUser().id, branchId = "master") => {
	const datasetPolicyInfo = policyInfo(datasetRid);
	const caller = callerForUser(userId);
	const columns = schemaOf(datasetRid, branchId)?.fields.map((field) => field.name) ?? [];
	const restricted = new Set(restrictedColumnsOf(datasetRid, columns, caller));
	const allowedColumns = columns.filter((name) => !restricted.has(name));
	const rowsRestricted = accessFor([datasetRid], datasetRid, branchId, caller) !== undefined && Boolean(datasetPolicyInfo.policyColumn);
	return { datasetPolicyInfo, viewType: rowsRestricted || restricted.size ? "PARTIAL" : "FULL", allowedColumns };
};

const paged = <T>(ctx: Ctx, entries: [string, T][]) => {
	const start = Math.max(0, Number(ctx.url.searchParams.get("pageToken")) || 0);
	const size = Number(ctx.url.searchParams.get("limit")) || entries.length;
	const page = entries.slice(start, start + size);
	return { page, nextPageToken: start + size < entries.length ? String(start + size) : null };
};

const userView = (userId: string) => ({ userId, ...allowedPoliciesFor(userId), exempt: callerForUser(userId).bypass });

const policyRidFor = (name: string) => {
	const rid =
		policyRids.get(name) ??
		`ri.row-level-policy-service.main.policy.${crypto.randomUUID()}`;
	policyRids.set(name, rid);
	return rid;
};

const asList = (value: unknown): unknown[] => {
	if (Array.isArray(value)) return value;
	if (value && typeof value === "object") {
		const record = value as RecordValue;
		for (const key of ["values", "datasets", "datasetRids", "policies", "policyNames", "groups", "groupNames", "requests", "userId"]) {
			if (Array.isArray(record[key])) return record[key] as unknown[];
		}
	}
	return value === undefined || value === null ? [] : [value];
};

const asEntries = (value: unknown): [string, unknown][] => {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return Object.entries(value as RecordValue);
	}
	return [];
};

const policyAdmin = () =>
	currentUser().isAdmin || hasCurrentOrganizationRole("organization-data-governance-officer");

const denied = () => permissionDenied("RowLevelPolicyService:PermissionDenied");

const foreign = (...userIds: string[]) =>
	!policyAdmin() && userIds.some((userId) => userId && userId !== currentUser().id);

const MANAGED_METHODS = new Set(["PUT", "POST", "DELETE"]);

const managedWrite = (parts: string[], method: string) => {
	if (!MANAGED_METHODS.has(method)) return false;
	const segments = parts[0] === "batch" ? parts.slice(1) : parts;
	const head = segments[0];
	if (head === "policies") {
		if (segments[1] === "rid" || segments[2] === "exists") return false;
		return true;
	}
	if (head === "namespaces") return true;
	if (head === "datasets") {
		if (segments[1] === "info") return false;
		if (segments[1] === "groups" && segments[2] === "v1") return method === "PUT";
		if (segments[1] === "groups") return method === "PUT";
		if (segments[1] === "group") return method === "PUT";
		if (segments[1] === "remove") return true;
		if (segments[1] === "views") return false;
		return method === "PUT";
	}
	return false;
};

const service = {
	name: "rowLevelPolicyServiceApi",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const { method } = ctx;
		const parts = path.split("/").filter(Boolean).map(decodeURIComponent);

		if (managedWrite(parts, method) && !policyAdmin()) return denied();

		if (parts[0] === "batch") {
			const batch = `/${parts.slice(1).join("/")}`;

			if (batch === "/datasets" && method === "POST") {
				const body = await ctx.body();
				const rids = asList(body).map(String);
				return json(
					Object.fromEntries(
						rids
							.filter((rid) => isDataset(rid))
							.map((rid) => [rid, policyInfo(rid)]),
					),
				);
			}
			if (batch === "/datasets" && method === "PUT") {
				const body = await ctx.body();
				const written: string[] = [];
				for (const [rid, config] of asEntries(body)) {
					if (!isDataset(rid)) continue;
					datasetPolicies.set(rid, (config ?? {}) as RecordValue);
					written.push(rid);
				}
				await saveDatasetPolicies();
				return json({ updated: written });
			}
			if (batch === "/datasets/remove" && method === "POST") {
				const body = await ctx.body();
				const removed: string[] = [];
				for (const rid of asList(body).map(String)) {
					if (!isDataset(rid)) continue;
					datasetPolicies.delete(rid);
					removed.push(rid);
				}
				await saveDatasetPolicies();
				return json({ removed });
			}
			if (batch === "/datasets/groups/v1" && method === "POST") {
				const body = await ctx.body();
				const names = asList(body).map(String);
				return json(
					Object.fromEntries(
						names
							.filter((name) => groups.has(name))
							.map((name) => [name, groups.get(name)]),
					),
				);
			}
			if (batch === "/datasets/groups/v1" && method === "PUT") {
				const body = await ctx.body();
				const written: string[] = [];
				for (const [name, group] of asEntries(body)) {
					groups.set(name, (group ?? {}) as RecordValue);
					written.push(name);
				}
				await saveGroups();
				return json({ updated: written });
			}
			if (batch === "/datasets/groups" && method === "PUT") {
				const body = await ctx.body();
				const written: string[] = [];
				for (const [name, enabled] of asEntries(body)) {
					groupEnabled.set(
						name,
						enabled === true || (enabled as RecordValue)?.enabled === true,
					);
					written.push(name);
				}
				await saveGroupEnabled();
				return json({ updated: written });
			}
			if (batch === "/datasets/info" && method === "POST") {
				const body = await ctx.body();
				const result: RecordValue = {};
				for (const entry of asList(body)) {
					const request = (entry ?? {}) as RecordValue;
					const datasetRid = String(request.datasetRid ?? entry);
					const endTransactionRid = request.endTransactionRid as
						| string
						| undefined;
					if (!isDataset(datasetRid)) continue;
					if (
						endTransactionRid &&
						!txnsOf(datasetRid).some((txn) => txn.rid === endTransactionRid)
					)
						continue;
					result[datasetRid] = viewMetadata(datasetRid);
				}
				return json(result);
			}
			if (batch === "/users/datasets/info" && method === "POST") {
				const body = await ctx.body();
				const result: RecordValue = {};
				for (const entry of asList(body)) {
					const request = (entry ?? {}) as RecordValue;
					const userId = String(request.userId ?? me.id);
					const datasetRid = String(request.datasetRid ?? "");
					const endTransactionRid = request.endTransactionRid as
						| string
						| undefined;
					if (!isDataset(datasetRid)) continue;
					if (
						endTransactionRid &&
						!txnsOf(datasetRid).some((txn) => txn.rid === endTransactionRid)
					)
						continue;
					if (foreign(userId)) return denied();
					const forUser = (result[userId] as RecordValue) ?? {};
					forUser[datasetRid] = viewMetadata(datasetRid, userId);
					result[userId] = forUser;
				}
				return json(result);
			}
			if (batch === "/views/datasets" && method === "POST") {
				const body = await ctx.body();
				const result: RecordValue = {};
				for (const entry of asList(body)) {
					const request = (entry ?? {}) as RecordValue;
					const datasetRid = String(request.datasetRid ?? entry);
					if (!isDataset(datasetRid)) continue;
					result[datasetRid] = viewMetadata(datasetRid);
				}
				return json(result);
			}
			if (batch === "/views/users/allowed-policies" && method === "POST") {
				const body = await ctx.body();
				const result: RecordValue = {};
				for (const entry of asList(body)) {
					const userId = String(
						((entry ?? {}) as RecordValue).userId ?? entry,
					);
					if (foreign(userId)) return denied();
					result[userId] = allowedPoliciesFor(userId);
				}
				return json(result);
			}
			if (batch === "/policies" && method === "POST") {
				const body = await ctx.body();
				const names = asList(body).map(String);
				return json(
					Object.fromEntries(
						names
							.filter((name) => policies.has(name))
							.map((name) => [name, policies.get(name)]),
					),
				);
			}
			if (batch === "/policies/create-or-update" && method === "POST") {
				const body = await ctx.body();
				const written: RecordValue = {};
				for (const [name, policy] of asEntries(body)) {
					const rid = policyRidFor(name);
					const value = { ...((policy ?? {}) as RecordValue), name, rid };
					policies.set(name, value);
					written[name] = value;
				}
				await savePolicies();
				await savePolicyRids();
				return json(written);
			}
			if (batch === "/policies/delete" && method === "DELETE") {
				const body = await ctx.body();
				const deleted: string[] = [];
				for (const name of asList(body).map(String)) {
					if (!policies.has(name)) continue;
					policies.delete(name);
					policyRids.delete(name);
					deleted.push(name);
				}
				await savePolicies();
				await savePolicyRids();
				return json({ deleted });
			}
			if (batch === "/policies/exists" && method === "POST") {
				const body = await ctx.body();
				const names = asList(body).map(String);
				return json(
					Object.fromEntries(
						names.map((name) => [name, policyRids.get(name) ?? null]),
					),
				);
			}
			if (batch === "/policies/rid" && method === "POST") {
				const body = await ctx.body();
				const names = asList(body).map(String);
				const result = Object.fromEntries(names.map((name) => [name, policyRidFor(name)]));
				await savePolicyRids();
				return json(result);
			}
			if (batch === "/users/exempt" && method === "POST") {
				const body = await ctx.body();
				const ids = asList(body).map(String);
				if (foreign(...ids)) return denied();
				return json(
					Object.fromEntries(
						ids
							.filter((id) =>
								principals.some((principal) => principal.id === id),
							)
							.map((id) => [id, callerForUser(id).bypass]),
					),
				);
			}
		}

		if (path === "/views/compare" && method === "POST") {
			const body = (await ctx.body()) as RecordValue;
			const ids = Array.isArray(body) ? body.map(String) : asList(body.userIds ?? [body.firstUserId, body.secondUserId]).filter(Boolean).map(String);
			if (foreign(...ids)) return denied();
			const views = ids.map(userView);
			const commonAllowedPolicies = views.length ? views[0].allowedPolicies.filter((name) => views.every((view) => view.allowedPolicies.includes(name))) : [];
			return json({ views, commonAllowedPolicies, equal: views.every((view) => JSON.stringify(view.allowedPolicies) === JSON.stringify(views[0]?.allowedPolicies) && view.exempt === views[0]?.exempt) });
		}
		if (parts[0] === "views" && parts[1] === "users") {
			const userId = parts[2];
			if (foreign(userId)) return denied();
			if (!principals.some((principal) => principal.id === userId)) return missing("User");
			if (parts.length === 3 && method === "POST") return json(userView(userId));
			if (parts.length === 4 && parts[3] === "allowed-policies" && method === "GET") return json(allowedPoliciesFor(userId));
			if (parts.length === 5 && parts[3] === "datasets" && method === "POST") {
				if (!isDataset(parts[4])) return missing("Dataset");
				return json(viewMetadata(parts[4], userId));
			}
		}
		if (parts[0] === "views" && parts[1] === "datasets" && parts[3] === "transactions" && parts[5] === "permissioned" && parts.length === 6 && method === "POST") {
			const datasetRid = parts[2];
			if (!isDataset(datasetRid)) return missing("Dataset");
			const txn = txnsOf(datasetRid).find((transaction) => transaction.rid === parts[4]);
			if (!txn) return missing("Transaction");
			const token = ctx.req.headers.get("User-Bearer-Token");
			const auth = token ? await authenticate(new Request(ctx.url, { headers: { authorization: `Bearer ${token}` } })) : undefined;
			if (auth?.kind === "invalid" || auth?.kind === "anonymous") return json({ errorCode: "PERMISSION_DENIED", errorName: "RowLevelPolicyService:InvalidUserToken" }, { status: 403 });
			const userId = auth && "user" in auth ? auth.user.id : currentUser().id;
			return json(viewMetadata(datasetRid, userId, ctx.url.searchParams.get("branchId") ?? txn.branchId));
		}

		const grants = path.match(/^\/resources\/([^/]+)\/role-grants$/);
		if (grants && method === "GET") {
			const resource = byRid(decodeURIComponent(grants[1]));
			if (!resource) return missing("Resource");
			return json({ rid: resource.rid, roleGrants: roleGrantsFor(resource) });
		}
		if (parts[0] === "restricted-view" && parts[1] === "create" && method === "POST") {
			const body = ((await ctx.body()) ?? {}) as RecordValue;
			const datasetRid = String(body.datasetRid ?? "");
			const dataset = byRid(datasetRid);
			if (!dataset || !isDataset(datasetRid)) return missing("Dataset");
			const rid = `ri.gps.main.restricted-view.${crypto.randomUUID()}`;
			await createRestrictedView(rid, body);
			return json(restrictedMetadata(rid));
		}
		if (
			parts[0] === "restricted-view" &&
			parts[1] === "views" &&
			parts.length >= 3
		) {
			const rid = parts[2];
			if (
				(parts.length === 3 && method === "PUT") ||
				(parts.length === 4 && parts[3] === "updated-assumed-markings" && method === "POST") ||
				(parts.length === 4 && parts[3] === "branch" && method === "GET") ||
				(parts.length === 5 && parts[3] === "branch" && parts[4] === "rebase" && method === "POST") ||
				(parts.length === 4 && parts[3] === "transactions" && method === "POST") ||
				(parts.length === 6 && parts[3] === "transactions" && parts[5] === "metadata" && method === "GET")
			) {
				const { default: restrictedView } = await import("./restricted-view");
				return restrictedView.handle({ ...ctx, path });
			}
			if (parts.length === 4 && parts[3] === "metadata" && method === "GET") {
				return json(restrictedMetadata(rid));
			}
			if (parts.length === 4 && parts[3] === "schema" && method === "GET") {
				return json(
					restrictedSchema(
						rid,
						ctx.url.searchParams.get("restrictedViewTransactionRid"),
					),
				);
			}
			if (parts.length === 4 && parts[3] === "branch" && method === "GET") {
				return json({
					restrictedViewRid: rid,
					branchRid: ctx.url.searchParams.get("branchRid") ?? null,
					branchId: restrictedMetadata(rid).branchId,
				});
			}
			if (parts.length === 4 && parts[3] === "history" && method === "GET") {
				const metadata = restrictedMetadata(rid);
				const all = txnsOf(metadata.datasetRid)
					.filter((txn) => txn.status === "COMMITTED")
					.reverse()
					.map((txn) => transactionMetadata(rid, txn.rid));
				const state = ctx.url.searchParams.get("state");
				const filtered = state && state !== "committed" ? [] : all;
				const size = Number(ctx.url.searchParams.get("pageSize")) || 25;
				const start = Number(ctx.url.searchParams.get("pageToken")) || 0;
				const page = filtered.slice(start, start + size);
				return json({
					restrictedViewTransactionMetadatas: page,
					values: page,
					nextPageToken: start + size < filtered.length ? String(start + size) : null,
				});
			}
			if (parts.length === 4 && parts[3] === "updated-assumed-markings" && method === "POST") {
				const value = { ...restrictedMetadata(rid), assumedMarkings: await ctx.body() };
				restrictedViews.set(rid, value);
				saveRestrictedViews();
				return json(value);
			}
			if (parts.length === 3 && method === "PUT") {
				const value = { ...restrictedMetadata(rid), ...(await ctx.body()) };
				restrictedViews.set(rid, value);
				saveRestrictedViews();
				return json(value);
			}
			if (parts.length === 4 && parts[3] === "preview" && ["GET", "POST"].includes(method)) {
				if (!restrictedViews.has(rid)) return missing("RestrictedView");
				const { datasetRid } = restrictedMetadata(rid);
				const body = method === "POST" ? ((await ctx.body()) ?? {}) as RecordValue : {};
				const requested = Number(body.limit ?? ctx.url.searchParams.get("limit")) || 100;
				const plan = guardView(limit(scan(datasetRid, undefined, restrictedMetadata(rid).branchId), Math.max(1, Math.min(10000, requested))), rid, datasetRid);
				const result = await execute(plan);
				return json({
					restrictedViewRid: rid,
					columns: result.columns,
					rows: result.rows,
					rowCount: result.rows.length,
				});
			}
			if (parts.length === 5 && parts[3] === "transactions" && method === "POST") {
				return json(transactionMetadata(rid));
			}
			if (
				parts.length === 6 &&
				parts[3] === "transactions" &&
				parts[5] === "metadata" &&
				method === "GET"
			) {
				return json(transactionMetadata(rid, parts[4]));
			}
		}
		if (parts[0] === "granular-permissions") {
			if (parts[1] === "policy" && parts[2] === "has-operation" && method === "POST") {
				const body = await ctx.body();
				if (body?.userId && foreign(String(body.userId))) return denied();
				const mapped = new Set(asList(body?.fieldMappings).map((entry) => (entry as RecordValue & { field?: { fieldName?: string } })?.field?.fieldName));
				const unmapped = requiredFieldsOf(body?.policy).filter((name) => !mapped.has(name));
				if (unmapped.length) return invalidArgument("Default:InvalidArgument", { message: `no value given for ${unmapped.join(", ")}` });
				return json(evaluatePolicy(body?.policy ?? {}, body?.userId ? callerForUser(String(body.userId)) : callerContext(), body?.fieldMappings));
			}
			if (parts[1] === "resources" && parts.length >= 3) {
				const rid = parts[2];
				if (parts.length === 3 && method === "GET") return json(latestPolicyVersion(rid));
				if (parts.length === 4 && parts[3] === "clear" && method === "POST") {
					if (!policyAdmin() && !(await canChangePolicy(rid))) return forbidden();
					const body = await ctx.body();
					const operation = body?.clearOperationRequest?.granularOperation;
					if (body?.type && typeof operation !== "string") return invalidArgument("Default:InvalidArgument", { message: "granularOperation is required" });
					await (operation ? clearPolicy(rid, operation) : clearPolicies(rid));
					return new Response(null, { status: 204 });
				}
				if (parts[3] === "operations" && parts.length === 5 && method === "POST") {
					if (!policyAdmin() && !(await canChangePolicy(rid))) return forbidden();
					const value = await ctx.body();
					if (!value || typeof value !== "object" || Array.isArray(value)) return invalidArgument("Default:InvalidArgument", { message: "a policy is required" });
					await attachPolicy(rid, parts[4], value);
					return json(value);
				}
				if (parts[3] === "versions" && parts[4] === "operations" && parts.length === 6 && method === "GET") return json(null);
				if (parts[3] === "versions" && parts[5] === "operations" && parts.length >= 7) {
					const operation = parts[6];
					const policy = versionedPolicyOf(rid, parts[4], operation);
					if (parts.length === 7 && method === "GET") return json(policy ?? null);
					if (["has-operation", "has-operations", "evaluate"].includes(parts[7]) && method === "POST") {
						if (!policy) return missing("Policy");
						const body = parts[7] === "evaluate" ? {} : await ctx.body();
						const userId = ctx.req.headers.get("On-Behalf-Of");
						if (userId && foreign(userId)) return denied();
						const caller = userId ? callerForUser(userId) : callerContext();
						if (parts[7] === "has-operations") {
							const mappings = Array.isArray(body) ? body : body?.fieldMappings ?? [];
							return json(mappings.map((entry: unknown) => evaluatePolicy(policy, caller, Array.isArray(entry) ? entry : [entry])));
						}
						return json(evaluatePolicy(policy, caller, Array.isArray(body) ? body : body?.fieldMappings));
					}
				}
			}
			if (parts[1] === "attributes" && parts[2] === "batch" && ["get", "set"].includes(parts[3]) && method === "PUT") {
				const body = ((await ctx.body()) ?? {}) as RecordValue;
				if (parts[3] === "set") {
					if (!policyAdmin()) return denied();
					for (const [userId, value] of asEntries(body.values ?? body))
						await setUserFacts(userId, value as UserFacts);
					return json({ values: {} });
				}
				const ids = asList(body).map(String);
				if (!policyAdmin() && ids.some((id) => id !== currentUser().id)) return forbidden();
				return json({ values: Object.fromEntries(ids.map((id) => [id, userFactsOf(id)])) });
			}
		}
		if (path === "/groups" && method === "GET") {
			const { page, nextPageToken } = paged(ctx, [...groups]);
			return json({ groups: Object.fromEntries(page), values: page.map(([, group]) => group), nextPageToken });
		}
		if (path === "/policies" && method === "GET") {
			const { page, nextPageToken } = paged(ctx, [...policies]);
			return json({ policies: Object.fromEntries(page), values: page.map(([, policy]) => policy), nextPageToken });
		}
		if (path === "/search/policies" && method === "POST") {
			const body = await ctx.body();
			const matches = [...policies.values()].filter((policy) =>
				String(policy.name)
					.toLowerCase()
					.includes(String(body.searchText ?? "").toLowerCase()),
			);
			const limit = Math.max(1, Math.min(1000, Number(body.limit) || 100));
			return json({
				policies: matches.slice(0, limit),
				limitedResultsReturned: matches.length > limit,
			});
		}
		if (path === "/namespaces" && method === "GET") {
			return json({ values: [...namespaces.values()], nextPageToken: null });
		}
		if (path === "/namespaces" && method === "POST") {
			const body = await ctx.body();
			const rid = `ri.row-level-policy-service.main.namespace.${crypto.randomUUID()}`;
			const value = { ...body, rid };
			namespaces.set(rid, value);
			await saveNamespaces();
			return json(value);
		}
		if (
			parts[0] === "namespaces" &&
			parts.length === 2 &&
			["GET", "PUT"].includes(method)
		) {
			const value = namespaces.get(parts[1]);
			if (!value) return missing("Namespace");
			if (method === "GET") return json(value);
			const updated = { ...value, ...(await ctx.body()), rid: parts[1] };
			namespaces.set(parts[1], updated);
			await saveNamespaces();
			return json(updated);
		}
		if (
			parts[0] === "policies" &&
			parts[1] === "rid" &&
			parts.length === 3 &&
			method === "POST"
		) {
			const rid =
				policyRids.get(parts[2]) ??
				`ri.row-level-policy-service.main.policy.${crypto.randomUUID()}`;
			policyRids.set(parts[2], rid);
			await savePolicyRids();
			return json(rid);
		}
		if (
			parts[0] === "policies" &&
			parts[2] === "exists" &&
			parts.length === 3 &&
			method === "GET"
		) {
			return json(policyRids.get(parts[1]) ?? null);
		}
		if (parts[0] === "policies" && parts.length === 2) {
			if (method === "POST") {
				const rid =
					policyRids.get(parts[1]) ??
					`ri.row-level-policy-service.main.policy.${crypto.randomUUID()}`;
				const value = { ...(await ctx.body()), name: parts[1], rid };
				policyRids.set(parts[1], rid);
				policies.set(parts[1], value);
				await savePolicyRids();
				await savePolicies();
				return json(value);
			}
			if (method === "GET" || method === "DELETE") {
				const value = policies.get(parts[1]);
				if (!value) return missing("Policy");
				if (method === "GET") return json(value);
				policies.delete(parts[1]);
				policyRids.delete(parts[1]);
				await savePolicies();
				await savePolicyRids();
				return new Response(null, { status: 204 });
			}
		}
		if (
			parts[0] === "datasets" &&
			parts[1] === "groups" &&
			parts[2] === "v1" &&
			parts.length === 4
		) {
			if (method === "GET")
				return groups.has(parts[3])
					? json(groups.get(parts[3]))
					: missing("DatasetAclGroup");
			if (method === "PUT") {
				const value = await ctx.body();
				groups.set(parts[3], value);
				await saveGroups();
				return new Response(null, { status: 204 });
			}
		}
		if (parts[0] === "datasets" && parts[1] === "group" && parts.length === 3) {
			if (method === "GET") return json(datasetGroupEnabled(parts[2]));
			if (method === "PUT") {
				const body = await ctx.body();
				groupEnabled.set(parts[2], body === true || body?.enabled === true);
				await saveGroupEnabled();
				return new Response(null, { status: 204 });
			}
		}
		if (
			parts[0] === "datasets" &&
			parts.length === 2 &&
			["GET", "PUT"].includes(method)
		) {
			if (method === "GET" && parts[1].startsWith("ri.ontology.main.direct-source."))
				return json(policyInfo(parts[1]));
			if (!isDataset(parts[1])) return missing("Dataset");
			if (method === "GET") return json(policyInfo(parts[1]));
			datasetPolicies.set(parts[1], await ctx.body());
			await saveDatasetPolicies();
			return new Response(null, { status: 204 });
		}
		if (
			parts[0] === "datasets" &&
			parts[1] === "remove" &&
			parts.length === 3 &&
			method === "POST"
		) {
			if (!isDataset(parts[2])) return missing("Dataset");
			datasetPolicies.delete(parts[2]);
			await saveDatasetPolicies();
			return new Response(null, { status: 204 });
		}
		if (
			parts[0] === "users" &&
			parts[2] === "exempt" &&
			parts.length === 3 &&
			method === "GET"
		) {
			if (foreign(parts[1])) return denied();
			if (!principals.some((principal) => principal.id === parts[1]))
				return missing("User");
			return json(callerForUser(parts[1]).bypass);
		}
		const metadata =
			path.match(/^\/dataset\/([^/]+)\/transactions\/([^/]+)\/info$/) ??
			path.match(
				/^\/users\/[^/]+\/datasets\/([^/]+)\/transactions\/([^/]+)\/info$/,
			);
		if (metadata && method === "GET") {
			const datasetRid = decodeURIComponent(metadata[1]);
			const transactionRid = decodeURIComponent(metadata[2]);
			if (!isDataset(datasetRid)) return missing("Dataset");
			if (
				!txnsOf(datasetRid).some(
					(transaction) => transaction.rid === transactionRid,
				)
			)
				return missing("Transaction");
			const viewer = parts[0] === "users" ? parts[1] : currentUser().id;
			if (foreign(viewer)) return denied();
			return json(viewMetadata(datasetRid, viewer, txnsOf(datasetRid).find((txn) => txn.rid === transactionRid)?.branchId));
		}
		return undefined;
	},
} satisfies Service;

export const registerRestrictedView = (rid: string, body: RecordValue) => {
	const dataset = byRid(String(body.datasetRid ?? ""));
	if (!dataset) return;
	restrictedViews.set(rid, { ...body, restrictedViewRid: rid });
	const saved = saveRestrictedViews();
	if (byRid(rid)) return saved;
	const folder = byRid(String(body.folderRid ?? ""));
	const stamp = now();
	resources.push({
		rid,
		name: String(body.name ?? `${dataset.name} (restricted view)`),
		type: "restricted-view",
		parent: folder?.rid ?? dataset.parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	scheduleFlush();
	return saved;
};

export const createRestrictedView = async (rid: string, body: RecordValue) => {
	const { initialPolicy, ...view } = body;
	await registerRestrictedView(rid, view);
	for (const [operation, policy] of Object.entries((initialPolicy ?? {}) as RecordValue)) await attachPolicy(rid, operation, (policy ?? {}) as RecordValue);
};

export const restrictedViewInfo = (rid: string) =>
	restrictedViews.has(rid) ? restrictedMetadata(rid) : undefined;

export const datasetService = {
	name: "rowLevelPolicyServiceDatasets",
	prefix: `${prefix}/datasets`,
	handle: service.handle,
} satisfies Service;

export default service satisfies Service;

onDemoPurge(() => {
	if (restrictedViews.delete(seededRestrictedViewRid)) return saveRestrictedViews();
});
