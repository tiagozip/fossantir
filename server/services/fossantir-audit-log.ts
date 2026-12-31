import {
	type AuditRow,
	pruneAudit,
	queryAudit,
	recordAudit,
} from "../lib/audit";
import { organizationsOf } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/audit-log";
const COLUMNS: (keyof AuditRow)[] = [
	"id",
	"ts",
	"action",
	"outcome",
	"actorId",
	"actorUsername",
	"authKind",
	"ip",
	"method",
	"path",
	"status",
	"service",
	"rid",
	"organization",
];

const retentionDays = () => Number(process.env.FOSSANTIR_AUDIT_RETENTION_DAYS ?? 0);

if (retentionDays() > 0) {
	setInterval(() => void pruneAudit(retentionDays()), 3600_000).unref();
	void pruneAudit(retentionDays());
}

const cell = (value: unknown) => {
	const text = value === null || value === undefined ? "" : String(value);
	return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const toCsv = (rows: AuditRow[]) =>
	[
		COLUMNS.join(","),
		...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(",")),
	].join("\n");

const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			parameters: { reason: "only admins can read the audit log" },
		},
		{ status: 403 },
	);

const filters = (url: URL) => {
	const p = url.searchParams;
	const before = Number(p.get("pageToken") ?? p.get("before"));
	const limit = Number(p.get("limit"));
	return {
		actor: p.get("actor") ?? undefined,
		action: p.get("action") ?? undefined,
		outcome: p.get("outcome") ?? undefined,
		method: p.get("method") ?? undefined,
		service: p.get("service") ?? undefined,
		rid: p.get("rid") ?? undefined,
		path: p.get("path") ?? undefined,
		since: p.get("since") ?? undefined,
		until: p.get("until") ?? undefined,
		before: before > 0 ? before : undefined,
		limit: limit > 0 ? limit : undefined,
	};
};

const validDate = (value: string | undefined) =>
	value === undefined || !Number.isNaN(new Date(value).getTime());

export default {
	name: "fossantir-audit-log",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length).replace(/\/$/, "");
		const user = currentUser();
		if (ctx.method === "POST" && path === "") {
			const body = await ctx.body();
			if (
				typeof body?.action !== "string" ||
				!body.action.trim() ||
				typeof body?.rid !== "string" ||
				!body.rid.trim()
			) {
				return json(
					{ error: "action and rid must be nonempty strings" },
					{ status: 400 },
				);
			}
			const action = `client.${body.action.trim().slice(0, 120)}`;
			await recordAudit({
				action,
				outcome: "success",
				actor: user,
				authKind: user.tokenId ? "token" : "session",
				method: "POST",
				path: ctx.path,
				rid: body.rid,
				detail:
					body.detail && typeof body.detail === "object" ? body.detail : {},
			});
			const [entry] = (
				await queryAudit({ actor: user.id, action, rid: body.rid, limit: 1 })
			).values;
			return json(entry, { status: 201 });
		}
		if (ctx.method === "GET" && path === "/me") {
			return json(
				await queryAudit({ ...filters(ctx.url), actor: user.id }),
			);
		}
		if (!user.isAdmin) return forbidden();
		if (ctx.method === "POST" && path === "/prune") {
			const days = Number((await ctx.body())?.olderThanDays);
			if (!(days > 0))
				return json(
					{ error: "olderThanDays must be a positive number" },
					{ status: 400 },
				);
			const removed = await pruneAudit(days);
			await recordAudit({
				action: "audit.prune",
				outcome: "success",
				actor: user,
				method: "POST",
				path: ctx.path,
				detail: { olderThanDays: days, removed },
			});
			return json({ removed });
		}
		if (ctx.method !== "GET") return undefined;
		const confined = organizationsOf(user.id)[0];
		const query = { ...filters(ctx.url), ...(confined ? { organization: confined } : {}) };
		if (!validDate(query.since) || !validDate(query.until))
			return json({ error: "since and until must be dates" }, { status: 400 });
		if (path === "" || path === "/export") {
			const page = await queryAudit(
				path === "/export" ? { ...query, limit: query.limit ?? 1000 } : query,
			);
			if (path === "/export" || ctx.url.searchParams.get("format") === "csv")
				return new Response(toCsv(page.values), {
					headers: {
						"content-type": "text/csv; charset=utf-8",
						"content-disposition": 'attachment; filename="audit-log.csv"',
						"x-next-page-token": page.nextPageToken ?? "",
					},
				});
			return json(page);
		}
		if (!/^\/[^/]+$/.test(path)) return undefined;
		try {
			return json(
				await queryAudit({
					...query,
					rid: decodeURIComponent(path.slice(1)),
				}),
			);
		} catch {
			return json({ error: "invalid resource identifier" }, { status: 400 });
		}
	},
} satisfies Service;
