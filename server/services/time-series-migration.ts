import { kvGet, kvSet } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { byRid, schemaOf } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import syncService from "./time-series-sync";

const namespace = "time-series-migration";
const prefix = "/time-series-catalog/api/v1/migration";
const pending = new Map<string, Promise<Response | undefined>>();
const delegate = async (ctx: Ctx, suffix: string, method: string, input: unknown) => {
	const path = `${syncService.prefix}/${suffix}`;
	return syncService.handle({ ...ctx, path, method, url: new URL(path, ctx.url), body: async () => input });
};

export default {
	name: "time-series-migration",
	prefix,
	async handle(ctx) {
		const match = ctx.path.slice(prefix.length).match(/^\/migrate\/([^/]+)$/);
		if (ctx.method !== "POST" || !match) return undefined;
		const datasetRid = decodeURIComponent(match[1]);
		const dataset = byRid(datasetRid);
		if (dataset?.type !== "dataset") return resourceNotFound("Default:NotFound", { datasetRid });
		const active = pending.get(datasetRid);
		if (active) return (await active)?.clone();
		const run = async () => {
			const existing = await kvGet<{ syncId: string; version: number }>(namespace, datasetRid);
			if (existing) return json(existing);
			const fields = schemaOf(datasetRid)?.fields ?? [];
			const names = fields.map((field) => field.name);
			const seriesIdColumn = ["series_id", "seriesId", "series", "id"].find((name) => names.includes(name));
			const valueColumn = ["value", "measurement"].find((name) => names.includes(name));
			const time = fields.find((field) => ["timestamp", "time", "date"].includes(field.name));
			if (!seriesIdColumn || !valueColumn || !time) return invalidArgument("Default:InvalidArgument", { datasetRid, message: "Legacy exports require series_id, value and timestamp columns" });
			const created = await delegate(ctx, "create", "POST", { name: dataset.name, parent: dataset.parent });
			if (created?.status !== 200) return created;
			const { syncId } = await created.json();
			const timeColumn = ["LONG", "INTEGER", "INT", "DOUBLE"].includes(time.type.toUpperCase()) ? { type: "longType", longType: { name: time.name, timeUnit: "MILLISECONDS" } } : { type: "timeType", timeType: { name: time.name } };
			const configured = await delegate(ctx, `${syncId}/update`, "POST", { type: "dataset", dataset: { previousVersion: 1, updateInputs: { type: "replace", replace: { type: "onDemand", onDemand: [{ id: datasetRid, seriesIdColumn, valueColumn, timeColumn }] } }, isScheduleEnabled: false } });
			if (configured?.status !== 200) return configured;
			const { version } = await configured.json();
			const result = { syncId, version };
			await kvSet(namespace, datasetRid, result);
			return json(result);
		};
		const migration = run();
		pending.set(datasetRid, migration);
		try {
			return (await migration)?.clone();
		} finally {
			pending.delete(datasetRid);
		}
	},
} satisfies Service;
