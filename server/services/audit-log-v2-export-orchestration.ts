import { kvGet, kvSet, pg } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { branchesOf, byRid, isDataset } from "../lib/store";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";
import { snapshotAuditExport } from "./audit-log-v3-export-orchestration";

const prefix = "/ai-fde/api/v2";
const namespace = "audit-log-v2-export-orchestration";
type Config = {
	datasetRid: string;
	organizationRid: string;
	branchId: string;
	retentionDays?: number;
	exportState?: unknown;
	lastExportAt?: string;
	rowCount?: number;
};
type Cutover = {
	id: string;
	datasetRid: string;
	fromBranchId: string;
	toBranchId: string;
	status: "SUCCEEDED";
	createdAt: string;
	completedAt: string;
};
const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : undefined);
const key = (datasetRid: string, branchId: string) => `${datasetRid}:${branchId}`;
const get = (datasetRid: string, branchId: string) => kvGet<Config>(namespace, key(datasetRid, branchId));
const save = (config: Config) => kvSet(namespace, key(config.datasetRid, config.branchId), config);
const bad = (message: string, status = 400) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument",
			parameters: { message },
		},
		status,
	);
const validateTarget = async (datasetRid: string, branchId: string, organizationRid: string) => {
	if (!isDataset(datasetRid) || !branchesOf(datasetRid).some((branch) => branch.id === branchId)) return bad("dataset or branch not found", 404);
	const resource = byRid(datasetRid);
	if (resource?.organization && resource.organization !== organizationRid) return bad("dataset belongs to another organization");
	await assertAccess(datasetRid, WRITE);
};
const orchestrate = async (body: Record<string, unknown> | undefined, requireBranch: boolean) => {
	const datasetRid = text(body?.datasetRid);
	const organizationRid = text(body?.organizationRid);
	const branchId = text(body?.branchId) ?? (requireBranch ? undefined : "master");
	if (!body || !datasetRid || !organizationRid || !branchId) return bad("datasetRid, organizationRid and branchId are required");
	const invalid = await validateTarget(datasetRid, branchId, organizationRid);
	if (invalid) return invalid;
	const old = await get(datasetRid, branchId);
	if (old && old.organizationRid !== organizationRid) return bad("branch already belongs to another export");
	if (body.retentionDays !== undefined && (typeof body.retentionDays !== "number" || !Number.isFinite(body.retentionDays) || body.retentionDays < 0)) return bad("retentionDays must be nonnegative");
	const config = await snapshotAuditExport<Config>({
		...old,
		datasetRid,
		organizationRid,
		branchId,
		...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays } : {}),
	});
	if (!config) return bad("export exceeds 20000 matching events; narrow retention");
	await save(config);
	return json(config);
};

export default {
	name: "audit-log-v2-export-orchestration",
	prefix,
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(prefix.length);
		if (!/^\/(?:datasets\/[^/]+|orchestrate(?:\/[^/]+)?|orchestrateBranch|cutoverBranch(?:\/[^/]+)?|getExportState\/[^/]+\/[^/]+|updateExportState\/[^/]+\/[^/]+)$/.test(rest)) return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const listMatch = /^\/datasets\/([^/]+)$/.exec(rest);
		if (ctx.method === "GET" && listMatch) {
			const organizationRid = decodeURIComponent(listMatch[1]);
			const rows = await pg`select value from kv where namespace = ${namespace} and value->>'organizationRid' = ${organizationRid} order by key`;
			const datasets = [];
			for (const row of rows) {
				const config = row.value as Config;
				if (!isDataset(config.datasetRid)) continue;
				await assertAccess(config.datasetRid);
				datasets.push(config);
			}
			return json({ datasets });
		}
		const stateMatch = /^\/(getExportState|updateExportState)\/([^/]+)\/([^/]+)$/.exec(rest);
		if (stateMatch && ctx.method === (stateMatch[1] === "getExportState" ? "GET" : "POST")) {
			const datasetRid = decodeURIComponent(stateMatch[2]);
			const branchId = decodeURIComponent(stateMatch[3]);
			const config = await get(datasetRid, branchId);
			if (!config) return bad("export not found", 404);
			await assertAccess(datasetRid, stateMatch[1] === "updateExportState" ? WRITE : undefined);
			if (ctx.method === "GET") return json(config.exportState ?? {});
			config.exportState = await ctx.body();
			await save(config);
			return json(config.exportState);
		}
		const retentionMatch = /^\/orchestrate\/([^/]+)$/.exec(rest);
		if (ctx.method === "POST" && retentionMatch) {
			const datasetRid = decodeURIComponent(retentionMatch[1]);
			const body = await ctx.body();
			const branchId = text(body?.branchId) ?? "master";
			const config = await get(datasetRid, branchId);
			if (!config) return bad("export not found", 404);
			await assertAccess(datasetRid, WRITE);
			if (typeof body?.retentionDays !== "number" || !Number.isFinite(body.retentionDays) || body.retentionDays < 0) return bad("retentionDays must be nonnegative");
			config.retentionDays = body.retentionDays;
			await save(config);
			return json(config);
		}
		if (ctx.method === "POST" && rest === "/orchestrate") return orchestrate(await ctx.body(), false);
		if (ctx.method === "POST" && rest === "/orchestrateBranch") return orchestrate(await ctx.body(), true);
		if (ctx.method === "POST" && rest === "/cutoverBranch") {
			const body = await ctx.body();
			const datasetRid = text(body?.datasetRid);
			const fromBranchId = text(body?.fromBranchId ?? body?.sourceBranchId);
			const toBranchId = text(body?.toBranchId ?? body?.targetBranchId ?? body?.branchId);
			if (!datasetRid || !fromBranchId || !toBranchId) return bad("datasetRid, fromBranchId and toBranchId are required");
			if (fromBranchId === toBranchId) return bad("cutover requires distinct branches");
			const source = await get(datasetRid, fromBranchId);
			if (!source) return bad("source export not found", 404);
			const invalid = await validateTarget(datasetRid, toBranchId, source.organizationRid);
			if (invalid) return invalid;
			const oldTarget = await get(datasetRid, toBranchId);
			if (oldTarget && oldTarget.organizationRid !== source.organizationRid) return bad("target branch belongs to another export");
			const target = await snapshotAuditExport<Config>({ ...source, ...oldTarget, branchId: toBranchId });
			if (!target) return bad("export exceeds 20000 matching events; narrow retention");
			await save(target);
			const now = new Date().toISOString();
			const cutover: Cutover = { id: crypto.randomUUID(), datasetRid, fromBranchId, toBranchId, status: "SUCCEEDED", createdAt: now, completedAt: now };
			await kvSet(namespace, `cutover:${cutover.id}`, cutover);
			return json(cutover);
		}
		const cutoverMatch = /^\/cutoverBranch\/([^/]+)$/.exec(rest);
		if (ctx.method === "GET" && cutoverMatch) {
			const cutover = await kvGet<Cutover>(namespace, `cutover:${decodeURIComponent(cutoverMatch[1])}`);
			if (!cutover) return bad("cutover not found", 404);
			await assertAccess(cutover.datasetRid);
			return json(cutover);
		}
		return undefined;
	},
} satisfies Service;
