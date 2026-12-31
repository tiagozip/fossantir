import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { me, org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const namespace = "spark-module-manager";
const key = "modules";
const prefix = "/spark-module-manager/api";

type ModuleRecord = Record<string, unknown> & {
	rid: string;
	name: string;
	createdBy: string;
	organizationRid: string;
	createdAt: string;
	updatedAt: string;
	installedAt: string;
	status: "INSTALLED";
};

let recordsPromise: Promise<Map<string, ModuleRecord>> | undefined;

const invalid = () =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "SparkModuleManagerService:InvalidModule",
		},
		{ status: 400 },
	);

const missing = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "SparkModuleManagerService:ModuleNotFound",
		},
		{ status: 404 },
	);

const denied = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
		},
		{ status: 403 },
	);

const canManage = (record: ModuleRecord) => {
	const user = currentUser();
	return user.isAdmin || record.createdBy === user.id;
};

const modules = async () => {
	recordsPromise ??= kvGet<ModuleRecord[]>(namespace, key).then(
		(stored) => new Map((stored ?? []).map((record) => [record.rid, record])),
	);
	return recordsPromise;
};

const save = async (records: Map<string, ModuleRecord>) => {
	await kvSet(namespace, key, [...records.values()]);
};

const validBody = (body: unknown): body is Record<string, unknown> & { name: string } =>
	!!body &&
	typeof body === "object" &&
	!Array.isArray(body) &&
	typeof (body as Record<string, unknown>).name === "string" &&
	!!(body as Record<string, string>).name.trim();

export default {
	name: "sparkModuleManagerApi",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length).replace(/\/$/, "");
		if (path === "/modules" && ctx.method === "GET") {
			return json({ values: [...(await modules()).values()], nextPageToken: null });
		}
		if (path === "/modules" && ctx.method === "POST") {
			const body = await ctx.body();
			if (!validBody(body)) return invalid();
			const now = new Date().toISOString();
			const rid = `ri.spark-module-manager.main.module.${crypto.randomUUID()}`;
			const record: ModuleRecord = {
				...body,
				rid,
				name: body.name.trim(),
				createdBy: me.id,
				organizationRid: org.rid,
				createdAt: now,
				updatedAt: now,
				installedAt: now,
				status: "INSTALLED",
			};
			const records = await modules();
			records.set(rid, record);
			await save(records);
			return json(record);
		}
		const match = path.match(/^\/modules\/([^/]+)$/);
		if (!match) return undefined;
		if (!["GET", "PUT", "DELETE"].includes(ctx.method)) return undefined;
		const rid = decodeURIComponent(match[1]);
		const records = await modules();
		const record = records.get(rid);
		if (!record) return missing();
		if (ctx.method === "GET") return json(record);
		if (!canManage(record)) return denied();
		if (ctx.method === "DELETE") {
			records.delete(rid);
			await save(records);
			return new Response(null, { status: 204 });
		}
		const body = await ctx.body();
		if (
			!body ||
			typeof body !== "object" ||
			Array.isArray(body) ||
			(body.name !== undefined &&
				(typeof body.name !== "string" || !body.name.trim()))
		) {
			return invalid();
		}
		const updated: ModuleRecord = {
			...record,
			...(body as Record<string, unknown>),
			rid,
			name: typeof body.name === "string" ? body.name.trim() : record.name,
			createdBy: record.createdBy,
			organizationRid: record.organizationRid,
			createdAt: record.createdAt,
			installedAt: record.installedAt,
			status: "INSTALLED",
			updatedAt: new Date().toISOString(),
		};
		records.set(rid, updated);
		await save(records);
		return json(updated);
	},
} satisfies Service;
