import { kvGet, kvSet, pg, transaction } from "../db";
import { type Ctx, json, type Service } from "../router";
import { currentUser } from "../lib/current-user";
import { monitorReadable } from "./monitor-events";
import sentinel, { accessFor, monitors, replayTimeseriesMonitor } from "./object-sentinel";

type Instance = Record<string, unknown> & { instanceId: string };
type Group = {
	logicVersion: number;
	complete: boolean;
	instances: Instance[];
	owner?: string;
};
const prefix = "/object-sentinel/api";
const base = "/time-series/alert/v0";
const namespace = "time-series-alert-instances";
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message } }, 400);
const missing = (kind: string) => json({ errorCode: "NOT_FOUND", errorName: `TimeSeriesAlert:${kind}NotFound` }, 404);
const read = (rid: string) => kvGet<Group>(namespace, rid);
const access = accessFor(monitorReadable);
const mayUseGroup = async (groupRid: string, operation: "read" | "manage") => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const members = [...monitors.entries()].filter(([, entry]) => entry.versions.at(-1)?.metadata.monitorGroupRid === groupRid);
	if (members.length) return operation === "read" ? members.some(([rid]) => access.read(rid)) : members.every(([rid]) => access.manage(rid));
	const stored = await read(groupRid) ?? await kvGet<{ owner?: string }>(namespace, `${groupRid}:v2`);
	return !stored?.owner || stored.owner === user.id;
};
const updateMonitor = async (ctx: Ctx, rid: string, input: unknown) => {
	const path = `${prefix}/registry/v0/monitors/${encodeURIComponent(rid)}`;
	return sentinel.handle({ ...ctx, path, body: async () => input });
};

export default {
	name: "time-series-alert-management",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.method !== "POST") return undefined;
		const path = ctx.path.slice(prefix.length);
		if (path === `${base}/monitor/patch` || path === `${base}/group/remove`) {
			const input = await ctx.body();
			const rid = input.monitorRid ?? input.locator?.rid;
			const entry = monitors.get(rid);
			if (!entry || !access.manage(rid)) return missing("Monitor");
			const latest = entry.versions.at(-1);
			if (!latest) return missing("Monitor");
			if (path.endsWith("/patch")) {
				const patch = input.patch ?? input;
				if (patch.name === undefined && patch.logic === undefined && patch.metadata === undefined) return invalid("patch must contain name, logic or metadata");
				return updateMonitor(ctx, rid, { name: patch.name, logic: patch.logic, metadata: patch.metadata });
			}
			const groupRid = input.monitorGroupRid;
			if (typeof groupRid !== "string") return invalid("monitorGroupRid is required");
			if (latest.metadata.monitorGroupRid && latest.metadata.monitorGroupRid !== groupRid) return invalid("monitor belongs to a different group");
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${groupRid}))`;
				const group = await read(groupRid);
				if (group) await kvSet(namespace, groupRid, { ...group, instances: group.instances.filter(instance => instance.monitorRid !== rid) });
				return updateMonitor(ctx, rid, { metadata: { ...latest.metadata, monitorGroupRid: null } });
			});
		}
		if (path === `${base}/streaming/replay`) {
			const input = await ctx.body();
			const window = input.replayWindow;
			if (!["fullReplay", "partialReplay"].includes(window?.type)) return invalid("replayWindow is required");
			const duration = window.partialReplay?.durationMillis;
			if (window.type === "partialReplay" && (!Number.isFinite(duration) || duration <= 0)) return invalid("replay duration must be positive");
			if (!["RESET_OUTPUT_ON_REPLAY", "DO_NOT_RESET_OUTPUTS_ON_REPLAY"].includes(input.replaySemantic)) return invalid("unsupported replay semantic");
			const selected = [...monitors.entries()].filter(([rid, entry]) => {
				if (!access.manage(rid)) return false;
				if (input.monitorRid) return rid === input.monitorRid;
				const metadata = entry.versions.at(-1)?.metadata;
				if (!metadata) return false;
				return input.rootObjectTypeRid && metadata.rootObjectTypeRid === input.rootObjectTypeRid && metadata.outputObjectTypeRid === input.outputObjectTypeRid && metadata.outputDatasetRid === input.outputDatasetRid;
			});
			if (!selected.length) return missing("Monitor");
			if (selected.some(([, entry]) => {
				const monitor = entry.versions.find(value => value.metadata.version === entry.published) ?? entry.versions.at(-1);
				return (monitor?.logic as { type?: string })?.type !== "timeSeries";
			})) return invalid("replay requires time series monitor logic");
			const to = Date.now();
			const from = window.type === "fullReplay" ? Number.MIN_SAFE_INTEGER : to - duration;
			const results = [];
			for (const [rid] of selected) {
				const result = await replayTimeseriesMonitor(rid, from, to, input.replaySemantic === "RESET_OUTPUT_ON_REPLAY");
				if (!result) return invalid("monitor object set could not be resolved");
				results.push(result);
			}
			return json({ results });
		}
		const binary = path.match(/^\/time-series\/alert\/v0\/streaming\/(?:update-template-instances\/v2\/([^/]+)\/version\/([^/]+)|get-template-instances\/v2\/([^/]+))$/);
		if (binary) {
			const rid = decodeURIComponent(binary[1] ?? binary[3]);
			const key = `${rid}:v2`;
			if (!(await mayUseGroup(rid, binary[3] ? "read" : "manage"))) return missing("MonitorGroup");
			if (binary[3]) {
				const stored = await kvGet<{ logicVersion: number; data: string }>(namespace, key);
				if (!stored) return missing("MonitorGroup");
				return new Response(Buffer.from(stored.data, "base64"), { headers: { "content-type": "application/octet-stream", "x-logic-version": String(stored.logicVersion) } });
			}
			const logicVersion = Number(binary[2]);
			if (!Number.isInteger(logicVersion) || logicVersion < 1) return invalid("logicVersion must be a positive integer");
			const bytes = Buffer.from(await ctx.req.arrayBuffer());
			if (!bytes.length) return invalid("template instance payload is empty");
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
				const stored = await kvGet<{ logicVersion: number; owner?: string }>(namespace, key);
				if (stored && logicVersion < stored.logicVersion) return invalid("logic version is stale");
				await kvSet(namespace, key, { logicVersion, data: bytes.toString("base64"), owner: stored?.owner ?? currentUser().id });
				return new Response(null, { status: 204 });
			});
		}
		const match = path.match(/^\/time-series\/alert\/v0\/streaming\/(get-template-instances|update-template-instances)(?:\/(v3|mark-complete))?\/([^/]+)$/);
		if (!match) return undefined;
		const [, action, version, encodedRid] = match;
		if (action === "get-template-instances" && version === "mark-complete") return undefined;
		const rid = decodeURIComponent(encodedRid);
		const input = await ctx.body();
		if (!(await mayUseGroup(rid, action === "get-template-instances" ? "read" : "manage"))) return missing("MonitorGroup");
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
			const stored = await read(rid);
			if (action === "get-template-instances") {
				if (!stored) return missing("MonitorGroup");
				const size = input.pageSize ?? 100;
				const offset = input.pageToken === undefined ? 0 : Number(input.pageToken);
				if (!Number.isInteger(size) || size < 1 || size > 1000 || !Number.isInteger(offset) || offset < 0) return invalid("invalid page size or token");
				if (input.monitorRids !== undefined && !Array.isArray(input.monitorRids)) return invalid("monitorRids must be an array");
				const filtered = stored.instances.filter(instance => !input.monitorRids || input.monitorRids.includes(instance.monitorRid));
				return json({ templateInstances: filtered.slice(offset, offset + size), logicVersion: stored.logicVersion, complete: stored.complete, nextPageToken: offset + size < filtered.length ? String(offset + size) : null });
			}
			if (version === "mark-complete") {
				if (!stored) {
					const binary = await kvGet<{ logicVersion: number; data: string }>(namespace, `${rid}:v2`);
					if (!binary) return missing("MonitorGroup");
					if (input.logicVersion !== binary.logicVersion) return invalid("logic version does not match");
					await kvSet(namespace, `${rid}:v2`, { ...binary, complete: true });
					return new Response(null, { status: 204 });
				}
				if (input.logicVersion !== stored.logicVersion) return invalid("logic version does not match");
				await kvSet(namespace, rid, { ...stored, complete: true });
				return new Response(null, { status: 204 });
			}
			if (!Number.isInteger(input.logicVersion) || input.logicVersion < 1 || !Array.isArray(input.templateInstances)) return invalid("positive logicVersion and templateInstances are required");
			if (stored && input.logicVersion < stored.logicVersion) return invalid("logic version is stale");
			if (input.removedInstanceIds !== undefined && (!Array.isArray(input.removedInstanceIds) || input.removedInstanceIds.some((id: unknown) => typeof id !== "string"))) return invalid("removedInstanceIds must be a string array");
			if (input.templateInstances.some((instance: Instance) => !instance || typeof instance.instanceId !== "string" || !instance.instanceId)) return invalid("each instance requires an instanceId");
			const instances = new Map((stored?.logicVersion === input.logicVersion ? stored.instances : []).map(instance => [instance.instanceId, instance]));
			for (const instance of input.templateInstances) instances.set(instance.instanceId, instance);
			for (const id of input.removedInstanceIds ?? []) instances.delete(id);
			await kvSet(namespace, rid, { logicVersion: input.logicVersion, complete: false, instances: [...instances.values()], owner: stored?.owner ?? currentUser().id });
			return new Response(null, { status: 204 });
		});
	},
} satisfies Service;
