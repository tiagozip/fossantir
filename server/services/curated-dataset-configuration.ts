import { kvGet, kvSet, pg, transaction } from "../db";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { recordsOf } from "../lib/dataset-records";
import { commitCsv, createWritableDatasetAt, toCsv } from "../lib/dataset-write";
import { byRid, flush, resources, schemaOf, type Resource } from "../lib/store";
import { json, type Service } from "../router";

type Revision = { rid: string; version: number; jobSpecRid: string; outputDatasetRid: string; config: Record<string, unknown> };
const prefix = "/ai-fde/api/curated-dataset-configurations";
const notFound = () => resourceNotFound("TraceCuration:CuratedDatasetConfigurationNotFound");

const matches = (row: Record<string, string>, filter: Record<string, any> | undefined): boolean => {
	if (!filter?.type) return true;
	if (filter.type === "and") return (filter.and?.filters ?? []).every((item: Record<string, any>) => matches(row, item));
	if (filter.type === "requestStatus") return (row.status ?? row.requestStatus ?? "") === String(filter.requestStatus?.status ?? "");
	if (filter.type === "toolCall") {
		const tools = String(row.toolNames ?? row.tool_name ?? "").split(",").filter(Boolean);
		const names: string[] = filter.toolCall?.toolNames ?? [];
		return (!names.length || names.some((name) => tools.includes(name))) && tools.length >= Number(filter.toolCall?.minToolCalls ?? 0) && (filter.toolCall?.maxToolCalls == null || tools.length <= Number(filter.toolCall.maxToolCalls));
	}
	if (filter.type === "requestTimestamp") {
		const time = Date.parse(row.requestTimestamp ?? row.timestamp ?? "");
		const start = filter.requestTimestamp?.startTime?.staticTimestamp;
		const end = filter.requestTimestamp?.endTime?.staticTimestamp;
		return Number.isFinite(time) && (!start || time >= Date.parse(start)) && (!end || time < Date.parse(end));
	}
	return false;
};
const supported = (filter: Record<string, any> | undefined): boolean => !filter?.type || (filter.type === "and" ? Array.isArray(filter.and?.filters) && filter.and.filters.every(supported) : ["requestStatus", "requestTimestamp", "toolCall"].includes(filter.type));

export default {
	name: "curated-dataset-configuration",
	prefix,
	handle: async ({ path, method, body }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		const create = method === "POST" && parts.length === 0;
		const update = method === "PUT" && parts.length === 1;
		const build = method === "POST" && parts.length === 2 && parts[1] === "runBuild";
		const get = method === "GET" && parts.length === 3 && parts[1] === "versions";
		if (!create && !update && !build && !get) return undefined;
		if (!get && !currentUser().isAdmin) return permissionDenied();
		const response = await transaction(async () => {
			if (!get) await pg`select pg_advisory_xact_lock(hashtext('curated-dataset-configurations'))`;
			const saved = (await kvGet<Record<string, Revision[]>>("curated-dataset-configurations", "revisions")) ?? {};
			if (create) {
				const input = await body();
				if (!input || typeof input !== "object" || Array.isArray(input) || typeof input.outputDatasetName !== "string" || !input.outputDatasetName.trim() || !input.logSource || input.logSource.type !== "export" || typeof input.logSource.export?.exportId !== "string") return invalidArgument();
				const [exported] = await pg`select config from telemetry_exports where export_id = ${input.logSource.export.exportId}`;
				if (!exported) return resourceNotFound("TraceCuration:LogExportNotFound");
				const source = exported.config?.typeSpecificExport;
				const sourceRid = source?.streamExport?.streamDatasetRid ?? source?.datasetExport?.datasetRid;
				if (typeof sourceRid !== "string" || !byRid(sourceRid)) return invalidArgument(undefined, { message: "Export must refer to a local dataset" });
				const parent = byRid(input.outputProjectRid);
				if (parent?.type !== "compass-project") return resourceNotFound();
				if (resources.some((resource) => resource.parent === parent.rid && resource.type === "dataset" && resource.name === input.outputDatasetName)) return invalidArgument();
				const parentNames: string[] = [];
				for (let node: Resource | undefined = parent; node; node = node.parent ? byRid(node.parent) : undefined) parentNames.unshift(node.name);
				const outputDatasetRid = await createWritableDatasetAt(`${parentNames.join("/")}/${input.outputDatasetName}`);
				const rid = `ri.trace-curation.main.configuration.${crypto.randomUUID()}`;
				const revision = { rid, version: 1, jobSpecRid: `ri.foundry.main.job.curated-${crypto.randomUUID()}.spec`, outputDatasetRid, config: input };
				saved[rid] = [revision];
				await kvSet("curated-dataset-configurations", "revisions", saved);
				return json({ ...input, rid, version: 1, jobSpecRid: revision.jobSpecRid, outputDatasetRid });
			}
			const revisions = saved[parts[0]];
			if (!revisions) return notFound();
			if (get) {
				const revision = revisions.find((item) => String(item.version) === parts[2]);
				return revision ? json({ ...revision.config, rid: revision.rid, version: revision.version, jobSpecRid: revision.jobSpecRid, outputDatasetRid: revision.outputDatasetRid }) : notFound();
			}
			if (build) {
				const latest = revisions.at(-1)!;
				const logSource = (latest.config.logSource as Record<string, any> | undefined)?.export;
				const [exported] = await pg`select config from telemetry_exports where export_id = ${String(logSource?.exportId ?? "")}`;
				if (!exported) return resourceNotFound("TraceCuration:LogExportNotFound");
				const specific = exported.config?.typeSpecificExport;
				const sourceRid = specific?.streamExport?.streamDatasetRid ?? specific?.datasetExport?.datasetRid;
				if (typeof sourceRid !== "string" || !byRid(sourceRid)) return resourceNotFound("TraceCuration:LogExportNotFound");
				const sourceRows = await recordsOf(sourceRid);
				const strategy = latest.config.traceSelectionStrategy as Record<string, any> | undefined;
				const filter = strategy?.dynamic?.filter;
				if ((strategy && strategy.type !== "dynamic") || !supported(filter)) return invalidArgument(undefined, { message: "Unsupported trace selection strategy" });
				const within = latest.config.withinTraceSelectionStrategy as Record<string, any> | undefined;
				const selected = sourceRows.filter((row) => matches(row, filter)
					&& (!within?.languageModelRids?.length || within.languageModelRids.includes(row.languageModelRid))
					&& (!within?.producingRids?.length || within.producingRids.includes(row.producingRid)));
				const fields = (typeof sourceRid === "string" ? schemaOf(sourceRid)?.fields : undefined) ?? Object.keys(selected[0] ?? { traceId: "", status: "" }).map((name) => ({ name, type: "STRING", nullable: true }));
				const names = fields.map((field) => field.name);
				const startedAt = new Date().toISOString();
				const transactionRid = commitCsv(latest.outputDatasetRid, "master", "SNAPSHOT", toCsv(names, selected.map((row) => names.map((name) => row[name] ?? ""))), fields);
				const buildRid = `ri.foundry.main.build.curated-${crypto.randomUUID()}`;
				buildRuns.push({ buildRid, jobRid: latest.jobSpecRid.replace(/\.spec$/, ""), datasetRid: latest.outputDatasetRid, branch: "master", status: "SUCCEEDED", startedAt, finishedAt: new Date().toISOString(), transactionRid });
				await saveBuildRuns();
				return json({ buildRid });
			}

			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const previous = revisions.at(-1)!;
			const revision = { ...previous, version: previous.version + 1, config: { ...previous.config, ...input } };
			revisions.push(revision);
			await kvSet("curated-dataset-configurations", "revisions", saved);
			return json({ ...revision.config, rid: revision.rid, version: revision.version, jobSpecRid: revision.jobSpecRid, outputDatasetRid: revision.outputDatasetRid });
		});
		if (!get && response.ok) await flush();
		return response;
	},
} satisfies Service;
