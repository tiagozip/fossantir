import { randomUUID } from "node:crypto";

import { kvGet, pg } from "../db";
import { authorize, deniedResponse, WRITE } from "../lib/access";
import { currentUser, hasCurrentOrganizationRole } from "../lib/current-user";
import { attachPolicy } from "../lib/rlp-eval";
import { branchesOf, byRid, isDataset, schemaOf, txnsOf } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import { canChangePolicy, createRestrictedView, registerRestrictedView, restrictedViewInfo } from "./row-level-policy-service-api";

const prefix = "/restricted-view";

type RestrictedView = {
	rid: string;
	datasetRid: string;
	name: string;
	folderRid: string;
	branchId: string;
	assumedMarkings: string[];
	markings: string[];
	isSevered: boolean;
	createdAt: number;
};

type RestrictedViewTxn = {
	restrictedViewRid: string;
	restrictedViewTransactionRid: string;
	rid: string;
	status: "OPEN" | "COMMITTED" | "ABORTED";
	createdAt: number;
	backingTransactionRid: string;
	branchId: string;
	finishedAt?: number;
	createdBy: { type: "user"; id: string; username: string; displayName: string };
};

const transactionsFor = async (rid: string) =>
	(await kvGet<RestrictedViewTxn[]>("restricted-view-transactions", rid)) ?? [];

const notFound = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `RestrictedViewService:${thing}NotFound`,
		},
		{ status: 404 },
	);

const forbidden = () =>
	json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: randomUUID(), parameters: {} }, { status: 403 });

const parsePageToken = (token: unknown) => {
	if (token == null) return 0;
	if (typeof token === "number" && Number.isFinite(token)) return Math.max(0, token);
	if (typeof token !== "string") return 0;
	const n = Number.parseInt(token, 10);
	return Number.isFinite(n) ? Math.max(0, n) : 0;
};

const txnMetadata = (txn: RestrictedViewTxn) => ({
	restrictedViewTransactionRid: txn.restrictedViewTransactionRid,
	rid: txn.rid,
	status: txn.status,
	backingTransactionRid: txn.backingTransactionRid,
	branchId: txn.branchId,
	created: {
		time: txn.createdAt,
		user: {
			principal: { __typename: "User", id: txn.createdBy.id },
		},
	},
	finishedAt: txn.finishedAt == null ? null : txn.finishedAt,
});

const requireView = (rid: string) => {
	const info = restrictedViewInfo(rid);
	if (!info) return { error: notFound("RestrictedView") } as const;
	return { view: { ...info, rid } as RestrictedView } as const;
};

const refuseUnlessManager = async (rid: string, operation = "compass:manage") => {
	if (hasCurrentOrganizationRole("organization-data-governance-officer")) return undefined;
	const decision = await authorize(rid, operation);
	return decision.allowed ? undefined : deniedResponse(decision);
};

const handleCreateRestrictedView = async (ctx: Ctx) => {
	const body = (await ctx.body()) ?? {};
	if (!isDataset(body.datasetRid)) return notFound("Dataset");
	const dataset = byRid(body.datasetRid);
	if (!dataset) return notFound("Dataset");

	const restrictedViewRid = `ri.gps.main.restricted-view.${randomUUID()}`;
	const now = Date.now();
	const view: RestrictedView = {
		rid: restrictedViewRid,
		datasetRid: body.datasetRid,
		name: String(body.name ?? "Restricted view"),
		folderRid: String(body.folderRid ?? "ri.compass.main.folder.0"),
		branchId: String(body.branchId ?? "master"),
		assumedMarkings: Array.isArray(body.assumedMarkings) ? body.assumedMarkings : [],
		markings: Array.isArray(body.markings) ? body.markings : [],
		isSevered: false,
		createdAt: now,
	};
	await createRestrictedView(restrictedViewRid, { ...view, initialPolicy: body.initialPolicy });
	return json({ restrictedViewRid });
};

const handleUpdateAssumedMarkings = async (restrictedViewRid: string, ctx: Ctx) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const refused = await refuseUnlessManager(restrictedViewRid);
	if (refused) return refused;
	const body = (await ctx.body()) ?? {};
	const next: RestrictedView = {
		...maybe.view,
		assumedMarkings: Array.isArray(body.assumedMarkings)
			? body.assumedMarkings
			: maybe.view.assumedMarkings,
		isSevered: typeof body.isSevered === "boolean" ? body.isSevered : maybe.view.isSevered,
	};
	await registerRestrictedView(restrictedViewRid, next);
	return new Response(null, { status: 204 });
};

const handleUpdateRestrictedView = async (restrictedViewRid: string, ctx: Ctx) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const refused = await refuseUnlessManager(restrictedViewRid);
	if (refused) return refused;
	const body = (await ctx.body()) ?? {};
	const next: RestrictedView = {
		...maybe.view,
		assumedMarkings: Array.isArray(body.assumedMarkings)
			? body.assumedMarkings
			: maybe.view.assumedMarkings,
		isSevered: typeof body.isSevered === "boolean" ? body.isSevered : maybe.view.isSevered,
	};
	await registerRestrictedView(restrictedViewRid, next);
	return new Response(null, { status: 204 });
};

const handleRebaseRestrictedView = async (restrictedViewRid: string, ctx: Ctx) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const refused = await refuseUnlessManager(restrictedViewRid);
	if (refused) return refused;
	if (!(await canChangePolicy(restrictedViewRid))) return forbidden();
	const body = (await ctx.body()) ?? {};
	const branch = branchesOf(maybe.view.datasetRid).find((b) => b.id === (body.sourceBranch ?? body.branchId) || b.rid === body.sourceBranch);
	if (!branch) return notFound("Branch");
	const next: RestrictedView = {
		...maybe.view,
		branchId: branch.id,
		assumedMarkings: Array.isArray(body.assumedMarkings) ? body.assumedMarkings : maybe.view.assumedMarkings,
	};
	for (const [operation, policy] of Object.entries(body.policies ?? {})) {
		if (policy && typeof policy === "object" && !Array.isArray(policy)) await attachPolicy(restrictedViewRid, operation, policy as Record<string, unknown>);
	}
	await registerRestrictedView(restrictedViewRid, next);
	return new Response(null, { status: 204 });
};

const handleCreateRestrictedViewTransaction = async (restrictedViewRid: string, ctx: Ctx) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const refused = await refuseUnlessManager(restrictedViewRid, WRITE);
	if (refused) return refused;
	const body = (await ctx.body()) ?? {};
	const backing = txnsOf(maybe.view.datasetRid).findLast((txn) => txn.branchId === maybe.view.branchId && txn.status === "COMMITTED" && (!body.backingTransactionRid || txn.rid === body.backingTransactionRid));
	if (!backing) return notFound("Transaction");
	const now = Date.now();
	const txnId = `ri.gps.main.restricted-view-transaction.${randomUUID()}`;
	const user = currentUser();
	const txn: RestrictedViewTxn = {
		restrictedViewRid,
		restrictedViewTransactionRid: txnId,
		rid: txnId,
		status: "COMMITTED",
		createdAt: now,
		finishedAt: now,
		backingTransactionRid: backing.rid,
		branchId: backing.branchId,
		createdBy: { type: "user", id: user.id, username: user.username, displayName: user.displayName },
	};
	await pg`insert into kv (namespace, key, value)
		values ('restricted-view-transactions', ${restrictedViewRid}, jsonb_build_array(${txn}::jsonb))
		on conflict (namespace, key) do update set value = excluded.value || kv.value, updated_at = now()`;
	return json({ restrictedViewTransactionRid: txnId });
};

const handleGetRestrictedViewMetadata = async (restrictedViewRid: string) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const view = maybe.view;
	return json({
		rid: view.rid,
		datasetRid: view.datasetRid,
		branchId: view.branchId,
		assumedMarkings: view.assumedMarkings,
		isSevered: view.isSevered,
		markings: view.markings,
		name: view.name,
		folderRid: view.folderRid,
	});
};

const handleGetRestrictedViewBranch = async (restrictedViewRid: string, branchRid: string) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const branch = branchesOf(maybe.view.datasetRid).find((item) => item.rid === branchRid || item.id === (branchRid || maybe.view.branchId));
	return json({
		restrictedViewRid,
		branchRid: branch?.rid ?? (branchRid || null),
		branchId: branch?.id ?? maybe.view.branchId,
		datasetRid: maybe.view.datasetRid,
		assumedMarkings: maybe.view.assumedMarkings,
	});
};

const handleGetRestrictedViewSchema = async (restrictedViewRid: string) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	return json(schemaOf(maybe.view.datasetRid) ?? { fields: [] });
};

const handleGetRestrictedViewTransactionMetadata = async (
	restrictedViewRid: string,
	restrictedViewTransactionRid: string,
) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const txns = await transactionsFor(restrictedViewRid);
	const txn = txns.find((t) => t.restrictedViewTransactionRid === restrictedViewTransactionRid);
	if (txn) return json(txnMetadata(txn));
	const view = maybe.view;
	const backing = txnsOf(view.datasetRid).find(
		(candidate) =>
			candidate.rid === restrictedViewTransactionRid &&
			candidate.branchId === view.branchId &&
			candidate.status === "COMMITTED",
	);
	if (!backing) return notFound("RestrictedViewTransaction");
	return json({
		restrictedViewRid,
		restrictedViewTransactionRid: backing.rid,
		datasetRid: view.datasetRid,
		backingTransactionRid: backing.rid,
		branchId: backing.branchId,
		createdAt: backing.startedAt,
		startTime: backing.startedAt,
		startUserId: byRid(view.datasetRid)?.createdBy,
		finishTime: backing.closedAt ?? backing.startedAt,
		policyVersion: "latest",
		state: { type: "committed", committed: { branchId: backing.branchId } },
	});
};

const handleGetRestrictedViewHistory = async (
	restrictedViewRid: string,
	pageSize: number,
	pageToken: unknown,
	state: string | undefined,
) => {
	const maybe = requireView(restrictedViewRid);
	if ("error" in maybe) return maybe.error;
	const size = Math.max(1, Math.min(200, Number(pageSize) || 25));
	const offset = parsePageToken(pageToken);
	const txns = (await transactionsFor(restrictedViewRid)).filter((txn) => !state || txn.status.toLowerCase() === state.toLowerCase());
	const slice = txns.slice(offset, offset + size);
	const next = offset + slice.length;
	return json({
		restrictedViewTransactionMetadatas: slice.map(txnMetadata),
		nextPageToken: next < txns.length ? String(next) : null,
	});
};

const service = {
	name: "RestrictedViewService",
	prefix,
	async handle(ctx: Ctx) {
		const sub = ctx.path.slice(prefix.length);
		const parts = sub.split("/").filter(Boolean).map(decodeURIComponent);

		if (ctx.method === "POST" && sub === "/create") {
			return handleCreateRestrictedView(ctx);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "updated-assumed-markings" &&
			ctx.method === "POST"
		) {
			return handleUpdateAssumedMarkings(parts[1], ctx);
		}

		if (parts[0] === "views" && parts.length === 2 && ctx.method === "PUT") {
			return handleUpdateRestrictedView(parts[1], ctx);
		}

		if (
			parts[0] === "views" &&
			parts.length === 4 &&
			parts[2] === "branch" &&
			parts[3] === "rebase" &&
			ctx.method === "POST"
		) {
			return handleRebaseRestrictedView(parts[1], ctx);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "transactions" &&
			ctx.method === "POST"
		) {
			return handleCreateRestrictedViewTransaction(parts[1], ctx);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "metadata" &&
			ctx.method === "GET"
		) {
			return handleGetRestrictedViewMetadata(parts[1]);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "branch" &&
			ctx.method === "GET"
		) {
			const branchRid = ctx.url.searchParams.get("branchRid") ?? "";
			return handleGetRestrictedViewBranch(parts[1], branchRid);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "schema" &&
			ctx.method === "GET"
		) {
			return handleGetRestrictedViewSchema(parts[1]);
		}

		if (
			parts[0] === "views" &&
			parts.length === 5 &&
			parts[2] === "transactions" &&
			parts[4] === "metadata" &&
			ctx.method === "GET"
		) {
			return handleGetRestrictedViewTransactionMetadata(parts[1], parts[3]);
		}

		if (
			parts[0] === "views" &&
			parts.length === 3 &&
			parts[2] === "history" &&
			ctx.method === "GET"
		) {
			const pageSize = Number(ctx.url.searchParams.get("pageSize") ?? "25");
			const pageToken = ctx.url.searchParams.get("pageToken");
			const state = ctx.url.searchParams.get("state") ?? undefined;
			return handleGetRestrictedViewHistory(parts[1], pageSize, pageToken, state);
		}

		return undefined;
	},
} satisfies Service;

export const restrictedViewApi = {
	name: service.name,
	prefix: `/row-level-policy-service/api${prefix}`,
	handle(ctx) {
		if (
			(ctx.method === "PUT" && /\/views\/[^/]+$/.test(ctx.path)) ||
			(ctx.method === "POST" && /\/views\/[^/]+\/(updated-assumed-markings|branch\/rebase|transactions)$/.test(ctx.path)) ||
			(ctx.method === "GET" && /\/views\/[^/]+\/(branch|transactions\/[^/]+\/metadata)$/.test(ctx.path))
		)
			return service.handle({ ...ctx, path: ctx.path.slice("/row-level-policy-service/api".length) });
		return undefined;
	},
} satisfies Service;

export default service;
