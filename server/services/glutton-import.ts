import { kvGet, kvSet, migrate, pg } from "../db";
import { AccessDeniedError, authorize, governedRid, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { branches, byRid, now, resources, scheduleFlush } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api";
type Import = {
	importRid: string;
	foundryNamespaceRid: string;
	gothamNamespaceRid: string;
	gothamToGluttonDatasetRid: string;
	gluttonContextDatasetRid: string;
	state: "ENABLED" | "PAUSED";
	config: Record<string, unknown>;
	classificationMarkings: string[];
	mpxSystemId?: string;
	runningJobRid?: string;
	createdBy?: string;
};
const namespace = "glutton-import";
const read = (rid: string) => kvGet<Import>(namespace, rid);
const missing = (rid: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { importRid: rid } }, { status: 404 });
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const allowed = async (record: Import, operation: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	if (!governedRid(record.foundryNamespaceRid)) return record.createdBy === user.id;
	return (await authorize(record.foundryNamespaceRid, operation)).allowed;
};
const assertImport = async (record: Import, operation: string) => {
	if (await allowed(record, operation)) return;
	const decision = await authorize(record.foundryNamespaceRid, operation);
	throw new AccessDeniedError(decision.allowed ? { ...decision, allowed: false, reason: "role" } : decision);
};
const dataset = (parent: string, name: string) => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const timestamp = now();
	resources.push({ rid, parent: byRid(parent)?.rid ?? null, name, type: "dataset", createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp });
	branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: timestamp });
	scheduleFlush();
	return rid;
};

export const gluttonImportRoute = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice(prefix.length);
	if (!path.startsWith("/glutton-import/")) return undefined;
	await migrate();
	const rest = path.slice("/glutton-import/".length);
	const input = ctx.method === "PUT" ? object(await ctx.body()) : {};
	if (rest === "enable" && ctx.method === "PUT") {
		const foundryNamespaceRid = String(input.foundryNamespaceRid ?? "");
		const gothamNamespaceRid = String(input.gothamNamespaceRid ?? "");
		if (!foundryNamespaceRid || !gothamNamespaceRid) return invalid();
		const decision = await authorize(foundryNamespaceRid, WRITE);
		if (!decision.allowed) throw new AccessDeniedError(decision);
		const importRid = `ri.glutton.main.import.${crypto.randomUUID()}`;
		const record: Import = {
			importRid, foundryNamespaceRid, gothamNamespaceRid,
			gothamToGluttonDatasetRid: dataset(foundryNamespaceRid, `gotham-to-glutton-${importRid.split(".").at(-1)}`),
			gluttonContextDatasetRid: dataset(foundryNamespaceRid, `glutton-contexts-${importRid.split(".").at(-1)}`),
			state: "ENABLED", config: {},
			classificationMarkings: Array.isArray(input.classificationMarkings) ? input.classificationMarkings.map(String) : [],
			...(input.mpxSystemId === undefined ? {} : { mpxSystemId: String(input.mpxSystemId) }),
			createdBy: currentUser().id,
		};
		await kvSet(namespace, importRid, record);
		return json(record);
	}
	if (rest === "update-config" && ctx.method === "PUT") {
		const rid = String(input.importRid ?? "");
		const record = await read(rid);
		if (!record) return missing(rid);
		await assertImport(record, WRITE);
		record.config = { ...record.config, ...object(input.config) };
		if (Array.isArray(record.config.classificationMarkings)) record.classificationMarkings = record.config.classificationMarkings.map(String);
		await kvSet(namespace, rid, record);
		return json(record);
	}
	if (rest.endsWith("/all") && ctx.method === "GET") {
		const rid = decodeURIComponent(rest.slice(0, -4));
		await migrate();
		const rows = await pg`select value from kv where namespace = ${namespace} and (value->>'gothamNamespaceRid' = ${rid} or value->>'foundryNamespaceRid' = ${rid}) order by updated_at desc`;
		const visible = [];
		for (const row of rows) if (await allowed(row.value as Import, READ)) visible.push(row.value);
		return json({ gluttonImports: visible });
	}
	const match = rest.match(/^([^/]+)(?:\/(build|cancel-running-glutton-job|pause))?$/);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const record = await read(rid);
	if (!record) return missing(rid);
	await assertImport(record, ctx.method === "GET" ? READ : WRITE);
	if (!match[2] && ctx.method === "GET") return json(record);
	if (!match[2] && ctx.method === "DELETE") {
		await migrate();
		await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
		return json({});
	}
	if (ctx.method !== "PUT") return undefined;
	if (match[2] === "pause") record.state = "PAUSED";
	else if (match[2] === "build") {
		if (record.state !== "ENABLED") return json({ errorCode: "FAILED_PRECONDITION", errorName: "Default:FailedPrecondition" }, { status: 400 });
		if (record.runningJobRid) return json(record);
		record.runningJobRid = `ri.glutton.main.job.${crypto.randomUUID()}`;
		await kvSet("glutton-import-jobs", record.runningJobRid, { importRid: rid, state: "QUEUED", config: record.config, createdAt: now() });
	} else if (match[2] === "cancel-running-glutton-job") {
		if (record.runningJobRid) {
			const job = await kvGet<Record<string, unknown>>("glutton-import-jobs", record.runningJobRid);
			await kvSet("glutton-import-jobs", record.runningJobRid, { ...job, state: "CANCELED", finishedAt: now() });
		}
		delete record.runningJobRid;
	}
	else return undefined;
	await kvSet(namespace, rid, record);
	return json(record);
};

export default { name: "glutton-import", prefix, handle: gluttonImportRoute } satisfies Service;
