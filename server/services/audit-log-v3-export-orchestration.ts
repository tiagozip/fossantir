import { kvGet, kvSet, pg } from "../db";
import { scanAudit, type AuditRow } from "../lib/audit";
import { assertAccess, WRITE } from "../lib/access";
import { commitCsv, toCsv } from "../lib/dataset-write";
import { byRid, branchesOf, flush, isDataset } from "../lib/store";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/v3";
const namespace = "audit-log-v3-export-orchestration";
type ExportConfig = { datasetRid: string; organizationRid: string; branchId: string; retentionDays?: number; minimumCooldownSeconds?: number; exportState?: unknown; lastExportAt?: string; rowCount?: number; icebergTableRid?: string };
const bad = (message: string, status = 400) => json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument", parameters: { message } }, status);
const text = (value: unknown) => typeof value === "string" && value.length > 0 ? value : undefined;
const get = (rid: string) => kvGet<ExportConfig>(namespace, rid);
const save = (config: ExportConfig) => kvSet(namespace, config.datasetRid, config);

const columns: (keyof AuditRow)[] = ["id", "ts", "action", "outcome", "actorId", "actorUsername", "method", "path", "status", "service", "rid", "detail", "prevHash", "hash"];
export const snapshotAuditExport = async <T extends ExportConfig>(config: T) => {
	const entries: AuditRow[] = [];
	const since = config.retentionDays === undefined ? undefined : new Date(Date.now() - config.retentionDays * 86400000).toISOString();
	await scanAudit({ organization: config.organizationRid, since }, (entry) => {
		entries.push(entry);
		return entries.length <= 20000;
	});
	if (entries.length > 20000) return undefined;
	const csv = toCsv(columns, entries.map((entry) => columns.map((key) => entry[key])));
	commitCsv(config.datasetRid, config.branchId, "SNAPSHOT", csv, columns.map((name) => ({ name, type: "STRING", nullable: true })));
	await flush();
	return { ...config, rowCount: entries.length, lastExportAt: new Date().toISOString() };
};

export default {
	name: "audit-log-v3-export-orchestration",
	prefix,
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(prefix.length);
		if (!/^\/(datasets$|orchestrate(?:\/|$)|orchestrateIceberg$|getExportState\/|updateExportState\/)/.test(rest)) return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		if (ctx.method === "PUT" && rest === "/datasets") {
			const body = await ctx.body();
			const organizationRid = text(body?.organizationRid);
			if (!organizationRid) return bad("organizationRid is required");
			const rows = await pg`select value from kv where namespace = ${namespace} and value->>'organizationRid' = ${organizationRid} order by key`;
			const datasets = [];
			for (const row of rows) {
				const config = row.value as ExportConfig;
				if (!isDataset(config.datasetRid)) continue;
				await assertAccess(config.datasetRid);
				datasets.push(config);
			}
			return json({ datasets });
		}
		const readMatch = /^\/getExportState\/([^/]+)$/.exec(rest);
		const writeMatch = /^\/updateExportState\/([^/]+)$/.exec(rest);
		const updateMatch = /^\/orchestrate\/([^/]+)(\/minimum-cooldown)?$/.exec(rest);
		if (readMatch && ctx.method === "GET") {
			const config = await get(decodeURIComponent(readMatch[1]));
			if (!config) return bad("export not found", 404);
			await assertAccess(config.datasetRid);
			return json(config.exportState ?? {});
		}
		if (writeMatch && ctx.method === "POST") {
			const config = await get(decodeURIComponent(writeMatch[1]));
			if (!config) return bad("export not found", 404);
			await assertAccess(config.datasetRid, WRITE);
			config.exportState = await ctx.body();
			await save(config);
			return json(config.exportState);
		}
		if (updateMatch && ctx.method === "POST") {
			const config = await get(decodeURIComponent(updateMatch[1]));
			if (!config) return bad("export not found", 404);
			await assertAccess(config.datasetRid, WRITE);
			const body = await ctx.body();
			const field = updateMatch[2] ? "minimumCooldownSeconds" : "retentionDays";
			const value = body?.[field];
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return bad(`${field} must be nonnegative`);
			config[field] = value;
			await save(config);
			return json(config);
		}
		if (ctx.method === "POST" && (rest === "/orchestrate" || rest === "/orchestrateIceberg")) {
			const body = await ctx.body();
			const datasetRid = text(body?.datasetRid);
			const organizationRid = text(body?.organizationRid);
			const branchId = text(body?.branchId) ?? "master";
			if (!datasetRid || !organizationRid) return bad("datasetRid and organizationRid are required");
			if (!isDataset(datasetRid) || !branchesOf(datasetRid).some((branch) => branch.id === branchId)) return bad("dataset or branch not found", 404);
			await assertAccess(datasetRid, WRITE);
			const resource = byRid(datasetRid);
			if (resource?.organization && resource.organization !== organizationRid) return bad("dataset belongs to another organization");
			const old = await get(datasetRid);
			if (old && old.organizationRid !== organizationRid) return bad("dataset already belongs to another export");
			if (body.retentionDays !== undefined && (typeof body.retentionDays !== "number" || !Number.isFinite(body.retentionDays) || body.retentionDays < 0)) return bad("retentionDays must be nonnegative");
			if (rest === "/orchestrateIceberg" && branchId !== "master") return bad("iceberg exports require the master branch");
			const withinCooldown = old?.lastExportAt && old.minimumCooldownSeconds && Date.now() - Date.parse(old.lastExportAt) < old.minimumCooldownSeconds * 1000;
			if (withinCooldown && rest === "/orchestrate") return json(old);
			const config = await snapshotAuditExport<ExportConfig>({ ...old, datasetRid, organizationRid, branchId, ...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays } : {}) });
			if (!config) return bad("export exceeds 20000 matching events; narrow retention");
			if (rest === "/orchestrateIceberg" && !config.icebergTableRid) {
				const { default: iceberg } = await import("./iceberg");
				const url = new URL("http://localhost/iceberg/api/tables");
				const result = await iceberg.handle({ ...ctx, url, path: url.pathname, method: "POST", body: async () => ({ datasetRid }) });
				if (!result?.ok) return result ?? bad("iceberg creation failed");
				const table = await result.json();
				config.icebergTableRid = table.rid;
			}
			await save(config);
			return json(config);
		}
		return undefined;
	},
} satisfies Service;
