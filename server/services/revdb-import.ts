import { kvGet, kvSet } from "../db";
import { isRecord } from "../lib/ai-fde-store";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/revdb-import";
const namespace = "revdb-import";

type ImportRecord = {
	importRid: string;
	namespaceRid: string;
	config: Record<string, unknown>;
	state: string;
	parseState: string;
	importState: string;
	replacementRunning: boolean;
	reimportEnabled: boolean;
	reimportObjectIds: string[];
	debugParseRuns: number;
	debugImportRuns: number;
	updatedAt: string;
};

type ImportState = { imports: Record<string, ImportRecord> };

const load = async () => (await kvGet<ImportState>(namespace, "state")) ?? { imports: {} };
const save = (state: ImportState) => kvSet(namespace, "state", state);
const now = () => new Date().toISOString();
const fail = (importRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { importRid },
		},
		{ status: 404 },
	);
const objectIds = (value: unknown): string[] => {
	if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
	if (!isRecord(value)) return [];
	return objectIds(value.objectIds ?? value.objects ?? value.rids);
};
const view = (item: ImportRecord) => ({
	...item.config,
	importRid: item.importRid,
	namespaceRid: item.namespaceRid,
	state: item.state,
	updatedAt: item.updatedAt,
});
const status = (item: ImportRecord) => ({
	state: item.state,
	parseState: item.parseState,
	importState: item.importState,
	replacementRunning: item.replacementRunning,
	debugParseRuns: item.debugParseRuns,
	debugImportRuns: item.debugImportRuns,
	updatedAt: item.updatedAt,
});

const service: Service = {
	name: "revdb-import",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
		const state = await load();
		if (rest === "/enable" && method === "PUT") {
			const input = await body();
			const config = isRecord(input) ? input : {};
			const importRid = typeof config.importRid === "string" ? config.importRid : `ri.revdb-import.${crypto.randomUUID()}`;
			const namespaceRid = typeof config.namespaceRid === "string" ? config.namespaceRid : typeof config.namespace === "string" ? config.namespace : "default";
			const item: ImportRecord = {
				importRid,
				namespaceRid,
				config,
				state: "ENABLED",
				parseState: "NOT_STARTED",
				importState: "NOT_STARTED",
				replacementRunning: false,
				reimportEnabled: false,
				reimportObjectIds: objectIds(config),
				debugParseRuns: 0,
				debugImportRuns: 0,
				updatedAt: now(),
			};
			state.imports[importRid] = item;
			await save(state);
			return json(view(item));
		}
		const all = rest.match(/^\/([^/]+)\/all$/);
		if (all && method === "GET") {
			const namespaceRid = decodeURIComponent(all[1]);
			return json({ imports: Object.values(state.imports).filter((item) => item.namespaceRid === namespaceRid).map(view) });
		}
		const reimport = rest.match(/^\/reimport\/([^/]+)(?:\/(objects|disable))?$/);
		if (reimport) {
			const importRid = decodeURIComponent(reimport[1]);
			const item = state.imports[importRid];
			if (!item) return fail(importRid);
			if (reimport[2] === "objects" && method === "GET") return json({ objectIds: item.reimportObjectIds });
			if ((!reimport[2] || reimport[2] === "disable") && method === "PUT") {
				if (!reimport[2]) {
					const input = await body();
					const ids = objectIds(input);
					if (ids.length) item.reimportObjectIds = ids;
				}
				item.reimportEnabled = !reimport[2];
				item.updatedAt = now();
				await save(state);
				return json({ enabled: item.reimportEnabled, objectIds: item.reimportObjectIds });
			}
		}
		const match = rest.match(/^\/([^/]+)(?:\/(status|config|pause|cancel-running-import-job|cancel-running-parse-job|rerun-import-job-with-debug|rerun-parse-job-with-debug|pxml-parse\/build|pxml-import\/replacement\/(?:start|stop)))?$/);
		if (!match) return undefined;
		const importRid = decodeURIComponent(match[1]);
		const item = state.imports[importRid];
		if (!item) return fail(importRid);
		const action = match[2];
		if (!action && method === "GET") return json(view(item));
		if (!action && method === "DELETE") {
			delete state.imports[importRid];
			await save(state);
			return json({ importRid, disabled: true });
		}
		if (action === "status" && method === "GET") return json(status(item));
		if (action === "config" && method === "PUT") {
			const input = await body();
			item.config = { ...item.config, ...(isRecord(input) ? input : {}) };
		} else if (action === "pause" && method === "PUT") item.state = "PAUSED";
		else if (action === "cancel-running-import-job" && method === "PUT") item.importState = "CANCELED";
		else if (action === "cancel-running-parse-job" && method === "PUT") item.parseState = "CANCELED";
		else if (action === "rerun-import-job-with-debug" && method === "PUT") {
			item.importState = "RUNNING";
			item.debugImportRuns += 1;
		} else if (action === "rerun-parse-job-with-debug" && method === "PUT") {
			item.parseState = "RUNNING";
			item.debugParseRuns += 1;
		} else if (action === "pxml-parse/build" && method === "POST") {
			const input = await body();
			item.parseState = "SUCCEEDED";
			const ids = objectIds(input);
			if (ids.length) item.reimportObjectIds = ids;
		} else if (action === "pxml-import/replacement/start" && method === "PUT") item.replacementRunning = true;
		else if (action === "pxml-import/replacement/stop" && method === "PUT") item.replacementRunning = false;
		else return undefined;
		item.updatedAt = now();
		await save(state);
		return json(action === "config" ? view(item) : status(item));
	},
};

export default service;
