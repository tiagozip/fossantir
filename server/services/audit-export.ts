import { createHash, randomUUID } from "node:crypto";
import { kvGet, kvSet, migrate, pg } from "../db";
import {
	type AuditQuery,
	type AuditRow,
	ensureChain,
	recordAudit,
	scanAudit,
} from "../lib/audit";
import { type CurrentUser, currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/audit-export/api";
const NS = "audit-export";
const FORMATS = ["ndjson", "csv"] as const;
type Format = (typeof FORMATS)[number];
const CONTENT_TYPE: Record<Format, string> = {
	ndjson: "application/x-ndjson; charset=utf-8",
	csv: "text/csv; charset=utf-8",
};
const COLUMNS: (keyof AuditRow)[] = [
	"id",
	"ts",
	"action",
	"outcome",
	"actorId",
	"actorUsername",
	"authKind",
	"sessionId",
	"tokenId",
	"ip",
	"userAgent",
	"method",
	"path",
	"status",
	"service",
	"rid",
	"detail",
	"prevHash",
	"hash",
];

type ExportJob = {
	id: string;
	status: "queued" | "running" | "succeeded" | "failed";
	format: Format;
	filters: Pick<AuditQuery, "since" | "until" | "actor" | "service" | "action">;
	createdBy: string;
	createdById: string;
	createdAt: string;
	finishedAt: string | null;
	rowCount: number | null;
	bytes: number | null;
	sha256: string | null;
	error: string | null;
};

const notFound = () =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "AuditExportService:ExportNotFound",
		},
		{ status: 404 },
	);

const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			parameters: { reason: "only admins can export the audit log" },
		},
		{ status: 403 },
	);

const maxRows = () => {
	const limit = Number(process.env.FOSSANTIR_AUDIT_EXPORT_MAX_ROWS);
	return limit > 0 ? limit : 20000;
};

const cell = (value: unknown) => {
	const text =
		value === null || value === undefined
			? ""
			: typeof value === "object"
				? JSON.stringify(value)
				: String(value);
	return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const HEADER = COLUMNS.join(",");
const csvLine = (entry: AuditRow) =>
	COLUMNS.map((column) => cell(entry[column])).join(",");

const text = (value: unknown) =>
	typeof value === "string" && value.trim() ? value.trim() : undefined;

const time = (value: string | undefined) =>
	value === undefined ? undefined : new Date(value).getTime();

type SpecBody = Partial<
	Record<"format" | "since" | "until" | "user" | "service" | "operation", unknown>
>;

const parseSpec = (body: SpecBody | undefined) => {
	const format = body?.format ?? "ndjson";
	if (!(FORMATS as readonly unknown[]).includes(format))
		return { error: "format must be ndjson or csv" } as const;
	const since = text(body?.since);
	const until = text(body?.until);
	const from = time(since);
	const to = time(until);
	if (Number.isNaN(from) || Number.isNaN(to))
		return { error: "since and until must be dates" } as const;
	if (from !== undefined && to !== undefined && from > to)
		return { error: "since must not be after until" } as const;
	return {
		format: format as Format,
		filters: {
			since,
			until,
			actor: text(body?.user),
			service: text(body?.service),
			action: text(body?.operation),
		},
	};
};

const saveJob = (job: ExportJob) => kvSet(NS, `job:${job.id}`, job);

const runJob = async (job: ExportJob) => {
	const max = maxRows();
	const lines: string[] = job.format === "csv" ? [HEADER] : [];
	let rowCount = 0;
	try {
		await saveJob({ ...job, status: "running" });
		await scanAudit(job.filters, (entry) => {
			rowCount++;
			if (rowCount > max)
				throw new Error(`export exceeds ${max} rows, narrow the filters`);
			lines.push(job.format === "csv" ? csvLine(entry) : JSON.stringify(entry));
		});
		const body = lines.map((line) => `${line}\n`).join("");
		const sha256 = createHash("sha256").update(body).digest("hex");
		await kvSet(NS, `body:${job.id}`, body);
		await saveJob({
			...job,
			status: "succeeded",
			rowCount,
			bytes: Buffer.byteLength(body),
			sha256,
			finishedAt: new Date().toISOString(),
			error: null,
		});
		await recordAudit({
			action: "audit.export",
			outcome: "success",
			actor: { id: job.createdById, username: job.createdBy },
			method: "POST",
			path: `${prefix}/jobs`,
			detail: { jobId: job.id, format: job.format, filters: job.filters, rowCount, sha256 },
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "export failed";
		console.error("[audit-export] job failed", job.id, error);
		await saveJob({
			...job,
			status: "failed",
			finishedAt: new Date().toISOString(),
			error: message,
		});
		await recordAudit({
			action: "audit.export",
			outcome: "failure",
			actor: { id: job.createdById, username: job.createdBy },
			method: "POST",
			path: `${prefix}/jobs`,
			detail: { jobId: job.id, format: job.format, filters: job.filters, error: message },
		});
	}
};

const createJob = async (user: CurrentUser, body: SpecBody | undefined) => {
	const spec = parseSpec(body);
	if ("error" in spec) return json({ error: spec.error }, { status: 400 });
	await migrate();
	const job: ExportJob = {
		id: randomUUID(),
		status: "queued",
		format: spec.format,
		filters: spec.filters,
		createdBy: user.username,
		createdById: user.id,
		createdAt: new Date().toISOString(),
		finishedAt: null,
		rowCount: null,
		bytes: null,
		sha256: null,
		error: null,
	};
	await saveJob(job);
	runJob(job).catch((error) => console.error("[audit-export] run failed", error));
	return json(job, { status: 202 });
};

const jobView = async (id: string) => {
	const job = await kvGet<ExportJob>(NS, `job:${id}`);
	return job ? json(job) : notFound();
};

const downloadJob = async (id: string) => {
	const job = await kvGet<ExportJob>(NS, `job:${id}`);
	if (!job) return notFound();
	if (job.status !== "succeeded")
		return json({ error: "export is not finished", status: job.status }, { status: 409 });
	const body = await kvGet<string>(NS, `body:${id}`);
	if (body === undefined) return notFound();
	return new Response(body, {
		headers: {
			"content-type": CONTENT_TYPE[job.format],
			"content-disposition": `attachment; filename="audit-export-${id}.${job.format}"`,
			"x-export-sha256": job.sha256 ?? "",
		},
	});
};

const pipelineStatus = async () => {
	await ensureChain();
	const [head] = await pg`select count(*)::int as events, max(ts) as last_event_at,
		(select hash from audit_log order by id desc limit 1) as chain_head from audit_log`;
	return {
		status: head.events > 0 ? "ACTIVE" : "INACTIVE",
		events: head.events,
		lastEventAt: head.last_event_at ? new Date(head.last_event_at).toISOString() : null,
		chainHead: head.chain_head ?? null,
	};
};

export default {
	name: "audit-export",
	prefix,
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(prefix.length).replace(/\/$/, "");
		if (ctx.method === "GET" && rest === "")
			return json({ values: [], nextPageToken: null });
		const get = ctx.method === "GET";
		const create = ctx.method === "POST" && rest === "/jobs";
		const status = get && rest === "/pipeline-status";
		const download = get ? rest.match(/^\/jobs\/([0-9a-f-]{36})\/download$/) : null;
		const single = get ? rest.match(/^\/jobs\/([0-9a-f-]{36})$/) : null;
		if (!create && !status && !download && !single) return notFound();
		const user = currentUser();
		if (!user.isAdmin) return forbidden();
		if (create) return createJob(user, await ctx.body());
		if (status) return json(await pipelineStatus());
		if (download) return downloadJob(download[1]);
		if (single) return jobView(single[1]);
		return notFound();
	},
} satisfies Service;
